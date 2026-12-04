"""Local pre-check of the CRM pilot balance sheet workbook (millions of VND)."""

from datetime import datetime
from hashlib import sha256
from io import BytesIO
from math import isfinite
from zipfile import ZipFile

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from openpyxl import Workbook, load_workbook
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Integer, JSON, LargeBinary, String
from sqlalchemy.orm import deferred

from src.accounts.deps import current_user
from src.branch.ledger import append_receipt
from src.database import Base, get_db
from .access import get_customer_or_403

router = APIRouter(prefix="/api/corp/precheck", tags=["credit-precheck"])
FIELDS = ("Tổng tài sản", "Nợ phải trả", "Vốn chủ sở hữu")
SHEET = "Can doi"
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
LIMIT = 1024 * 1024


class Review(Base):
    __tablename__ = "corp_prechecks"
    id = Column(Integer, primary_key=True)
    customer_id = Column(String, nullable=False, index=True)
    original = deferred(Column(LargeBinary, nullable=False))
    checksum = Column(String, nullable=False)
    extracted = Column(JSON, nullable=False)
    confirmed = Column(JSON)
    created = Column(DateTime, default=datetime.utcnow, nullable=False)
    reviewer = Column(String)
    reason = Column(String)


def issues(values):
    missing = [FIELDS[i] for i, val in enumerate(values) if val is None]
    if missing:
        return ["Thiếu số liệu hoặc ô chưa ở dạng số: " + ", ".join(missing)]
    delta = round(values[0] - values[1] - values[2], 6)
    return [f"Tài sản trừ nợ và vốn chủ lệch {delta:g} triệu đồng"] if delta else []


def row(r):
    values = r.confirmed if r.confirmed is not None else r.extracted
    return dict(
        id=r.id,
        created=r.created,
        extracted=r.extracted,
        confirmed=r.confirmed,
        issues=issues(values),
        reviewer=r.reviewer,
        reason=r.reason,
        checksum=r.checksum,
    )


@router.get("/{cid}/template")
def template(cid: str, db=Depends(get_db), user=Depends(current_user)):
    customer = get_customer_or_403(db, user, cid)
    book = Workbook()
    ws = book.active
    ws.title = SHEET
    ws.append(["Mã khách hàng", customer.customer_id])
    ws.append(["Chỉ tiêu (triệu VND)", "Cuối kỳ"])
    for label in FIELDS:
        ws.append([label])
    ws.column_dimensions["A"].width = 32
    ws.column_dimensions["B"].width = 20
    buf = BytesIO()
    book.save(buf)
    return Response(buf.getvalue(), media_type=MIME)


@router.get("/{cid}")
def list_checks(cid: str, db=Depends(get_db), user=Depends(current_user)):
    get_customer_or_403(db, user, cid)
    return [
        row(r)
        for r in db.query(Review).filter_by(customer_id=cid).order_by(Review.id.desc())
    ]


def extract(data, cid):
    try:
        with ZipFile(BytesIO(data)) as archive:
            files = archive.infolist()
            if (
                len(files) > 100
                or sum(f.file_size for f in files) > 5 * LIMIT
                or any(f.filename.lower().endswith(".bin") for f in files)
            ):
                raise ValueError()
        book = load_workbook(
            BytesIO(data), read_only=True, data_only=False, keep_links=False
        )
        try:
            ws = book[SHEET]
            cells = list(
                ws.iter_rows(min_row=1, max_row=5, max_col=2, values_only=True)
            )
            if (
                cells[0] != ("Mã khách hàng", cid)
                or cells[1] != ("Chỉ tiêu (triệu VND)", "Cuối kỳ")
                or tuple(c[0] for c in cells[2:]) != FIELDS
            ):
                raise ValueError()
            return [
                c[1]
                if type(c[1]) in (int, float) and isfinite(c[1]) and abs(c[1]) <= 1e15
                else None
                for c in cells[2:]
            ]
        finally:
            book.close()
    except Exception as e:
        raise HTTPException(
            422,
            "Dùng đúng mẫu Excel của khách hàng, giữ tên trang và các dòng chỉ tiêu",
        ) from e


@router.post("/{cid}", status_code=201)
async def upload(
    cid: str, request: Request, db=Depends(get_db), user=Depends(current_user)
):
    get_customer_or_403(db, user, cid)
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > LIMIT:
            raise HTTPException(413, "Tệp vượt quá 1 MB")
        data.extend(part)
    blob = bytes(data)
    values = extract(blob, cid)
    r = Review(
        customer_id=cid,
        original=blob,
        checksum=sha256(blob).hexdigest(),
        extracted=values,
    )
    db.add(r)
    db.flush()
    append_receipt(
        db, user, "credit.precheck", {"id": r.id, "customer": cid, "sha256": r.checksum}
    )
    db.commit()
    return row(r)


@router.get("/{cid}/{rid}/original")
def original(cid: str, rid: int, db=Depends(get_db), user=Depends(current_user)):
    get_customer_or_403(db, user, cid)
    r = db.query(Review).filter_by(customer_id=cid, id=rid).first()
    if not r:
        raise HTTPException(404)
    return Response(
        r.original,
        media_type=MIME,
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": "attachment; filename=source.xlsx",
        },
    )


class Confirm(BaseModel):
    values: list[float] = Field(min_length=3, max_length=3)
    reason: str = Field(min_length=2, max_length=240)


@router.post("/{cid}/{rid}/confirm")
def confirm(
    cid: str, rid: int, form: Confirm, db=Depends(get_db), user=Depends(current_user)
):
    get_customer_or_403(db, user, cid)
    if (
        any(not isfinite(x) or abs(x) > 1e15 for x in form.values)
        or len(form.reason.strip()) < 2
    ):
        raise HTTPException(422, "Kiểm tra số liệu và căn cứ xác nhận")
    q = db.query(Review).filter_by(customer_id=cid, id=rid)
    if not q.first():
        raise HTTPException(404)
    if not q.filter(Review.confirmed.is_(None)).update(
        {
            Review.confirmed: form.values,
            Review.reviewer: user.username,
            Review.reason: form.reason.strip(),
        },
        synchronize_session=False,
    ):
        raise HTTPException(409, "Phiếu đã được xác nhận")
    append_receipt(
        db,
        user,
        "credit.confirm",
        {"id": rid, "customer": cid, "values": form.values, "reason": form.reason},
    )
    db.commit()
    return row(q.one())

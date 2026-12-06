"""Tra cứu người đại diện / địa chỉ / tình trạng / SĐT theo MST.

Việc đọc trang do tiện ích "BankRM · Tra cứu MST" chạy trong Cốc Cốc của người dùng (thư mục extension/coccoc-mst,
theo luồng Craftbyte Lead Hunter). Máy chủ không tự truy cập trang nguồn; nó chỉ:
  - cấp danh sách khách cần tra (GET /pending),
  - nhận kết quả từ trình duyệt, KIỂM TRA LẠI (đúng MST của khách, tên tương đồng, URL nguồn thuộc trang hồ sơ công khai,
    SĐT hợp lệ) rồi lưu kèm URL nguồn + thời điểm,
  - chỉ điền vào ô còn TRỐNG của hồ sơ khách; không ghi đè dữ liệu người dùng đã nhập. Email không điền.
"""
import re
import unicodedata
from datetime import datetime
from typing import Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from rapidfuzz.distance import Levenshtein
from sqlalchemy import Column, DateTime, String, Text, JSON, inspect, text

from src.accounts.deps import client_ip, current_user
from src.accounts.service import audit
from src.database import Base, SessionLocal, engine
from .access import get_customer_or_403, visible_ids, rm_filter
from .models import CorpCustomer
from .director_leads import import_director

router = APIRouter(prefix="/api/corp/lookup", tags=["corporate-lookup"])

MST_RE = re.compile(r"^(?:\d{10}(?:-\d{3})?|\d{12})$")
PHONE_RE = re.compile(r"^(?:0\d{9,10}|\+84\d{9,10}|1800\d{4,6}|1900\d{4,6})$")
STATUSES = {"matched", "not_found", "blocked", "error", "bad_mst"}


class CorpLookup(Base):
    __tablename__ = "corp_lookup"
    customer_id = Column(String, primary_key=True)
    tax_code = Column(String, nullable=False)
    status = Column(String, nullable=False)          # matched | not_found | blocked | error | bad_mst
    representative = Column(String)
    address = Column(String)
    operating_status = Column(String)
    phone = Column(String)
    profile = Column(JSON)
    source_url = Column(String)
    message = Column(Text)
    checked_at = Column(DateTime, default=datetime.utcnow)


Base.metadata.create_all(bind=engine, tables=[CorpLookup.__table__])
with engine.begin() as conn:
    if "profile" not in {col["name"] for col in inspect(conn).get_columns("corp_lookup")}:
        conn.execute(text("ALTER TABLE corp_lookup ADD COLUMN profile JSON"))



def _clean(s) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def _norm(v) -> str:
    v = unicodedata.normalize("NFD", str(v or "")).replace("đ", "d").replace("Đ", "D")
    words = re.sub(r"[^a-z0-9]+", " ", "".join(ch for ch in v if not unicodedata.combining(ch)).lower()).strip()
    words = re.sub(r"\bcong ty\b", "cty", words)
    words = re.sub(r"\btrach nhiem huu han\b", "tnhh", words)
    words = re.sub(r"\bco phan\b", "cp", words)
    return words


def same_name(a, b) -> bool:
    left_words, right_words = _norm(a), _norm(b)
    # Ignore a leading legal form, while keeping the registered name intact.
    left_core = re.sub(r"^(?:cty )?(?:tnhh|cp) ", "", left_words)
    right_core = re.sub(r"^(?:cty )?(?:tnhh|cp) ", "", right_words)
    if left_core and right_core and (left_core == right_core or
        (min(len(left_core), len(right_core)) >= 3 and
         (left_core == "bot giat " + right_core or right_core == "bot giat " + left_core))):
        return True
    left, right = left_words.replace(" ", ""), right_words.replace(" ", "")
    if not left or not right:
        return False
    if left == right:
        return True
    # A similarity of at least 80% allows one edit per five characters.
    limit = max(len(left), len(right)) // 5
    return Levenshtein.distance(left, right, score_cutoff=limit) <= limit


def allowed_source(raw: str, mst: str) -> bool:
    """Chỉ chấp nhận hồ sơ HTTPS trên masothue.com có tiền tố đúng MST."""
    try:
        u = urlparse(raw)
        if u.scheme != "https" or u.username or u.password or u.port:
            return False
        match = re.fullmatch(r"/(\d{10}(?:-\d{3})?|\d{12})-[a-z0-9][a-z0-9-]*/?", u.path, re.I)
        return u.hostname in ("masothue.com", "www.masothue.com") and bool(match and match[1] == mst)
    except ValueError:
        return False


def first_phone(raw: str) -> str:
    for part in re.split(r"[;,/]", raw or ""):
        v = re.sub(r"[\s().-]", "", part)
        if PHONE_RE.match(v):
            return v
    return ""


def contact_updates(c: CorpCustomer, res: dict) -> dict:
    """Prepare values for empty contact fields only."""
    changes = {}
    if res.get("status") != "matched":
        return changes
    person = res.get("director") or res.get("representative")
    if person and not _clean(c.contact_name):
        changes["contact_name"] = person[:160]
        if res.get("director") and not c.contact_title:
            changes["contact_title"] = "GD"
    if res.get("phone") and not c.contact_phone:
        changes["contact_phone"] = res["phone"]
    return changes


def _row_dict(r: CorpLookup):
    return {"customer_id": r.customer_id, "tax_code": r.tax_code, "status": r.status, "message": r.message,
            "representative": r.representative, "address": r.address, "operating_status": r.operating_status,
            "profile": r.profile or {}, "phone": r.phone, "source_url": r.source_url, "checked_at": r.checked_at.isoformat() if r.checked_at else None}


class ResultIn(BaseModel):
    status: str
    only_missing: bool = False
    message: Optional[str] = None
    taxCode: Optional[str] = None
    name: Optional[str] = None
    representative: Optional[str] = None
    address: Optional[str] = None
    operatingStatus: Optional[str] = None
    phone: Optional[str] = None
    sourceURL: Optional[str] = None
    director: str = Field(default="", max_length=160)
    businessType: str = Field(default="", max_length=500)
    fields: dict[str, str] = Field(default_factory=dict, max_length=100)
    industries: str = Field(default="", max_length=100000)


def validate_result(c: CorpCustomer, body: ResultIn) -> dict:
    """Kiểm tra lại kết quả trình duyệt gửi lên. Không đạt → hạ về not_found kèm lý do (không điền gì)."""
    mst = _clean(c.tax_code)
    status = body.status if body.status in STATUSES else "error"
    res = {"status": status, "message": _clean(body.message)[:500] or None}
    if status != "matched":
        return res
    reasons = []
    if not MST_RE.fullmatch(mst) or _clean(body.taxCode) != mst:
        reasons.append("MST trên hồ sơ không trùng MST của khách")
    if not body.name or not same_name(c.name, body.name):
        reasons.append(f"tên trên hồ sơ ('{_clean(body.name)[:80]}') khác tên khách")
    if not body.sourceURL or not allowed_source(body.sourceURL, mst):
        reasons.append("URL nguồn không phải trang hồ sơ công khai được chấp nhận")
    if reasons:
        return {"status": "not_found", "message": "Bỏ kết quả: " + "; ".join(reasons)}
    rep = _clean(body.representative)
    res.update(representative=rep if 3 <= len(rep) <= 160 else "", address=_clean(body.address)[:300],
               operating_status=_clean(body.operatingStatus)[:120], phone=first_phone(body.phone or ""),
               source_url=body.sourceURL.split("?")[0], message="Khớp MST")
    fields = {k.strip()[:120]: v.strip()[:4000] for k, v in body.fields.items() if k.strip() and v.strip()}
    res["director"] = _clean(body.director)
    res["profile"] = {"name": _clean(body.name), "fields": fields, "director": res["director"],
                      "business_type": _clean(body.businessType), "industries": body.industries.strip()}
    return res


# ── API ────────────────────────────────────────────────────────────────────────
@router.get("/pending")
def pending(only_missing: bool = True, limit: int = 50, user=Depends(current_user)):
    """Khách có MST hợp lệ, (mặc định) chưa có người liên hệ và chưa từng tra — để trình duyệt tra lần lượt."""
    db = SessionLocal()
    try:
        q = db.query(CorpCustomer).filter(CorpCustomer.tax_code.isnot(None), CorpCustomer.tax_code != "")
        vis = visible_ids(db, user)
        if vis is not None:
            q = q.filter(CorpCustomer.customer_id.in_(vis))
        done = {r[0] for r in db.query(CorpLookup.customer_id).filter(CorpLookup.status.in_(("matched", "not_found", "bad_mst")))}
        out = []
        for c in q.order_by(CorpCustomer.employees.desc()):
            if c.customer_id in done or not MST_RE.match(_clean(c.tax_code)):
                continue
            if only_missing and _clean(c.contact_name):
                continue
            out.append({"customer_id": c.customer_id, "tax_code": _clean(c.tax_code), "name": c.name})
            if len(out) >= max(1, min(limit, 500)):
                break
        return out
    finally:
        db.close()


@router.get("/{cid}")
def last_result(cid: str, user=Depends(current_user)):
    db = SessionLocal()
    try:
        customer = get_customer_or_403(db, user, cid)
        r = db.get(CorpLookup, cid)
        return _row_dict(r) if r and r.tax_code == _clean(customer.tax_code) else {"status": "none"}
    finally:
        db.close()


@router.post("/{cid}/result")
def save_result(cid: str, body: ResultIn, request: Request, user=Depends(current_user)):
    db = SessionLocal()
    try:
        db.execute(text("BEGIN IMMEDIATE"))
        c = get_customer_or_403(db, user, cid)
        if body.only_missing and _clean(c.contact_name):
            return {"status": "skipped", "filled": []}
        res = validate_result(c, body)
        changes = contact_updates(c, res)
        if changes:
            expected = {field: getattr(c, field) for field in changes}
            if body.only_missing:
                expected["contact_name"] = c.contact_name
            changed = rm_filter(db.query(CorpCustomer), user).filter_by(
                customer_id=cid, tax_code=c.tax_code, name=c.name, **expected
            ).update(changes, synchronize_session=False)
            if not changed:
                if body.only_missing:
                    return {"status": "skipped", "filled": []}
                raise HTTPException(409, "Hồ sơ vừa thay đổi. Vui lòng tải lại và tra cứu lại.")
        row = db.get(CorpLookup, cid) or CorpLookup(customer_id=cid, tax_code=c.tax_code or "")
        if res["status"] != "matched" and row.tax_code == _clean(c.tax_code) and row.source_url:
            db.rollback()
            audit(user, "customer.lookup", "customer", cid, res["status"], client_ip(request))
            return {**res, "filled": []}
        if row.tax_code != _clean(c.tax_code):
            row.profile = row.representative = row.address = row.operating_status = row.phone = row.source_url = None
        row.tax_code, row.status, row.message, row.checked_at = _clean(c.tax_code), res["status"], res.get("message"), datetime.utcnow()
        if res["status"] == "matched":
            if body.fields or not row.profile:
                row.profile = res["profile"]
            row.representative, row.address = res["representative"], res["address"]
            row.operating_status, row.phone, row.source_url = res["operating_status"], res["phone"], res["source_url"]
        db.merge(row)
        if res["status"] == "matched":
            import_director(db, user, c, res)
        res["filled"] = list(changes)
        db.commit()
        audit(user, "customer.lookup", "customer", cid, f"{res['status']} {','.join(res['filled'])}"[:300], client_ip(request))
        return {**_row_dict(db.get(CorpLookup, cid)), "filled": res["filled"]}
    finally:
        db.close()

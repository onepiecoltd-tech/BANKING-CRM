"""Thêm / sửa / xóa khách hàng DN (nhập liệu thủ công) + chuyển danh mục."""
import re
from datetime import date
from typing import Optional

from fastapi import APIRouter, HTTPException, Request, Depends
from pydantic import BaseModel, Field

from src.database import SessionLocal
from src.accounts.deps import current_user, require_admin, client_ip
from src.branch.ledger import append_receipt, digest
from sqlalchemy import text
from src.accounts.service import audit
from .models import (CorpCustomer, CorpMonthly, CorpInteraction, CorpOpportunity, CorpMessage, CorpCampaignTarget,
                     CorpOptOut, customer_dict)
from .catalog import PRODUCTS, TITLES, LIFECYCLES
from sqlalchemy import or_
from .access import get_customer_or_403, is_admin, active_rm_names, NO_RM

router = APIRouter(prefix="/api/corp", tags=["corporate-crud"])

LANGS = ("vi", "zh", "en")


def segment_for(rev_bn: float) -> str:
    return "Large" if rev_bn >= 1500 else "Middle" if rev_bn >= 300 else "SME"


class CustomerIn(BaseModel):
    name: str = Field(min_length=2)
    name_zh: Optional[str] = None
    tax_code: Optional[str] = None
    ownership: str = "Nội địa"
    investor_country: Optional[str] = None
    industry: str = "Chưa phân loại"
    province: str = "Chưa rõ"
    industrial_zone: Optional[str] = None
    employees: int = Field(0, ge=0)
    annual_revenue_bn: float = Field(0, ge=0)
    total_assets_bn: float = Field(0, ge=0)
    equity_bn: float = 0
    export_usd_m: float = Field(0, ge=0)
    import_usd_m: float = Field(0, ge=0)
    fx_exposure_usd_m: float = Field(0, ge=0)
    casa_balance_bn: float = Field(0, ge=0)
    deposit_bn: float = Field(0, ge=0)
    loan_outstanding_bn: float = Field(0, ge=0)
    credit_limit_bn: float = Field(0, ge=0)
    limit_expiry: Optional[date] = None
    debt_group: int = Field(1, ge=1, le=5)
    relationship_years: int = Field(0, ge=0)
    products_held: list[str] = []
    rm_name: Optional[str] = None
    contact_name: Optional[str] = None
    contact_name_zh: Optional[str] = None
    contact_title: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    preferred_language: str = "vi"
    lifecycle: str = "prospect"


def validate_customer(d: dict) -> list[str]:
    """Trả về danh sách lỗi (rỗng = hợp lệ). Dùng chung cho nhập tay và import."""
    errs = []
    if d["ownership"] not in ("Nội địa", "FDI"):
        errs.append("Loại hình phải là 'Nội địa' hoặc 'FDI'")
    if d.get("tax_code") and not re.fullmatch(r"\d{10}(-\d{3})?", d["tax_code"]):
        errs.append("Mã số thuế cần 10 chữ số hoặc 10 chữ số kèm dấu gạch nối và 3 chữ số")
    if d.get("contact_email") and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", d["contact_email"]):
        errs.append("Email liên hệ không hợp lệ")
    if d.get("contact_phone") and not re.fullmatch(r"\+?\d{8,13}", d["contact_phone"]):
        errs.append("Số điện thoại liên hệ không hợp lệ")
    if d["preferred_language"] not in LANGS:
        errs.append("Ngôn ngữ ưu tiên phải là vi / zh / en")
    if d.get("lifecycle", "prospect") not in LIFECYCLES:
        errs.append("Loại khách phải là 'prospect' (KH mới) hoặc 'existing' (hiện hữu)")
    if d.get("contact_title") and d["contact_title"] not in TITLES:
        errs.append("Chức danh liên hệ phải là GD / PGD / KTT / CFO")
    bad = [p for p in d.get("products_held", []) if p not in PRODUCTS]
    if bad:
        errs.append("Sản phẩm không hợp lệ: " + ", ".join(bad))
    if d["credit_limit_bn"] and d["loan_outstanding_bn"] > d["credit_limit_bn"] * 1.5:
        errs.append("Dư nợ vượt quá 150% hạn mức — kiểm tra lại số liệu")
    if d["credit_limit_bn"] and not d.get("limit_expiry"):
        pass  # chỉ cảnh báo ở import, không chặn
    return errs


def normalize_input(d: dict) -> dict:
    d = dict(d)
    d["name"] = d["name"].strip()
    d["tax_code"] = (d.get("tax_code") or "").strip() or None
    if d["ownership"] == "Nội địa":
        d["investor_country"] = None
    d["segment"] = segment_for(d["annual_revenue_bn"])
    d["products_held"] = sorted(set(d.get("products_held") or []))
    if not d.get("contact_title"):
        d["contact_title"] = None
    return d


def next_id(db) -> str:
    n = 0
    for (cid,) in db.query(CorpCustomer.customer_id).filter(CorpCustomer.customer_id.like("DN%")):
        m = re.fullmatch(r"DN(\d+)", cid)
        if m:
            n = max(n, int(m.group(1)))
    return f"DN{n + 1:05d}"


@router.post("/customers")
def create_customer(body: CustomerIn, request: Request, user=Depends(current_user)):
    d = normalize_input(body.model_dump())
    errs = validate_customer(d)
    if errs:
        raise HTTPException(400, "; ".join(errs))
    db = SessionLocal()
    try:
        db.execute(text("BEGIN IMMEDIATE"))
        if d["tax_code"] and db.query(CorpCustomer).filter_by(tax_code=d["tax_code"]).first():
            raise HTTPException(409, "Mã số thuế đã tồn tại trong hệ thống")
        d["rm_name"] = (d.get("rm_name") or user.rm_name) if is_admin(user) else user.rm_name
        d["customer_id"] = next_id(db)
        db.add(CorpCustomer(**d))
        append_receipt(db,user,"corporate.create",{"id":d["customer_id"],"after":d})
        db.commit()
        audit(user, "customer.create", "customer", d["customer_id"], d["name"], client_ip(request))
        return {"customer_id": d["customer_id"]}
    finally:
        db.close()


@router.put("/customers/{cid}")
def update_customer(cid: str, body: CustomerIn, request: Request, user=Depends(current_user)):
    d = normalize_input(body.model_dump())
    errs = validate_customer(d)
    if errs:
        raise HTTPException(400, "; ".join(errs))
    db = SessionLocal()
    try:
        db.execute(text("BEGIN IMMEDIATE"))
        c = get_customer_or_403(db, user, cid)
        expected = request.headers.get("if-match")
        if expected and expected != digest(customer_dict(c)):
            raise HTTPException(409, "Hồ sơ đã thay đổi. Đóng biểu mẫu và tải lại hồ sơ trước khi sửa.")
        if d["tax_code"]:
            dup = db.query(CorpCustomer).filter(CorpCustomer.tax_code == d["tax_code"], CorpCustomer.customer_id != cid).first()
            if dup:
                raise HTTPException(409, "Mã số thuế đã được dùng cho khách hàng khác")
        if is_admin(user):
            d["rm_name"] = d.get("rm_name") or c.rm_name
        else:
            d["rm_name"] = c.rm_name        # nhân viên không được chuyển danh mục
        before = customer_dict(c)
        for k, v in d.items():
            setattr(c, k, v)
        after = customer_dict(c)
        changed = [k for k in d if before.get(k) != after.get(k)]
        if changed:
            append_receipt(db,user,"corporate.edit",{"id":cid,"fields":{k:{"before":before.get(k),"after":after.get(k)} for k in changed}})
        db.commit()
        audit(user, "customer.update", "customer", cid, ", ".join(changed)[:500], client_ip(request))
        return {"ok": True}
    finally:
        db.close()


def purge_customers(db, ids: list[str]):
    from .results import Outcome, FollowUp
    from .precheck import Review
    from src.channels.inbox import purge_customer_channels
    purge_customer_channels(db, ids)
    for model in (Review, Outcome, FollowUp, CorpMonthly, CorpInteraction, CorpOpportunity, CorpMessage, CorpCampaignTarget, CorpOptOut):
        db.query(model).filter(model.customer_id.in_(ids)).delete(synchronize_session=False)
    db.query(CorpCustomer).filter(CorpCustomer.customer_id.in_(ids)).delete(synchronize_session=False)


@router.delete("/customers/{cid}")
def delete_customer(cid: str, request: Request, admin=Depends(require_admin)):
    db = SessionLocal()
    try:
        c = db.query(CorpCustomer).filter_by(customer_id=cid).first()
        if not c:
            raise HTTPException(404, "Không tìm thấy khách hàng")
        name = c.name
        before = customer_dict(c)
        purge_customers(db, [cid])
        append_receipt(db,admin,"corporate.delete",{"id":cid,"before":before})
        db.commit()
        audit(admin, "customer.delete", "customer", cid, name, client_ip(request))
        return {"ok": True}
    finally:
        db.close()


class ReassignIn(BaseModel):
    customer_ids: Optional[list[str]] = None
    from_rm: Optional[str] = None
    to_rm: str


@router.post("/customers/reassign")
def reassign(body: ReassignIn, request: Request, admin=Depends(require_admin)):
    """Chuyển KH sang CBBH khác (theo danh sách mã hoặc toàn bộ danh mục của cán bộ nguồn). Cán bộ nhận phải có tài khoản."""
    if not body.customer_ids and not body.from_rm:
        raise HTTPException(400, "Chọn danh sách khách hàng hoặc cán bộ nguồn")
    to = (body.to_rm or "").strip()
    db = SessionLocal()
    try:
        db.execute(text("BEGIN IMMEDIATE"))
        if to not in active_rm_names(db):
            raise HTTPException(400, "Cán bộ nhận phải có tài khoản đang hoạt động (tạo ở Quản trị → Người dùng)")
        q = db.query(CorpCustomer)
        if body.customer_ids:
            q = q.filter(CorpCustomer.customer_id.in_(body.customer_ids))
        elif body.from_rm == NO_RM:
            q = q.filter(or_(CorpCustomer.rm_name.is_(None), CorpCustomer.rm_name == ""))
        else:
            q = q.filter(CorpCustomer.rm_name == body.from_rm)
        previous = dict(q.with_entities(CorpCustomer.customer_id, CorpCustomer.rm_name).all())
        n = q.update({CorpCustomer.rm_name: to}, synchronize_session=False)
        if n:
            append_receipt(db,admin,"corporate.reassign",{"from":previous,"to":to,"count":n})
        db.commit()
        audit(admin, "customer.reassign", "customer", None, f"{n} KH → {to}", client_ip(request))
        return {"moved": n}
    finally:
        db.close()

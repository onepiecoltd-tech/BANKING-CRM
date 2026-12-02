"""Retail ownership and typed customer references shared by branch departments."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import (
    case,
    func,
    text,
    CheckConstraint,
    Column,
    ForeignKey,
    Integer,
    String,
    or_,
    event,
    DDL,
)
from sqlalchemy.dialects.sqlite import insert
from src.accounts.deps import current_user, require_admin
from src.accounts.models import AppUser
from src.corporate.access import rm_filter, get_customer_or_403
from src.corporate.models import CorpCustomer
from src.database import Base, Customer, get_db
from .ledger import append_receipt, digest

router = APIRouter(prefix="/api/branch", tags=["portfolios"])
Kind = Literal["retail", "corporate"]


class RetailOwner(Base):
    __tablename__ = "retail_owners"
    customer_id = Column(
        String,
        ForeignKey("customers.customer_id", ondelete="CASCADE"),
        primary_key=True,
    )
    owner_id = Column(Integer, ForeignKey("app_users.id"), nullable=False, index=True)


class CustomerLink(Base):
    __tablename__ = "branch_customer_links"
    task_id = Column(
        Integer,
        ForeignKey("branch_work_items.id", ondelete="CASCADE"),
        primary_key=True,
    )
    retail_id = Column(
        String, ForeignKey("customers.customer_id", ondelete="CASCADE"), index=True
    )
    corporate_id = Column(
        String, ForeignKey("corp_customers.customer_id", ondelete="CASCADE"), index=True
    )
    __table_args__ = (CheckConstraint("(retail_id IS NULL) <> (corporate_id IS NULL)"),)


# The existing SQLite installation does not enforce foreign_keys on every connection.
for parent, statements in [
    (
        "customers",
        "DELETE FROM retail_owners WHERE customer_id=OLD.customer_id; DELETE FROM branch_customer_links WHERE retail_id=OLD.customer_id;",
    ),
    (
        "corp_customers",
        "DELETE FROM branch_customer_links WHERE corporate_id=OLD.customer_id;",
    ),
]:
    event.listen(
        CustomerLink.__table__,
        "after_create",
        DDL(
            f"CREATE TRIGGER IF NOT EXISTS branch_cleanup_{parent} AFTER DELETE ON {parent} BEGIN {statements} END"
        ).execute_if(dialect="sqlite"),
    )


class Reference(BaseModel):
    kind: Kind
    id: str = Field(min_length=1, max_length=80)


class Allocation(BaseModel):
    customer_ids: list[str] = Field(min_length=1, max_length=200)
    owner_id: int = Field(gt=0)
    expected_owners: dict[str, int | None]


def retail_portfolio(db, user):
    q = db.query(Customer).outerjoin(
        RetailOwner, Customer.customer_id == RetailOwner.customer_id
    )
    return q if user.is_admin else q.filter(RetailOwner.owner_id == user.id)


def require_retail_customer(
    customer_id: str, user=Depends(current_user), db=Depends(get_db)
):
    if (
        not retail_portfolio(db, user)
        .filter(Customer.customer_id == customer_id)
        .first()
    ):
        raise HTTPException(404, "Không tìm thấy hồ sơ trong danh mục")


def save_reference(db, task_id, reference, user):
    if reference is not None:
        if reference.kind == "retail":
            require_retail_customer(reference.id, user, db)
        else:
            get_customer_or_403(db, user, reference.id)
    db.query(CustomerLink).filter_by(task_id=task_id).delete(synchronize_session=False)
    if reference:
        db.add(
            CustomerLink(
                task_id=task_id,
                retail_id=reference.id if reference.kind == "retail" else None,
                corporate_id=reference.id if reference.kind == "corporate" else None,
            )
        )


def references(db, user):
    from .router import WorkItem, visible

    ids = visible(db, user).with_entities(WorkItem.id).subquery()
    links = {}
    for kind, model, col, q in [
        ("retail", Customer, CustomerLink.retail_id, retail_portfolio(db, user)),
        (
            "corporate",
            CorpCustomer,
            CustomerLink.corporate_id,
            rm_filter(db.query(CorpCustomer), user),
        ),
    ]:
        results = q.join(CustomerLink, col == model.customer_id).join(
            ids, ids.c.id == CustomerLink.task_id
        )
        for tid, cid, name in results.with_entities(
            CustomerLink.task_id, model.customer_id, model.name
        ):
            links[tid] = {"kind": kind, "id": cid, "name": name}
    return links


@router.get("/retail/summary")
def retail_summary(user=Depends(current_user), db=Depends(get_db)):
    total, owned, pending = (
        retail_portfolio(db, user)
        .with_entities(
            func.count(Customer.customer_id),
            func.count(RetailOwner.owner_id),
            func.count(case((Customer.kyc_status == "pending", 1))),
        )
        .one()
    )
    return {
        "total": total,
        "assigned": owned,
        "unassigned": total - owned,
        "pending_kyc": pending,
    }


@router.get("/customer-options")
def customer_options(
    kind: Kind,
    q: str = Query(min_length=1, max_length=100),
    user=Depends(current_user),
    db=Depends(get_db),
):
    model, query = (
        (Customer, retail_portfolio(db, user))
        if kind == "retail"
        else (CorpCustomer, rm_filter(db.query(CorpCustomer), user))
    )
    rows = (
        query.filter(
            or_(
                model.customer_id.contains(q, autoescape=True),
                model.name.contains(q, autoescape=True),
            )
        )
        .order_by(model.name, model.customer_id)
        .limit(20)
    )
    return [{"id": r.customer_id, "name": r.name, "kind": kind} for r in rows]


@router.post("/retail/assign")
def assign_retail(body: Allocation, admin=Depends(require_admin), db=Depends(get_db)):
    db.execute(text("BEGIN IMMEDIATE"))
    if not db.query(AppUser.id).filter_by(id=body.owner_id, is_active=True).first():
        raise HTTPException(422, "Tài khoản nhận không hoạt động")
    ids = sorted(set(body.customer_ids))
    if db.query(Customer).filter(Customer.customer_id.in_(ids)).count() != len(ids):
        raise HTTPException(422, "Danh sách có mã không thuộc khách hàng cá nhân")
    existing = dict(
        db.query(RetailOwner.customer_id, RetailOwner.owner_id)
        .filter(RetailOwner.customer_id.in_(ids))
        .all()
    )
    if set(body.expected_owners) != set(ids) or any(
        existing.get(cid) != body.expected_owners[cid] for cid in ids
    ):
        raise HTTPException(
            409, "Phân công đã thay đổi. Tải lại danh sách trước khi gán."
        )
    changed = [cid for cid in ids if existing.get(cid) != body.owner_id]
    if changed:
        stmt = insert(RetailOwner).values(
            [{"customer_id": cid, "owner_id": body.owner_id} for cid in changed]
        )
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=["customer_id"], set_={"owner_id": body.owner_id}
            )
        )
        append_receipt(
            db,
            admin,
            "retail.assign",
            {"from": existing, "ids": changed, "to": body.owner_id},
        )
        db.commit()
    return {"moved": len(changed)}


class PersonForm(BaseModel):
    name: str = Field(min_length=2, max_length=160, pattern=r".*\S.*")
    city: str = Field(default="", max_length=120)
    occupation: str = Field(default="", max_length=120)
    segment: Literal["mass", "affluent", "premium"]


def person_fields(person):
    return {
        key: getattr(person, key)
        for key in ("name", "city", "occupation", "segment", "kyc_status")
    }


@router.post("/retail/customers", status_code=201)
def create_person(body: PersonForm, user=Depends(current_user), db=Depends(get_db)):
    from uuid import uuid4

    cid = "CN-" + uuid4().hex[:16]
    fields = {k: v.strip() for k, v in body.model_dump().items()}
    if len(fields["name"]) < 2:
        raise HTTPException(422, "Tên khách hàng quá ngắn")
    person = Customer(customer_id=cid, kyc_status="pending", **fields)
    db.add(person)
    db.flush()
    db.add(RetailOwner(customer_id=cid, owner_id=user.id))
    append_receipt(
        db,
        user,
        "retail.create",
        {"id": cid, "owner_id": user.id, "after": person_fields(person)},
    )
    db.commit()
    return {"id": cid}


class PersonEdit(PersonForm):
    kyc_status: Literal["pending", "verified", "failed"] | None = None
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


@router.patch("/retail/customers/{customer_id}")
def edit_person(
    customer_id: str, body: PersonEdit, user=Depends(current_user), db=Depends(get_db)
):
    db.execute(text("BEGIN IMMEDIATE"))
    person = (
        retail_portfolio(db, user).filter(Customer.customer_id == customer_id).first()
    )
    if not person:
        raise HTTPException(404, "Không tìm thấy khách hàng trong danh mục")
    before = person_fields(person)
    if digest(before) != body.revision:
        raise HTTPException(
            409, "Hồ sơ đã thay đổi. Đóng biểu mẫu và mở lại để lấy dữ liệu mới."
        )
    after = {
        k: v.strip()
        for k, v in body.model_dump(exclude={"revision"}, exclude_none=True).items()
    }
    if (
        "kyc_status" in after
        and after["kyc_status"] != before["kyc_status"]
        and not user.is_admin
    ):
        raise HTTPException(
            403, "Chỉ quản trị viên được thay đổi trạng thái xác minh KYC"
        )
    if len(after["name"]) < 2:
        raise HTTPException(422, "Tên khách hàng quá ngắn")
    changed = {
        k: {"before": before[k], "after": v}
        for k, v in after.items()
        if (before[k] or "") != v
    }
    for key in changed:
        setattr(person, key, after[key])
    if changed:
        append_receipt(db, user, "retail.edit", {"id": customer_id, "fields": changed})
    db.commit()
    return {"id": customer_id}

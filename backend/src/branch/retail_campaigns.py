"""Per-user batch receipts. Each request can dispatch at most once."""

from datetime import datetime, timedelta
from hashlib import sha256
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Integer, JSON, String
from sqlalchemy.dialects.sqlite import insert

from src.database import Base, Customer, IdentityGraph
from .portfolio import retail_portfolio


class SendItem(BaseModel):
    customer_id: str
    customer_name: str
    product_id: str
    message: str
    phone_number: str
    framework: str = "AIDA"


class BatchRequest(BaseModel):
    request_id: UUID = Field(default_factory=uuid4)
    drafts: list[SendItem] = Field(min_length=1, max_length=500)
    sandbox: bool = True
    sandbox_number: str = ""
    sender_backend: Literal["mock", "twilio", "whatsapp-web"] | None = None


class Batch(Base):
    __tablename__ = "retail_campaign_batches"
    owner_id = Column(Integer, primary_key=True)
    key = Column(String, primary_key=True)
    fingerprint = Column(String, nullable=False)
    total = Column(Integer, nullable=False)
    outcomes = Column(JSON, nullable=False)
    touched = Column(DateTime, nullable=False)
    started = Column(Integer, nullable=False)


def summary(batch):
    counts = dict(sent=0, rejected=0, failed=0, simulated=0, unknown=0)
    for result in batch.outcomes:
        counts[outcome(result["status"])] += 1
    pending = batch.total - len(batch.outcomes)
    interrupted = pending > 0 and datetime.utcnow() - batch.touched > timedelta(
        minutes=5
    )
    unsent = 0
    if interrupted:
        counts["unknown"] += batch.started - len(batch.outcomes)
        unsent = batch.total - batch.started
        pending = 0
    return dict(
        request_id=batch.key,
        total=batch.total,
        pending=pending,
        unsent=unsent,
        interrupted=interrupted,
        **counts,
    )


def outcome(status):
    return {
        "sent": "sent",
        "suppressed": "rejected",
        "blocked_spam": "rejected",
        "out_of_scope": "rejected",
        "error": "failed",
        "sent_mock": "simulated",
    }.get(status, "unknown")


def crm_phone(db, cid):
    row = (
        db.query(IdentityGraph.identifier_value)
        .filter_by(canonical_id=cid, identifier_type="mobile")
        .order_by(IdentityGraph.id)
        .first()
    )
    phone = row[0] if row else ""
    if phone and phone.startswith("+"):
        return phone
    if phone and phone.isdigit() and len(phone) == 10:
        if phone.startswith("0"):
            return "+84" + phone[1:]
        if phone[0] in "6789":
            return "+91" + phone
    return None


def dispatch_batch(db, user, body, backend, sandbox_phone, send, sandbox_sessions):
    ids = {item.customer_id for item in body.drafts}
    scoped = retail_portfolio(db, user)
    if scoped.filter(Customer.customer_id.in_(ids)).count() != len(ids):
        raise HTTPException(404, "Danh sách có khách hàng ngoài danh mục phụ trách")
    if body.sandbox and not sandbox_phone and backend != "mock":
        raise HTTPException(422, "Nhập số thử nghiệm trước khi gửi")
    key = str(body.request_id)
    fingerprint = sha256(body.model_dump_json().encode()).hexdigest()
    claim = db.execute(
        insert(Batch)
        .values(
            owner_id=user.id,
            key=key,
            fingerprint=fingerprint,
            total=len(body.drafts),
            outcomes=[],
            touched=datetime.utcnow(),
            started=0,
        )
        .on_conflict_do_nothing()
    )
    db.commit()
    batch = db.get(Batch, (user.id, key))
    details = dict(
        backend=backend,
        sandbox=body.sandbox,
        sandbox_number=sandbox_phone if body.sandbox else None,
    )
    if not claim.rowcount:
        if batch.fingerprint != fingerprint:
            raise HTTPException(409, "Mã lượt gửi đã được dùng cho nội dung khác")
        return dict(**summary(batch), results=batch.outcomes, **details)
    results = []
    for item in body.drafts:
        batch.started += 1
        batch.touched = datetime.utcnow()
        db.commit()
        allowed = scoped.filter(Customer.customer_id == item.customer_id).count()
        phone = sandbox_phone if body.sandbox else item.phone_number.strip()
        if allowed and not body.sandbox and not phone:
            phone = crm_phone(db, item.customer_id)
        if not allowed:
            result = {"status": "out_of_scope"}
        elif not phone and backend != "mock":
            result = {"status": "error", "error": "Thiếu số điện thoại"}
        else:
            try:
                result = send(
                    customer_id=item.customer_id,
                    phone_number=phone or "",
                    message=item.message,
                    product_id=item.product_id,
                    framework_used=item.framework,
                    sender_backend=backend,
                )
            except Exception:
                result = {
                    "status": "unknown",
                    "error": "Chưa xác nhận được kết quả gửi",
                }
        # Keep only identifiers and status for reconciliation.
        receipt = dict(
            customer_id=item.customer_id,
            status=result.get("status", "unknown"),
            backend=backend,
        )
        batch.outcomes = [*batch.outcomes, receipt]
        batch.touched = datetime.utcnow()
        db.commit()
        if body.sandbox and result.get("status") == "sent":
            queue = sandbox_sessions.setdefault(phone, [])
            if not any(entry["customer_id"] == item.customer_id for entry in queue):
                queue.append(
                    {
                        "customer_id": item.customer_id,
                        "product_id": item.product_id,
                        "message": item.message,
                    }
                )
        results.append(
            dict(
                customer_name=item.customer_name,
                intended_phone=item.phone_number,
                sent_to=phone,
                sandbox=body.sandbox,
                **{**result, "customer_id": item.customer_id},
            )
        )
    return dict(**summary(batch), results=results, **details)

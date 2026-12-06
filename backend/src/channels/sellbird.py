"""Per-campaign Sellbird exports and signed reply and appointment receipts."""

import csv
import hashlib
import hmac
import io
import os
import re
import time
from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import Column, Integer, String
from sqlalchemy.exc import IntegrityError

from src.accounts.deps import current_user
from src.branch.ledger import append_receipt
from src.corporate.access import get_settings, rm_filter
from src.corporate.models import CorpCampaign, CorpCampaignTarget, CorpCustomer, CorpOptOut, customer_dict
from src.corporate.outreach import _camp_scope, _last_out_map, _suppression_reason
from src.corporate.results import FollowUp, VN
from src.database import Base, get_db
from .inbox import Delivery, attach

router = APIRouter(prefix="/api/corp/campaigns", tags=["sellbird"])
EMAIL = re.compile(r"[a-z0-9][^@\s,;<>]*@[^@\s,;<>]+\.[^@\s,;<>]+", re.ASCII)
CALLBACK = "Liên hệ lại theo phản hồi Sellbird"
APPOINTMENT = "Lịch hẹn Sellbird"
EVENTS = {"reply.received", "meeting.booked"}
MAX_EVENT_BYTES = 128 * 1024


class ExportedTarget(Base):
    __tablename__ = "corp_sellbird_targets"
    campaign_id = Column(Integer, primary_key=True)
    email_key = Column(String(64), primary_key=True)
    target_id = Column(Integer, nullable=False, index=True)
    customer_id = Column(String, nullable=False)


def secret(cid: int):
    return os.environ.get(f"CRM_SELLBIRD_WEBHOOK_SECRET_{cid}", "").strip()


def email_key(cid, email, key):
    return hmac.new(key.encode(), f"{cid}:{email}".encode(), hashlib.sha256).hexdigest()


def spreadsheet_text(value):
    value = (value or "").strip()
    return "'" + value if value.startswith(("=", "+", "-", "@")) else value


@router.post("/{cid}/sellbird/export")
def export(cid: int, user=Depends(current_user), db=Depends(get_db)):
    campaign = _camp_scope(db.query(CorpCampaign), user).filter_by(id=cid).first()
    if not campaign:
        raise HTTPException(404, "Không tìm thấy chiến dịch")
    if campaign.channel != "email" or campaign.status != "Đang chạy":
        raise HTTPException(409, "Chỉ xuất chiến dịch email đang chạy")
    key = secret(cid)
    if not key:
        raise HTTPException(409, "Quản trị viên chưa cấu hình Sellbird cho chiến dịch")
    rows = rm_filter(
        db.query(CorpCampaignTarget, CorpCustomer).join(
            CorpCustomer, CorpCustomer.customer_id == CorpCampaignTarget.customer_id
        ), user
    ).filter(CorpCampaignTarget.campaign_id == cid).order_by(CorpCampaignTarget.id).all()
    addresses = Counter((customer.contact_email or "").strip().casefold() for _, customer in rows)
    cfg = get_settings(db)
    opted_out = {row[0] for row in db.query(CorpOptOut.customer_id)}
    last = _last_out_map(db, {customer.customer_id for _, customer in rows})
    today = datetime.now(VN).date()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(("email", "name", "title", "company"))
    exported = 0
    for target, customer in rows:
        email = (customer.contact_email or "").strip().casefold()
        if target.status != "Chưa liên hệ" or addresses[email] != 1 or not EMAIL.fullmatch(email):
            continue
        if _suppression_reason(customer_dict(customer), cfg, "email", opted_out, last, today)[0]:
            continue
        address_key = email_key(cid, email, key)
        binding = db.get(ExportedTarget, (cid, address_key))
        if binding and (binding.target_id, binding.customer_id) != (target.id, customer.customer_id):
            continue
        if not binding:
            db.add(ExportedTarget(campaign_id=cid, email_key=address_key, target_id=target.id, customer_id=customer.customer_id))
        writer.writerow((email, *map(spreadsheet_text, (
            customer.contact_name, customer.contact_title, customer.name,
        ))))
        exported += 1
    if not exported:
        raise HTTPException(409, "Không có email duy nhất đủ điều kiện để xuất")
    try:
        append_receipt(db, user, "sellbird.export", {"campaign": cid, "count": exported})
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Chiến dịch vừa được cập nhật. Hãy xuất lại.")
    return Response(output.getvalue(), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="sellbird-{cid}.csv"',
        "Cache-Control": "no-store",
    })


class Person(BaseModel):
    email: str = Field(default="", max_length=254)


class Meeting(BaseModel):
    starts_at: datetime | None = None


class EventData(BaseModel):
    person: Person
    text: str = Field(default="", max_length=80000)
    intent: str = Field(default="", max_length=80)
    meeting: Meeting | None = None


class Event(BaseModel):
    id: str = Field(min_length=1, max_length=150)
    type: str
    created_at: datetime
    data: EventData


def valid_signature(key, header, raw):
    match = re.fullmatch(r"t=([0-9]{1,12}),v1=([0-9a-f]{64})", header)
    if not match or abs(time.time() - int(match[1])) > 300:
        return False
    expected = hmac.new(key.encode(), match[1].encode() + b"." + raw, hashlib.sha256)
    return hmac.compare_digest(expected.hexdigest(), match[2])


def utc(value):
    return value.replace(tzinfo=value.tzinfo or timezone.utc).astimezone(timezone.utc)


def update_followup(db, target, action, due):
    plan = db.get(FollowUp, target.id)
    if plan is None:
        db.add(FollowUp(target_id=target.id, campaign_id=target.campaign_id,
                        customer_id=target.customer_id, due=due, action=action))
    elif action.startswith(APPOINTMENT) and (plan.action == CALLBACK or plan.action.startswith(APPOINTMENT)):
        plan.due, plan.action, plan.version = due, action, plan.version + 1


@router.post("/{cid}/sellbird/events")
async def events(cid: int, request: Request, db=Depends(get_db)):
    key = secret(cid)
    if not key:
        raise HTTPException(404)
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_EVENT_BYTES:
            raise HTTPException(413)
        raw.extend(chunk)
    if not valid_signature(key, request.headers.get("Sellbird-Signature", ""), raw):
        raise HTTPException(401)
    if request.headers.get("Sellbird-Event") == "test.ping":
        return {"status": "ok"}
    try:
        event = Event.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "Sự kiện Sellbird không hợp lệ")
    if event.type not in EVENTS:
        return {"status": "ignored"}
    email = event.data.person.email.strip().casefold()
    if not email:
        return {"status": "ignored"}
    return receive_event(db, cid, key, event, email)


def receive_event(db, cid, key, event, email):
    campaign = db.get(CorpCampaign, cid)
    if not campaign or campaign.channel != "email":
        return {"status": "ignored"}
    lookup = dict(provider="sellbird", account=str(cid), key=event.id)
    if db.query(Delivery.id).filter_by(**lookup).first():
        return {"status": "duplicate"}
    binding = db.get(ExportedTarget, (cid, email_key(cid, email, key)))
    target = db.get(CorpCampaignTarget, binding.target_id) if binding else None
    customer = db.get(CorpCustomer, target.customer_id) if target and target.campaign_id == cid and target.customer_id == binding.customer_id else None
    if customer and (customer.contact_email or "").strip().casefold() != email:
        customer = None
    occurred = utc(event.created_at)
    is_reply = event.type == "reply.received"
    item = Delivery(
        **lookup, sender=email, direction="in",
        subject="Phản hồi Sellbird" if is_reply else "Lịch hẹn Sellbird",
        body=(event.data.text[:16000] or "(Phản hồi không có văn bản)") if is_reply else "",
        status="unmatched" if is_reply else "unmatched_event",
        occurred=occurred.replace(tzinfo=None), campaign_id=cid if customer else None,
    )
    db.add(item)
    try:
        db.flush()
        if customer and is_reply:
            attach(db, item, customer)
            if event.data.intent in ("opt_out", "opted_out", "unsubscribe") and not db.get(CorpOptOut, customer.customer_id):
                db.add(CorpOptOut(customer_id=customer.customer_id, reason="Phản hồi qua Sellbird", created_by="sellbird"))
            if db.get(CorpOptOut, customer.customer_id):
                target.status, target.updated_at = "Từ chối", item.occurred
                plan = db.get(FollowUp, target.id)
                if plan and plan.action == CALLBACK:
                    db.delete(plan)
            elif campaign.status == "Đang chạy" and event.data.text.strip():
                due = occurred.astimezone(VN).date() + timedelta(days=1)
                update_followup(db, target, CALLBACK, max(due, datetime.now(VN).date()))
        elif customer:
            item.customer_id, item.status = customer.customer_id, "meeting_booked"
            starts = event.data.meeting.starts_at if event.data.meeting else None
            local = utc(starts).astimezone(VN) if starts else None
            if campaign.status == "Đang chạy" and not db.get(CorpOptOut, customer.customer_id):
                action = f"{APPOINTMENT} lúc {local:%H:%M}" if local else f"{APPOINTMENT} cần xác nhận giờ"
                update_followup(db, target, action, local.date() if local else datetime.now(VN).date())
        db.commit()
    except IntegrityError:
        db.rollback()
        if db.query(Delivery.id).filter_by(**lookup).first():
            return {"status": "duplicate"}
        raise
    return {"status": item.status}

"""Provider receipts, explicit identity links and scoped corporate conversation delivery."""

import hashlib
import hmac
import json
import re
from datetime import datetime, timezone, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.exc import IntegrityError

from src.accounts.deps import current_user, require_admin
from src.branch.ledger import append_receipt
from src.corporate.access import get_customer_or_403, get_settings
from src.corporate.results import VN
from src.corporate.outreach import _suppression_reason
from src.corporate.models import CorpCampaign, customer_dict
from src.corporate.conversations import classify
from src.corporate.models import (
    CorpCustomer,
    CorpMessage,
    CorpOptOut,
    CorpCampaignTarget,
)
from src.database import Base, get_db
from . import health, providers as P

router = APIRouter(prefix="/api/channels", tags=["business-channels"])
Channel = Literal["gmail", "outlook", "zalo"]


class Delivery(Base):
    __tablename__ = "crm_channel_delivery"
    id = Column(Integer, primary_key=True)
    provider = Column(String, nullable=False)
    account = Column(String, nullable=False)
    key = Column(String, nullable=False)
    sender = Column(String, nullable=False)
    direction = Column(String, nullable=False)
    status = Column(String, nullable=False)
    subject = Column(String, nullable=False)
    body = Column(Text, nullable=False)
    occurred = Column(DateTime, nullable=False)
    customer_id = Column(String, index=True)
    message_id = Column(Integer, index=True)
    actor = Column(String)
    campaign_id = Column(Integer)
    __table_args__ = (UniqueConstraint("provider", "account", "key"),)


class Identity(Base):
    __tablename__ = "crm_channel_identity"
    id = Column(Integer, primary_key=True)
    provider = Column(String, nullable=False)
    account = Column(String, nullable=False)
    address = Column(String, nullable=False)
    customer_id = Column(String, nullable=False)
    __table_args__ = (UniqueConstraint("provider", "account", "address"),)


class Cursor(Base):
    __tablename__ = "crm_channel_cursor"
    key = Column(String, primary_key=True)
    cursor = Column(Text, default="")


@router.get("")
def channels(user=Depends(current_user)):
    return {p: P.configured(p) for p in P.REQUIRED}


@router.get("/health")
def channel_health(admin=Depends(require_admin), db=Depends(get_db)):
    from . import telegram
    rows = {p: health.observations(db, p, P.account(p)) for p in P.REQUIRED}
    rows["telegram"] = health.observations(db, "telegram", telegram.bot_name())
    return rows


def find_customer(db, provider, sender):
    ident = (
        db.query(Identity)
        .filter_by(provider=provider, account=P.account(provider), address=sender)
        .first()
    )
    if ident:
        return db.get(CorpCustomer, ident.customer_id)
    if provider == "zalo":
        return None
    found = (
        db.query(CorpCustomer)
        .filter(func.lower(func.trim(CorpCustomer.contact_email)) == sender)
        .limit(2)
        .all()
    )
    return found[0] if len(found) == 1 else None


def attach(db, item, customer):
    channel = "zalo" if item.provider == "zalo" else "email"
    msg = CorpMessage(
        customer_id=customer.customer_id,
        channel=channel,
        created_by=item.actor or item.provider,
        body=item.body,
        subject=item.subject,
        direction=item.direction,
        created_at=item.occurred,
        campaign_id=item.campaign_id,
        intent=classify(item.body) if item.direction == "in" else None,
    )
    db.add(msg)
    db.flush()
    item.customer_id, item.message_id = customer.customer_id, msg.id
    day = item.occurred.replace(tzinfo=timezone.utc).astimezone(VN).date()
    if not customer.last_contact_date or customer.last_contact_date < day:
        customer.last_contact_date = day
    if item.direction == "in":
        item.status = "received"
        if msg.intent == "optout" and not db.get(CorpOptOut, customer.customer_id):
            db.add(
                CorpOptOut(
                    customer_id=customer.customer_id,
                    reason="Phản hồi qua " + item.provider,
                    created_by=item.provider,
                )
            )
        if item.campaign_id:
            target = (
                db.query(CorpCampaignTarget)
                .filter_by(
                    campaign_id=item.campaign_id, customer_id=customer.customer_id
                )
                .first()
            )
            if target and target.status in ("Chưa liên hệ", "Đã liên hệ"):
                target.status, target.updated_at = "Phản hồi", item.occurred
    elif item.campaign_id:
        target = (
            db.query(CorpCampaignTarget)
            .filter_by(campaign_id=item.campaign_id, customer_id=customer.customer_id)
            .first()
        )
        if target:
            target.sent_at, target.updated_at = item.occurred, item.occurred
            if target.status == "Chưa liên hệ":
                target.status = "Đã liên hệ"


def receive(db, provider, key, sender, subject, body, when):
    sender = sender.strip().casefold()
    if not key or not sender or sender == P.account(provider):
        return
    lookup = dict(provider=provider, account=P.account(provider), key="in:" + str(key))
    if db.query(Delivery.id).filter_by(**lookup).first():
        return
    item = Delivery(
        **lookup,
        sender=sender,
        subject=subject[:250],
        body=body[:16000] or "(Tin nhắn không có nội dung văn bản)",
        direction="in",
        status="unmatched",
        occurred=when.astimezone(timezone.utc).replace(tzinfo=None),
    )
    db.add(item)
    try:
        db.flush()
        customer = find_customer(db, provider, sender)
        if customer:
            tag = re.search(r"\[CB-([0-9a-f-]{36})\]", subject)
            if tag and provider in ("gmail", "outlook"):
                outbound = (
                    db.query(Delivery)
                    .filter_by(
                        provider=provider,
                        account=P.account(provider),
                        direction="out",
                        key="out:" + tag[1],
                        customer_id=customer.customer_id,
                        status="accepted",
                    )
                    .first()
                )
                if outbound and outbound.sender.casefold() == sender:
                    item.campaign_id = outbound.campaign_id
            attach(db, item, customer)
        db.commit()
    except IntegrityError:
        db.rollback()
        if not db.query(Delivery.id).filter_by(**lookup).first():
            raise


def sync_mail(db, provider):
    identity = (
        provider + ":" + P.account(provider) + ":" + P.setting(provider, "FOLDER")
    )
    cursor = db.get(Cursor, identity)
    try:
        ids, next_link = P.mailbox_page(provider, cursor.cursor if cursor else "")
    except P.ProviderError as ex:
        if cursor and cursor.cursor and ex.status in (404, 410):
            cursor.cursor = ""
            db.commit()
        raise
    for mid in ids:
        if (
            db.query(Delivery.id)
            .filter_by(provider=provider, account=P.account(provider), key="in:" + mid)
            .first()
        ):
            continue
        try:
            record = P.read_mail(provider, mid)
        except P.ProviderError as ex:
            if ex.status == 404:
                continue
            raise
        receive(db, provider, mid, *record)
    if not cursor:
        cursor = Cursor(key=identity)
        db.add(cursor)
    health.record(db, provider, P.account(provider), "sync", "ok")
    cursor.cursor = next_link
    db.commit()


@router.get("/unmatched")
def unmatched(admin=Depends(require_admin), db=Depends(get_db)):
    q = db.query(Delivery).filter_by(status="unmatched").order_by(Delivery.id)
    return [
        {
            "id": d.id,
            "provider": d.provider,
            "sender": d.sender,
            "subject": d.subject,
            "preview": d.body[:160],
            "at": d.occurred,
        }
        for d in q.limit(100)
    ]


class Match(BaseModel):
    customer_id: str = Field(min_length=1, max_length=100)


@router.post("/unmatched/{did}")
def match(did: int, body: Match, admin=Depends(require_admin), db=Depends(get_db)):
    c = get_customer_or_403(db, admin, body.customer_id)
    q = db.query(Delivery).filter_by(id=did, status="unmatched")
    if not q.update({Delivery.status: "matching"}, synchronize_session=False):
        raise HTTPException(409, "Tin đã được ghép")
    item = db.get(Delivery, did)
    ident = (
        db.query(Identity)
        .filter_by(provider=item.provider, account=item.account, address=item.sender)
        .first()
    )
    if ident and ident.customer_id != c.customer_id:
        raise HTTPException(409, "Định danh đã thuộc hồ sơ khác")
    if not ident:
        db.add(
            Identity(
                provider=item.provider,
                account=item.account,
                address=item.sender,
                customer_id=c.customer_id,
            )
        )
    attach(db, item, c)
    append_receipt(
        db,
        admin,
        "channel.match",
        {"receipt": did, "customer": c.customer_id, "provider": item.provider},
    )
    db.commit()
    return {"ok": True}


@router.post("/zalo/events")
async def zalo_event(request: Request, db=Depends(get_db)):
    if not P.configured("zalo"):
        raise HTTPException(404)
    buf = bytearray()
    async for part in request.stream():
        if len(buf) + len(part) > 65536:
            raise HTTPException(413)
        buf.extend(part)
    try:
        data = json.loads(buf)
        ts = str(data["timestamp"])
        when = datetime.fromtimestamp(int(ts) / 1000, timezone.utc)
        app = str(data["app_id"])
    except (ValueError, TypeError, KeyError, OSError, OverflowError):
        raise HTTPException(400)
    mac = hashlib.sha256(
        app.encode() + buf + ts.encode() + P.setting("zalo", "OA_SECRET").encode()
    ).hexdigest()
    sig = request.headers.get("X-ZEvent-Signature", "").removeprefix("mac=")
    if app != P.setting("zalo", "APP_ID") or not hmac.compare_digest(
        mac.encode(), sig.encode()
    ):
        raise HTTPException(403)
    if when > datetime.now(timezone.utc) + timedelta(minutes=5):
        raise HTTPException(400)
    if data.get("event_name") == "user_send_text" and str(
        data.get("recipient", {}).get("id")
    ) == P.account("zalo"):
        message = data.get("message", {})
        receive(
            db,
            "zalo",
            message.get("msg_id"),
            str(data.get("sender", {}).get("id", "")),
            "",
            str(message.get("text", "")),
            when,
        )
        health.record(db, "zalo", P.account("zalo"), "receive", "ok")
        db.commit()
    return {"ok": True}


class Dispatch(BaseModel):
    request_id: UUID
    provider: Channel
    subject: str = Field(default="", max_length=200)
    body: str = Field(min_length=1, max_length=2000)
    campaign_id: int | None = None


def result(d):
    return {"id": d.id, "provider": d.provider, "status": d.status, "at": d.occurred}


@router.get("/customers/{cid}/deliveries")
def receipts(cid: str, user=Depends(current_user), db=Depends(get_db)):
    get_customer_or_403(db, user, cid)
    return [
        dict(**result(d), message_id=d.message_id)
        for d in db.query(Delivery)
        .filter_by(customer_id=cid)
        .order_by(Delivery.id.desc())
        .limit(200)
    ]


@router.post("/customers/{cid}/send")
def send(cid: str, body: Dispatch, user=Depends(current_user), db=Depends(get_db)):
    c = get_customer_or_403(db, user, cid)
    p = body.provider
    if not P.configured(p):
        raise HTTPException(503, "Kênh chưa được cấu hình")
    if not body.body.strip() or "\n" in body.subject or "\r" in body.subject:
        raise HTTPException(422, "Kiểm tra nội dung")
    if db.get(CorpOptOut, cid):
        raise HTTPException(409, "Khách đã từ chối nhận tin")
    acc = P.account(p)
    lookup = dict(provider=p, account=acc, key="out:" + str(body.request_id))
    existing = db.query(Delivery).filter_by(**lookup).first()
    if existing:
        if (
            existing.customer_id != cid
            or existing.actor != user.username
            or existing.body != body.body.strip()
            or existing.subject != body.subject
        ):
            raise HTTPException(409, "Mã gửi đã được sử dụng")
        return result(existing)
    if p == "zalo":
        ids = (
            db.query(Identity)
            .filter_by(provider=p, account=acc, customer_id=cid)
            .limit(2)
            .all()
        )
        if len(ids) != 1:
            raise HTTPException(
                422, "Cần một UID Zalo OA đã đối chiếu cho doanh nghiệp"
            )
        addr = ids[0].address
        # Only reply to recent inbound consultation conversations.
        if (
            not db.query(Delivery.id)
            .filter_by(
                provider=p, account=acc, sender=addr, direction="in", customer_id=cid
            )
            .filter(Delivery.occurred >= datetime.utcnow() - timedelta(hours=48))
            .first()
        ):
            raise HTTPException(409, "Chưa có tin đến đủ gần để phản hồi qua Zalo OA")
    else:
        addr = (c.contact_email or "").strip()
        if not re.fullmatch(r"[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+", addr):
            raise HTTPException(422, "Cần một địa chỉ email liên hệ hợp lệ")
    if (
        body.campaign_id
        and not db.query(CorpCampaignTarget.id)
        .filter_by(campaign_id=body.campaign_id, customer_id=cid)
        .first()
    ):
        raise HTTPException(422, "Hồ sơ không thuộc chiến dịch")
    if body.campaign_id:
        campaign = db.get(CorpCampaign, body.campaign_id)
        if not campaign or campaign.status != "Đang chạy":
            raise HTTPException(409, "Chiến dịch đã đóng")
        now = datetime.now(VN)
        cfg = get_settings(db)
        _, why = _suppression_reason(
            customer_dict(c),
            cfg,
            "zalo" if p == "zalo" else "email",
            set(),
            {},
            now.date(),
        )
        if why:
            raise HTTPException(409, why)
        start, end = cfg["quiet_start"], cfg["quiet_end"]
        clock = now.strftime("%H:%M")
        if (start < end and start <= clock < end) or (
            start > end and (clock >= start or clock < end)
        ):
            raise HTTPException(409, "Đang trong khung giờ yên lặng")
    try:
        access = P.token(p)
    except Exception as exc:
        health.record(db, p, acc, "send", health.error_status(exc))
        db.commit()
        raise HTTPException(503, "Cần kiểm tra quyền kết nối kênh trên VPS")
    item = Delivery(
        **lookup,
        sender=addr,
        direction="out",
        status="pending",
        subject=body.subject,
        body=body.body.strip(),
        actor=user.username,
        customer_id=cid,
        campaign_id=body.campaign_id,
        occurred=datetime.utcnow(),
    )
    db.add(item)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Yêu cầu gửi đã được tiếp nhận")
    try:
        P.transmit(
            p,
            addr,
            body.subject
            + (f" [CB-{body.request_id}]" if body.campaign_id and p != "zalo" else ""),
            item.body,
            access,
        )
    except P.ProviderError as ex:
        health.record(db, p, acc, "send", health.error_status(ex))
        item.status = "failed" if 400 <= ex.status < 500 else "unknown"
    except Exception:
        health.record(db, p, acc, "send", "error")
        item.status = "unknown"
    else:
        health.record(db, p, acc, "send", "ok")
        item.status = "accepted"
        attach(db, item, c)
    append_receipt(
        db,
        user,
        "channel.send",
        {"customer": cid, "receipt": item.id, "provider": p, "status": item.status},
    )
    db.commit()
    return result(item)


def purge_customer_channels(db, ids):
    db.query(Identity).filter(Identity.customer_id.in_(ids)).delete(
        synchronize_session=False
    )
    # Retain provider deduplication keys so a later mailbox scan cannot reimport deleted mail.
    db.query(Delivery).filter(Delivery.customer_id.in_(ids)).update(
        {
            Delivery.customer_id: None,
            Delivery.message_id: None,
            Delivery.status: "removed",
            Delivery.subject: "",
            Delivery.sender: "",
            Delivery.body: "",
            Delivery.campaign_id: None,
        },
        synchronize_session=False,
    )

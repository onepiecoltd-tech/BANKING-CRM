"""Private opt-in Telegram deadline digest. Customer data stays in the authenticated CRM."""

from datetime import datetime, timedelta
from hashlib import sha256
import os
import re
import secrets

import requests
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Column, Date, DateTime, Integer, String, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.dialects.sqlite import insert
from . import health

from src.accounts.deps import current_user
from src.accounts.models import AppUser
from src.branch.router import WorkItem
from src.corporate.results import VN, FollowUp
from src.corporate.models import CorpCustomer, CorpCampaign
from src.database import Base, get_db

router = APIRouter(prefix="/api/channels/telegram", tags=["notifications"])


class Subscription(Base):
    __tablename__ = "telegram_subscriptions"
    user_id = Column(Integer, primary_key=True)
    chat = Column(String, unique=True)
    challenge = Column(String, unique=True)
    expires = Column(DateTime)
    last_digest = Column(Date)


class DigestAttempt(Base):
    __tablename__ = "telegram_digest_attempts"
    user_id = Column(Integer, primary_key=True)
    day = Column(Date, primary_key=True)
    status = Column(String, nullable=False)
    retry_at = Column(DateTime)


class TelegramError(Exception):
    def __init__(self, status, retry_after=60):
        super().__init__("Telegram request failed")
        self.status = status
        self.retry_after = retry_after


def bot_name():
    return os.getenv("CRM_TELEGRAM_BOT", "")


def enabled():
    return bool(
        os.getenv("CRM_TELEGRAM_TOKEN")
        and re.fullmatch(r"[A-Za-z0-9_]+", os.getenv("CRM_TELEGRAM_BOT", ""))
    )


def call(method, body):
    res = requests.post(
        "https://api.telegram.org/bot"
        + os.environ["CRM_TELEGRAM_TOKEN"]
        + "/"
        + method,
        json=body,
        timeout=12,
        allow_redirects=False,
    )
    data = res.json()
    if not res.ok or not data.get("ok"):
        code = data.get("error_code", res.status_code)
        raise TelegramError(code, (data.get("parameters") or {}).get("retry_after", 60))
    return data["result"]


@router.get("")
def status(user=Depends(current_user), db=Depends(get_db)):
    sub = db.get(Subscription, user.id)
    latest = (
        (
            db.query(DigestAttempt)
            .filter_by(user_id=user.id)
            .order_by(DigestAttempt.day.desc())
            .first()
        )
        if sub and sub.chat
        else None
    )
    return {
        "configured": enabled(),
        "linked": bool(sub and sub.chat),
        "last_digest": db.query(func.max(DigestAttempt.day))
        .filter_by(user_id=user.id, status="accepted")
        .scalar()
        if latest
        else None,
        "attempt": {"day": latest.day, "status": latest.status} if latest else None,
    }


@router.post("/link")
def link(user=Depends(current_user), db=Depends(get_db)):
    if not enabled():
        raise HTTPException(503, "Quản trị viên cần cấu hình bot trên VPS")
    sub = db.get(Subscription, user.id)
    if sub and sub.chat:
        raise HTTPException(409, "Hãy ngắt liên kết hiện tại trước")
    sub = sub or Subscription(user_id=user.id)
    key = secrets.token_urlsafe(24)
    sub.challenge = sha256(key.encode()).hexdigest()
    sub.expires = datetime.utcnow() + timedelta(minutes=10)
    db.add(sub)
    db.commit()
    return {"url": "https://t.me/" + os.environ["CRM_TELEGRAM_BOT"] + "?start=" + key}


@router.delete("")
def unlink(user=Depends(current_user), db=Depends(get_db)):
    db.query(Subscription).filter_by(user_id=user.id).delete()
    db.commit()
    return {"linked": False}


def process(db, update):
    msg = update.get("message") or {}
    chat = msg.get("chat") or {}
    match = re.fullmatch(r"/start ([A-Za-z0-9_-]{32})", msg.get("text") or "")
    if (
        not match
        or chat.get("type") != "private"
        or chat.get("id") != (msg.get("from") or {}).get("id")
    ):
        return
    hashed = sha256(match[1].encode()).hexdigest()
    try:
        db.query(Subscription).filter(
            Subscription.challenge == hashed,
            Subscription.expires > datetime.utcnow(),
            Subscription.chat.is_(None),
        ).update(
            {
                Subscription.chat: str(chat["id"]),
                Subscription.challenge: None,
                Subscription.expires: None,
            },
            synchronize_session=False,
        )
        db.commit()
    except IntegrityError:
        db.rollback()


def poll(db):
    updates = call(
        "getUpdates", {"limit": 100, "timeout": 0, "allowed_updates": ["message"]}
    )
    for update in updates:
        process(db, update)
    if updates:
        call(
            "getUpdates",
            {"offset": updates[-1]["update_id"] + 1, "limit": 1, "timeout": 0},
        )


def send_digest(db, sub, today, due, late):
    uid, chat = sub.user_id, sub.chat
    if sub.last_digest and sub.last_digest >= today:
        return
    attempt = db.execute(
        insert(DigestAttempt)
        .values(user_id=uid, day=today, status="pending")
        .on_conflict_do_nothing()
    )
    if not attempt.rowcount:
        retry = (
            db.query(DigestAttempt)
            .filter_by(user_id=uid, day=today, status="retry")
            .filter(DigestAttempt.retry_at <= datetime.utcnow())
            .update({DigestAttempt.status: "pending"}, synchronize_session=False)
        )
        if not retry:
            db.rollback()
            return
    db.commit()
    row = db.get(DigestAttempt, (uid, today))
    if not db.query(Subscription).filter_by(user_id=uid, chat=chat).first():
        row.status = "unlinked"
        db.commit()
        return
    try:
        call(
            "sendMessage",
            {
                "chat_id": chat,
                "text": f"Hôm nay có {due} việc đến hạn và {late} việc quá hạn.",
                "reply_markup": {
                    "inline_keyboard": [
                        [{"text": "Mở CRM", "url": "https://crm.craftbyte.asia/"}]
                    ]
                },
            },
        )
    except TelegramError as exc:
        if exc.status == 429:
            row.status = "retry"
            row.retry_at = datetime.utcnow() + timedelta(
                seconds=max(1, int(exc.retry_after))
            )
        else:
            row.status = "failed" if 400 <= exc.status < 500 else "unknown"
        health.record(
            db,
            "telegram",
            bot_name(),
            "digest",
            "reauth" if exc.status == 401 else "error",
        )
    except Exception:
        row.status = "unknown"
        health.record(db, "telegram", bot_name(), "digest", "error")
    else:
        row.status = "accepted"
        db.query(Subscription).filter_by(user_id=uid, chat=chat).update(
            {Subscription.last_digest: today}, synchronize_session=False
        )
        health.record(db, "telegram", bot_name(), "digest", "ok")
    db.commit()


def tick(db):
    try:
        poll(db)
    except Exception as exc:
        db.rollback()
        health.record(db, "telegram", bot_name(), "poll", health.error_status(exc))
    else:
        health.record(db, "telegram", bot_name(), "poll", "ok")
    db.commit()
    now = datetime.now(VN)
    today = now.date()
    recipients = (
        db.query(Subscription, AppUser)
        .join(AppUser, AppUser.id == Subscription.user_id)
        .filter(Subscription.chat.isnot(None), AppUser.is_active.is_(True))
    )
    if now.hour != 8:
        # A provider rate limit at 08:59 can extend beyond the morning window.
        recipients = recipients.join(
            DigestAttempt, DigestAttempt.user_id == Subscription.user_id
        ).filter(
            DigestAttempt.day == today,
            DigestAttempt.status == "retry",
            DigestAttempt.retry_at <= datetime.utcnow(),
        )
    for sub, owner in recipients.all():
        tasks = db.query(WorkItem).filter(
            WorkItem.owner_id == owner.id, WorkItem.status != "done"
        )
        plans = (
            db.query(FollowUp)
            .join(CorpCustomer, CorpCustomer.customer_id == FollowUp.customer_id)
            .join(CorpCampaign, CorpCampaign.id == FollowUp.campaign_id)
            .filter(
                CorpCustomer.rm_name == (owner.rm_name or owner.full_name),
                CorpCampaign.status == "Đang chạy",
            )
        )
        due = (
            tasks.filter(WorkItem.due == today).count()
            + plans.filter(FollowUp.due == today).count()
        )
        late = (
            tasks.filter(WorkItem.due < today).count()
            + plans.filter(FollowUp.due < today).count()
        )
        if not (due or late):
            continue
        send_digest(db, sub, today, due, late)

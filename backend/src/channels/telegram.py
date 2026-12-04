"""Private opt-in Telegram deadline digest. Customer data stays in the authenticated CRM."""

from datetime import datetime, timedelta
from hashlib import sha256
import os
import re
import secrets

import requests
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Column, Date, DateTime, Integer, String, or_
from sqlalchemy.exc import IntegrityError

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
    if res.status_code != 200 or not res.json().get("ok"):
        raise RuntimeError("Telegram unavailable")
    return res.json()["result"]


@router.get("")
def status(user=Depends(current_user), db=Depends(get_db)):
    sub = db.get(Subscription, user.id)
    return {"configured": enabled(), "linked": bool(sub and sub.chat)}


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


def tick(db):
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
    now = datetime.now(VN)
    if now.hour != 8:
        return
    for sub, owner in (
        db.query(Subscription, AppUser)
        .join(AppUser, AppUser.id == Subscription.user_id)
        .filter(Subscription.chat.isnot(None), AppUser.is_active.is_(True))
        .all()
    ):
        today = now.date()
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
        chat = sub.chat
        reserved = (
            db.query(Subscription)
            .filter(
                Subscription.user_id == owner.id,
                Subscription.chat == chat,
                or_(
                    Subscription.last_digest.is_(None), Subscription.last_digest < today
                ),
            )
            .update({Subscription.last_digest: today}, synchronize_session=False)
        )
        db.commit()
        if reserved:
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

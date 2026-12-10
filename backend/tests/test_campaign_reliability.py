"""Exercise send/replay and channel failures without calling external providers."""

from datetime import date, datetime, timedelta
from unittest.mock import Mock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from src.accounts.service import AuthUser
from src.branch.portfolio import RetailOwner
from src.branch.retail_campaigns import Batch, BatchRequest, dispatch_batch
from src.channels import health, inbox, providers, scheduler, telegram
from src.database import Base, Customer


@pytest.fixture
def db(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'integration.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        for cid, uid in [("A", 1), ("B", 2)]:
            session.add(Customer(customer_id=cid, name=cid, segment="mass"))
            session.add(RetailOwner(customer_id=cid, owner_id=uid))
        session.commit()
        yield session
    engine.dispose()


def request(*ids):
    return BatchRequest(
        request_id=uuid4(),
        drafts=[
            dict(
                customer_id=i,
                customer_name=i,
                product_id="P",
                message="Hello",
                phone_number="",
            )
            for i in ids
        ],
    )


rm = AuthUser(1, "one", "One", "staff", "One")
admin = AuthUser(3, "admin", "Manager", "admin", None)


def dispatch(db, body, sender, user=rm):
    return dispatch_batch(db, user, body, "mock", "", sender, {})


def test_assignments_validated_before_first_send_and_on_reassignment(db):
    sender = Mock(return_value={"status": "sent_mock"})
    with pytest.raises(HTTPException) as exc:
        dispatch(db, request("A", "B"), sender)
    assert exc.value.status_code == 404
    sender.assert_not_called()
    assert dispatch(db, request("A", "B"), sender, admin)["simulated"] == 2
    body = request("A", "A")

    def move(**kwargs):
        db.get(RetailOwner, "A").owner_id = 2
        db.commit()
        return {"status": "sent"}

    result = dispatch(db, body, move)
    assert (result["sent"], result["rejected"]) == (1, 1)


def test_mixed_results_same_key_replay_after_refresh(db):
    body = request(*["A"] * 5)
    sender = Mock(
        side_effect=[
            {"status": "sent"},
            {"status": "sent_mock"},
            {"status": "suppressed"},
            {"status": "error"},
            TimeoutError(),
        ]
    )
    result = dispatch(db, body, sender)
    assert [
        result[k]
        for k in ("sent", "simulated", "rejected", "failed", "unknown", "pending")
    ] == [1, 1, 1, 1, 1, 0]
    with Session(db.get_bind()) as other:
        assert dispatch(other, body, sender)["sent"] == 1
        assert other.get(Batch, (2, str(body.request_id))) is None
        body.drafts[0].message = "Changed"
        with pytest.raises(HTTPException) as exc:
            dispatch(other, body, sender)
        assert exc.value.status_code == 409
    assert sender.call_count == 5


def test_concurrent_replay_observes_pending(db):
    body = request("A")

    def observe(**kwargs):
        with Session(db.get_bind()) as other:
            assert dispatch(other, body, None)["pending"] == 1
        return {"status": "sent"}

    assert dispatch(db, body, observe)["sent"] == 1


def subscription(db, uid):
    sub = telegram.Subscription(user_id=uid, chat=str(uid))
    db.add(sub)
    db.commit()
    return sub


def test_telegram_429_retry_and_legacy_or_confirmed_no_replay(db):
    sub = subscription(db, 1)
    day = date.today()
    with patch.object(
        telegram, "call", side_effect=[telegram.TelegramError(429, 90), {}]
    ) as call:
        telegram.send_digest(db, sub, day, 1, 0)
        row = db.get(telegram.DigestAttempt, (1, day))
        assert row.status == "retry" and sub.last_digest is None
        telegram.send_digest(db, sub, day, 1, 0)
        assert call.call_count == 1
        row.retry_at = datetime.utcnow() - timedelta(seconds=1)
        db.commit()
        telegram.send_digest(db, sub, day, 1, 0)
        assert row.status == "accepted" and sub.last_digest == day
        telegram.send_digest(db, sub, day, 1, 0)
        assert call.call_count == 2


def test_telegram_ambiguous_delivery_isolated_per_recipient(db):
    one, two = subscription(db, 1), subscription(db, 2)
    today = date.today()
    with patch.object(telegram, "call", side_effect=[TimeoutError(), {}]) as call:
        for sub in (one, two, one):
            telegram.send_digest(db, sub, today, 2, 0)
    assert call.call_count == 2 and two.last_digest == today and one.last_digest is None
    assert db.get(telegram.DigestAttempt, (1, today)).status == "unknown"


def test_mail_health_preserves_success_on_auth_failure_and_recovers(db):
    account = providers.account("gmail")
    assert health.observations(db, "gmail", account) == {}

    def job():
        scheduler.run_job(scheduler.sync_mail, "gmail")

    with (
        patch.object(scheduler, "SessionLocal", lambda: Session(db.get_bind())),
        patch.object(
            providers,
            "mailbox_page",
            side_effect=[([], "cursor"), providers.ProviderError(401), ([], "next")],
        ),
    ):
        job()
        job()
        row = health.observations(db, "gmail", account)["sync"]
        assert row["status"] == "reauth" and row["success_at"] and row["error_at"]
        job()
        assert health.observations(db, "gmail", account)["sync"]["status"] == "ok"
        assert health.observations(db, "gmail", "another-account") == {}


def test_interrupted_batch_exposes_unconfirmed_and_unstarted_without_replaying(db):
    from src.branch.retail_campaigns import summary

    body = request("A", "A", "A")
    batch = Batch(
        owner_id=rm.id,
        key=str(body.request_id),
        fingerprint="hash",
        total=3,
        outcomes=[{"customer_id": "A", "status": "sent"}],
        started=2,
        touched=datetime.utcnow() - timedelta(minutes=6),
    )
    db.add(batch)
    db.commit()
    receipt = summary(batch)
    assert (
        receipt["interrupted"]
        and receipt["sent"] == receipt["unknown"] == receipt["unsent"] == 1
    )
    assert receipt["pending"] == 0


def test_rate_limited_digest_can_finish_after_9am(db):
    from src.accounts.models import AppUser
    from src.branch.router import WorkItem
    from src.corporate.results import VN

    now = datetime.now(VN).replace(hour=9, minute=5)
    for uid in (11, 12):
        subscription(db, uid)
        db.add(
            AppUser(
                id=uid,
                username=str(uid),
                full_name=str(uid),
                role="staff",
                password_hash="fixture",
            )
        )
        db.add(WorkItem(title="Task", department="khdn", owner_id=uid, due=now.date()))
    db.add(
        telegram.DigestAttempt(
            user_id=11,
            day=now.date(),
            status="retry",
            retry_at=datetime.utcnow() - timedelta(minutes=1),
        )
    )
    db.commit()
    with (
        patch.object(telegram, "datetime", wraps=datetime) as clock,
        patch.object(telegram, "poll"),
        patch.object(telegram, "call") as call,
    ):
        clock.now.return_value = now
        telegram.tick(db)
    assert call.call_count == 1 and call.call_args.args[1]["chat_id"] == "11"
    assert db.get(telegram.Subscription, 11).last_digest == now.date()

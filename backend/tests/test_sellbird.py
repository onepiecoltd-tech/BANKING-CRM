import hashlib
import hmac
import json
import time
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from src.accounts import deps
from src.accounts.service import AuthUser
from src.channels import sellbird
from src.channels.inbox import Delivery
from src.corporate.models import CorpCampaign, CorpCampaignTarget, CorpCustomer, CorpMessage, CorpOptOut
from src.corporate.results import FollowUp
from src.database import Base


@pytest.fixture
def pilot(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    monkeypatch.setenv("CRM_SELLBIRD_WEBHOOK_SECRET_1", "test-only-key")
    admin = AuthUser(1, "manager", "Manager", "admin", "Manager")
    app = FastAPI()
    app.include_router(sellbird.router)
    app.middleware("http")(deps.auth_middleware)
    monkeypatch.setattr(deps, "user_from_token", lambda token: admin if token == "pilot" else None)
    with Session(engine) as db, TestClient(app) as client:
        app.dependency_overrides[sellbird.get_db] = lambda: db
        db.add(CorpCampaign(id=1, name="Pilot", product="LUONG", owner="manager", channel="email"))
        for i, email in enumerate(("reply@example.test", "stop@example.test", "same@example.test",
                                   "same@example.test", "blocked@example.test"), 1):
            db.add(CorpCustomer(customer_id=str(i), name=f"Pilot {i}", segment="SME", ownership="Domestic",
                                province="HN", industry="Services", contact_email=email))
            db.add(CorpCampaignTarget(id=i, customer_id=str(i), campaign_id=1))
        db.add(CorpOptOut(customer_id="5"))
        db.commit()
        yield client, db
    engine.dispose()


def webhook(client, kind, address, event_id, *, key="test-only-key", age=0, **data):
    raw = json.dumps({"id": event_id, "type": kind, "created_at": datetime.now(timezone.utc).isoformat(),
                      "data": {"person": {"email": address}, **data}}).encode()
    timestamp = str(int(time.time()) - age)
    digest = hmac.new(key.encode(), timestamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return client.post("/api/corp/campaigns/1/sellbird/events", content=raw,
                       headers={"Sellbird-Signature": f"t={timestamp},v1={digest}"})


def test_sellbird_campaign_flow(pilot):
    client, db = pilot
    path = "/api/corp/campaigns/1/sellbird/export"
    assert client.post(path).status_code == 401
    response = client.post(path, headers={"Authorization": "Bearer pilot"})
    assert response.status_code == 200, response.text
    assert sorted(line.split(",", 1)[0] for line in response.text.splitlines()[1:]) == [
        "reply@example.test", "stop@example.test",
    ]
    reply = ("reply.received", "reply@example.test", "reply")
    assert webhook(client, *reply, age=600, text="Hẹn gặp").status_code == 401
    assert webhook(client, *reply, key="wrong", text="Hẹn gặp").status_code == 401
    assert webhook(client, *reply, text="Hẹn gặp").json() == {"status": "received"}
    assert webhook(client, *reply, text="Hẹn gặp").json() == {"status": "duplicate"}
    assert db.query(CorpMessage).one().customer_id == "1"
    assert db.get(FollowUp, 1).action == sellbird.CALLBACK
    meeting = ("meeting.booked", "reply@example.test", "meeting")
    assert webhook(client, *meeting, meeting={"starts_at": "2027-01-02T03:00:00Z"}).json() == {"status": "meeting_booked"}
    assert webhook(client, *meeting).json() == {"status": "duplicate"}
    assert db.get(FollowUp, 1).action == "Lịch hẹn Sellbird lúc 10:00"
    assert db.get(FollowUp, 1).due.isoformat() == "2027-01-02"
    assert db.query(Delivery).filter_by(status="meeting_booked").count() == 1
    assert webhook(client, "reply.received", "stop@example.test", "stop",
                   text="Ngừng liên hệ").json() == {"status": "received"}
    assert db.get(CorpCampaignTarget, 2).status == "Từ chối"
    assert db.get(CorpOptOut, "2")
    assert db.get(FollowUp, 2) is None
    assert webhook(client, "reply.received", "same@example.test", "ambiguous",
                   text="Xin chào").json() == {"status": "unmatched"}
    assert db.query(CorpMessage).count() == 2

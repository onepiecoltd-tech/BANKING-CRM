"""Regression tests for evidence attribution, channel delivery and local document review."""

import hashlib
import json
import unittest
from datetime import datetime, timezone
from io import BytesIO
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from src.accounts.models import AppUser
from src.accounts.service import AuthUser
from src.branch import goals
from src.channels import inbox, telegram
from src.corporate import precheck, results
from src.corporate.models import (
    CorpCampaign,
    CorpCampaignTarget,
    CorpCustomer,
    CorpOptOut,
)
from src.database import Base


class CampaignPilot(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(engine.dispose)
        self.addCleanup(self.db.close)
        self.user = AuthUser(1, "rm", "Employee", "staff", "Employee")
        self.admin = AuthUser(2, "mgr", "Manager", "admin", "Manager")
        self.today = datetime.now(results.VN).date()
        self.db.add_all(
            [
                AppUser(
                    id=1,
                    username="rm",
                    full_name="Employee",
                    password_hash="test",
                    role="staff",
                ),
                AppUser(
                    id=2,
                    username="mgr",
                    full_name="Manager",
                    password_hash="test",
                    role="admin",
                ),
                CorpCustomer(
                    customer_id="ACME",
                    name="Pilot",
                    segment="SME",
                    ownership="Domestic",
                    industry="Services",
                    province="HN",
                    rm_name="Employee",
                    contact_email="pilot@example.test",
                ),
                CorpCampaign(id=1, name="Payroll pilot", product="LUONG", owner="mgr"),
                CorpCampaignTarget(id=1, campaign_id=1, customer_id="ACME"),
            ]
        )
        self.db.commit()

    def test_milestones_and_goal_source(self):
        def record(kind):
            return results.record(
                1,
                1,
                results.OutcomeForm(
                    kind=kind, occurred=self.today, reference="Minutes 0412"
                ),
                self.admin,
                self.db,
            )

        record("meeting")
        with self.assertRaises(HTTPException) as dup:
            record("meeting")
        self.assertEqual(dup.exception.status_code, 409)
        with self.assertRaises(HTTPException):
            record("payroll")
        record("signed")
        record("payroll")
        goal = goals.assign(
            goals.Assignment(
                kind="KPI",
                title="Meetings",
                department="khdn",
                owner_id=1,
                start=self.today,
                due=self.today,
                metrics=[
                    dict(
                        name="Meetings held",
                        unit="companies",
                        baseline=0,
                        target=4,
                        source="meeting",
                    )
                ],
            ),
            self.admin,
            self.db,
        )
        metric = goals.list_goals(self.user, self.db)["goals"][0]["metrics"][0]
        self.assertEqual(
            (metric["actual"], metric["evidence"][0]["customer_id"]), (1, "ACME")
        )
        with self.assertRaises(HTTPException):
            goals.check_in(
                goal["id"], goals.CheckIn(version=1, actuals=[20]), self.user, self.db
            )
        form = results.NextAction(action="Call payroll contact", due=self.today)
        plan = results.followup(1, 1, form, self.user, self.db)
        with self.assertRaises(HTTPException):
            results.followup(1, 1, form, self.user, self.db)
        results.close_followup(1, 1, plan["version"], self.user, self.db)
        c = self.db.get(CorpCustomer, "ACME")
        c.rm_name = "Manager"
        self.db.commit()
        redacted = goals.list_goals(self.user, self.db)["goals"][0]["metrics"][0]
        self.assertEqual(redacted["actual"], 1)
        self.assertIsNone(redacted["evidence"][0]["customer_id"])
        self.assertIsNone(redacted["evidence"][0]["reference"])

    def test_balance_sheet_source_and_confirmation(self):
        blob = precheck.template("ACME", self.db, self.user).body
        book = load_workbook(BytesIO(blob))
        ws = book.active
        ws["B3"] = 100
        ws["B4"] = 80
        buf = BytesIO()
        book.save(buf)
        values = precheck.extract(buf.getvalue(), "ACME")
        self.assertEqual(values, [100, 80, None])
        self.assertTrue(precheck.issues(values))
        with self.assertRaises(HTTPException):
            precheck.extract(buf.getvalue(), "OTHER")
        item = precheck.Review(
            customer_id="ACME",
            original=buf.getvalue(),
            checksum="test",
            extracted=values,
        )
        self.db.add(item)
        self.db.commit()
        form = precheck.Confirm(values=[100, 80, 20], reason="Checked source")
        checked = precheck.confirm("ACME", item.id, form, self.db, self.user)
        self.assertEqual(checked["extracted"], values)
        self.assertEqual(checked["issues"], [])
        with self.assertRaises(HTTPException):
            precheck.confirm("ACME", item.id, form, self.db, self.user)
        self.assertEqual(
            precheck.original("ACME", item.id, self.db, self.user).body, buf.getvalue()
        )

    def test_provider_receipt_dedup_and_optout(self):
        form = inbox.Dispatch(
            provider="gmail", request_id=uuid4(), body="Test", subject="Pilot"
        )
        with (
            patch.object(inbox.P, "configured", return_value=True),
            patch.object(inbox.P, "account", return_value="team@example.test"),
            patch.object(inbox.P, "token", return_value="fixture"),
            patch.object(inbox.P, "transmit", return_value="provider-id") as transmit,
        ):
            self.assertEqual(
                inbox.send("ACME", form, self.user, self.db)["status"], "accepted"
            )
            inbox.send("ACME", form, self.user, self.db)
            self.assertEqual(transmit.call_count, 1)
            now = datetime.now(timezone.utc)
            for _ in range(2):
                inbox.receive(
                    self.db,
                    "gmail",
                    "mail-1",
                    "pilot@example.test",
                    "Re: Test",
                    "Thanks",
                    now,
                )
            self.assertEqual(
                self.db.query(inbox.Delivery).filter_by(status="received").count(), 1
            )
            inbox.receive(
                self.db, "gmail", "mail-2", "second@example.test", "Reply", "More", now
            )
            unmatched = inbox.unmatched(self.admin, self.db)
            self.assertEqual(len(unmatched), 1)
            inbox.match(
                unmatched[0]["id"], inbox.Match(customer_id="ACME"), self.admin, self.db
            )
            self.assertEqual(
                self.db.query(inbox.Delivery).filter_by(status="received").count(), 2
            )
            self.db.add(CorpOptOut(customer_id="ACME"))
            self.db.commit()
            with self.assertRaises(HTTPException):
                inbox.send(
                    "ACME",
                    inbox.Dispatch(
                        provider="gmail", request_id=uuid4(), body="Blocked"
                    ),
                    self.user,
                    self.db,
                )
            self.assertEqual(transmit.call_count, 1)

    def test_telegram_pairing(self):
        import os

        with patch.dict(
            os.environ,
            {"CRM_TELEGRAM_TOKEN": "fixture", "CRM_TELEGRAM_BOT": "test_bot"},
        ):
            pairing = telegram.link(self.user, self.db)["url"].split("?start=")[1]
            event = {
                "message": {
                    "chat": {"id": 7, "type": "group"},
                    "from": {"id": 7},
                    "text": "/start " + pairing,
                }
            }
            telegram.process(self.db, event)
            self.assertFalse(telegram.status(self.user, self.db)["linked"])
            event["message"]["chat"]["type"] = "private"
            telegram.process(self.db, event)
            self.assertTrue(telegram.status(self.user, self.db)["linked"])
            telegram.unlink(self.user, self.db)
            self.assertFalse(telegram.status(self.user, self.db)["linked"])

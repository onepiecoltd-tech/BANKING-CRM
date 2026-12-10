"""Run with python -m unittest tests.test_branch from backend/."""

import os
import tempfile
import unittest
from unittest.mock import patch

import httpx

_tmp = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = "sqlite:///" + _tmp.name + "/branch.db"
os.environ["CRM_SEED_DEMO"] = "0"

from src.api import app
from src.branch.ai import complete
from src.config import settings
from src.database import init_db


class BranchTest(unittest.IsolatedAsyncioTestCase):
    async def test_workflow(self):
        init_db()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as c:
            self.assertEqual((await c.get("/api/branch")).status_code, 401)
            admin = (
                await c.post(
                    "/api/auth/setup",
                    json={
                        "username": "manager",
                        "full_name": "Manager",
                        "password": "sample-12345",
                    },
                )
            ).json()
            admin_headers = {"Authorization": "Bearer " + admin["token"]}
            staff = {
                "username": "staff",
                "full_name": "Staff",
                "password": "sample-12345",
                "role": "staff",
            }
            uid = (
                await c.post("/api/admin/users", headers=admin_headers, json=staff)
            ).json()["id"]
            token = (await c.post("/api/auth/login", json=staff)).json()["token"]
            staff_headers = {"Authorization": "Bearer " + token}
            await self.check_portfolio(
                c, admin_headers, staff_headers, admin["user"]["id"], uid
            )
            form = {
                "title": "Họp giao ban",
                "department": "khdn",
                "due": "2026-12-01",
                "owner_id": uid,
            }
            new = await c.post("/api/branch/tasks", headers=admin_headers, json=form)
            self.assertEqual(new.status_code, 201)
            path = "/api/branch/tasks/" + str(new.json()["id"])
            desk = (await c.get("/api/branch", headers=staff_headers)).json()
            self.assertEqual(len(desk["departments"]), 8)
            self.assertEqual(len(desk["owners"]), 1)
            self.assertEqual(desk["tasks"][0]["title"], form["title"])
            change = {"status": "done", "version": 1}
            self.assertEqual(
                (
                    await c.patch(path + "/status", headers=staff_headers, json=change)
                ).status_code,
                200,
            )
            self.assertEqual(
                (
                    await c.patch(path + "/status", headers=admin_headers, json=change)
                ).status_code,
                409,
            )
            edit = dict(
                form, version=2, owner_id=admin["user"]["id"], title="Tổng hợp tháng"
            )
            self.assertEqual(
                (await c.patch(path, headers=staff_headers, json=edit)).status_code, 403
            )
            self.assertEqual(
                (await c.patch(path, headers=admin_headers, json=edit)).status_code, 200
            )
            self.assertEqual(
                (
                    await c.patch(
                        path + "/status",
                        headers=staff_headers,
                        json=dict(change, version=3),
                    )
                ).status_code,
                404,
            )
            self.assertEqual(
                (await c.get("/api/branch", headers=staff_headers)).json()["tasks"], []
            )
            self.assertEqual(
                (
                    await c.post(
                        "/api/branch/tasks",
                        headers=admin_headers,
                        json=dict(form, title="  "),
                    )
                ).status_code,
                422,
            )
            self.assertEqual((await c.get("/api/branch/ai")).status_code, 401)
            with patch.object(settings, "openai_api_key", ""):
                self.assertEqual(
                    (
                        await c.post(
                            "/api/branch/ai/ask",
                            headers=staff_headers,
                            json={"provider": "openai", "prompt": "Test"},
                        )
                    ).status_code,
                    503,
                )
            msg = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
            with patch.object(settings, "branch_public_mcp", False):
                self.assertEqual((await c.post("/api/mcp", json=msg)).status_code, 404)
            with patch.object(settings, "branch_public_mcp", True):
                self.assertEqual(
                    (
                        await c.post(
                            "/api/mcp",
                            json=msg,
                            headers={"Origin": "https://unrelated.example"},
                        )
                    ).status_code,
                    403,
                )
                names = [
                    tool["name"]
                    for tool in (await c.post("/api/mcp", json=msg)).json()["result"][
                        "tools"
                    ]
                ]
                self.assertEqual(names, ["list_departments", "find_workspace"])
                call = dict(
                    msg,
                    method="tools/call",
                    params={
                        "name": "find_workspace",
                        "arguments": {"department": "credit"},
                    },
                )
                self.assertIn(
                    "/corp/pipeline",
                    (await c.post("/api/mcp", json=call)).json()["result"]["content"][
                        0
                    ]["text"],
                )
                self.assertEqual(
                    (
                        await c.post(
                            "/api/mcp", json=dict(call, params={"name": "customers"})
                        )
                    ).json()["error"]["code"],
                    -32602,
                )

            await self.check_goal_assignments(
                c, admin_headers, staff_headers, admin["user"]["id"], uid
            )

    async def check_goal_assignments(self, client, admin, employee, manager_id, owner_id):
        url = "/api/branch/goals"
        metric = dict(name="Hồ sơ tồn", unit="hồ sơ", baseline=12, target=4)
        assignment = dict(kind="KPI", title="Giảm hồ sơ tồn", department="khdn",
                          start="2026-11-01", due="2026-11-30", metrics=[metric],
                          owner_id=owner_id)
        denied = await client.post(url, headers=employee, json=assignment)
        self.assertEqual(denied.status_code, 403)
        invalid = await client.post(url, headers=admin, json=dict(assignment, due="2026-10-01"))
        self.assertEqual(invalid.status_code, 422)
        created = await client.post(url, headers=admin, json=assignment)
        self.assertEqual(created.status_code, 201)
        goal = created.json()
        self.assertEqual(goal["metrics"][0]["actual"], 12)
        resource = f"{url}/{goal['id']}"
        check_in = dict(version=goal["version"], actuals=[8])
        updated = await client.patch(resource, headers=employee, json=check_in)
        self.assertEqual(updated.json()["metrics"][0]["actual"], 8)
        conflict = await client.patch(resource, headers=admin, json=check_in)
        self.assertEqual(conflict.status_code, 409)

        second = dict(name="Cuộc hẹn", unit="cuộc", baseline=0, target=20)
        objective = dict(assignment, kind="OKR", owner_id=manager_id, metrics=[metric, second])
        private = await client.post(url, headers=admin, json=objective)
        self.assertEqual(private.status_code, 201)
        private_url = f"{url}/{private.json()['id']}"
        denied = await client.patch(private_url, headers=employee, json=dict(version=1, actuals=[4, 20]))
        self.assertEqual(denied.status_code, 404)
        mine = (await client.get(url, headers=employee)).json()["goals"]
        self.assertEqual([g["id"] for g in mine], [goal["id"]])
        ledger = (await client.get("/api/branch/ledger", headers=admin)).json()
        self.assertTrue(ledger["valid"])
        self.assertIn("goal.check_in", [r["action"] for r in ledger["recent"]])

    async def check_portfolio(self, c, ah, sh, manager, staff):
        import asyncio
        from sqlalchemy import text
        from sqlalchemy.exc import IntegrityError
        from src.database import SessionLocal

        person = {
            "name": "Khách kiểm thử",
            "city": "Hà Nội",
            "occupation": "Kỹ sư",
            "segment": "mass",
        }
        cid = (
            await c.post("/api/branch/retail/customers", headers=ah, json=person)
        ).json()["id"]
        path = "/api/customers/" + cid
        self.assertEqual((await c.get(path, headers=sh)).status_code, 404)
        from src.database import Customer, Product
        from uuid import uuid4
        with SessionLocal() as db:
            db.add(Product(product_id="TEST", name="Test", product_type="test"))
            db.get(Customer, cid).kyc_status = "verified"
            db.commit()
        preview = {"product_id": "TEST", "min_conversion_probability": 0}
        with patch("src.tools.message_tool.draft_outreach_message", return_value={"primary_message": "test"}):
            for headers, ids in [(ah, [cid]), (sh, [])]:
                response = await c.post("/api/campaigns/preview", headers=headers, json=preview)
                self.assertEqual([lead["customer_id"] for lead in response.json()["leads"]], ids)
            compose = await c.post("/api/campaigns/compose", headers=sh, json={"customer_id": cid, "product_id": "TEST"})
            self.assertEqual(compose.status_code, 404)
        body = {"request_id": str(uuid4()), "sender_backend": "mock", "drafts": [{
            "customer_id": cid, "customer_name": person["name"], "product_id": "TEST",
            "phone_number": "", "message": "Kiểm thử",
        }]}
        self.assertEqual((await c.post("/api/outreach/send-batch", headers=sh, json=body)).status_code, 404)
        result = (await c.post("/api/outreach/send-batch", headers=ah, json=body)).json()
        self.assertEqual((result["sent"], result["simulated"]), (0, 1))
        receipt_url = "/api/outreach/batches/" + body["request_id"]
        self.assertEqual((await c.get(receipt_url, headers=sh)).status_code, 404)
        self.assertEqual((await c.get(receipt_url, headers=ah)).json()["simulated"], 1)
        self.assertEqual((await c.get("/api/channels/health", headers=sh)).status_code, 403)
        self.assertEqual((await c.get("/api/channels/health", headers=ah)).status_code, 200)
        from io import BytesIO
        def bridge(url, **kwargs):
            if url.endswith("/status"):
                return BytesIO(b'{"ready":false,"state":"QR_READY"}')
            return BytesIO(b'{"ready":false,"state":"QR_READY","qr":"fixture-secret","qr_image":"data:image/png;base64,AA=="}')
        with patch("urllib.request.urlopen", side_effect=bridge) as upstream:
            for headers, path_suffix in [(sh, "/status"), (ah, "/qr")]:
                response = await c.get("/api/outreach/whatsapp-status", headers=headers)
                self.assertTrue(upstream.call_args.args[0].endswith(path_suffix))
                self.assertNotIn("fixture-secret", response.text)
                self.assertEqual(bool(response.json()["qr_image"]), headers == ah)
                self.assertEqual(response.headers["cache-control"], "no-store")
        with SessionLocal() as db:
            db.get(Customer, cid).kyc_status = "pending"
            db.commit()
        old = (await c.get(path, headers=ah)).json()
        self.assertEqual(old["owner_id"], manager)
        resource = "/api/branch/retail/customers/" + cid

        async def edit(city):
            return await c.patch(
                resource,
                headers=ah,
                json=dict(person, city=city, revision=old["revision"]),
            )

        responses = await asyncio.gather(edit("Đà Nẵng"), edit("Hải Phòng"))
        self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
        current = (await c.get(path, headers=ah)).json()
        self.assertIn(current["city"], ["Đà Nẵng", "Hải Phòng"])
        self.assertEqual(
            current["clv_score"],
            (await c.get(path + "/score", headers=ah)).json()["score"],
        )
        assignment = {
            "customer_ids": [cid],
            "owner_id": staff,
            "expected_owners": {cid: manager},
        }
        self.assertEqual(
            (
                await c.post("/api/branch/retail/assign", headers=sh, json=assignment)
            ).status_code,
            403,
        )
        self.assertEqual(
            (
                await c.post("/api/branch/retail/assign", headers=ah, json=assignment)
            ).json()["moved"],
            1,
        )
        self.assertEqual(
            (
                await c.post("/api/branch/retail/assign", headers=ah, json=assignment)
            ).status_code,
            409,
        )
        self.assertEqual(
            (await c.get("/api/branch/retail/summary", headers=sh)).json(),
            {"total": 1, "assigned": 1, "unassigned": 0, "pending_kyc": 1},
        )
        company = {"name": "Doanh nghiệp kiểm thử", "lifecycle": "existing"}
        corp_id = (
            await c.post("/api/corp/customers", headers=ah, json=company)
        ).json()["customer_id"]
        corporate = "/api/corp/customers/" + corp_id
        snapshot = (await c.get(corporate, headers=ah)).json()["customer"]
        headers = dict(ah, **{"If-Match": snapshot["revision"]})
        self.assertEqual(
            (
                await c.put(
                    corporate, headers=headers, json=dict(company, name="Tên mới")
                )
            ).status_code,
            200,
        )
        self.assertEqual(
            (await c.put(corporate, headers=headers, json=company)).status_code, 409
        )
        assign_url = "/api/corp/admin/assign"
        body = {"customer_ids": [corp_id], "to_rm": "Staff"}
        preview = (
            await c.post(assign_url, headers=ah, json=dict(body, dry_run=True))
        ).json()
        self.assertEqual(
            (
                await c.post(
                    assign_url,
                    headers=ah,
                    json=dict(body, preview_revision=preview["revision"]),
                )
            ).json()["moved"],
            1,
        )
        self.assertEqual(
            (
                await c.post(
                    assign_url,
                    headers=ah,
                    json=dict(body, preview_revision=preview["revision"]),
                )
            ).status_code,
            409,
        )
        self.assertEqual(
            (
                await c.post(
                    assign_url, headers=ah, json=dict(body, customer_ids=[cid])
                )
            ).status_code,
            422,
        )
        wrong = dict(
            assignment, customer_ids=[corp_id], expected_owners={corp_id: None}
        )
        self.assertEqual(
            (
                await c.post("/api/branch/retail/assign", headers=ah, json=wrong)
            ).status_code,
            422,
        )
        task = {
            "title": "Đối chiếu",
            "department": "finance",
            "owner_id": manager,
            "due": "2026-12-15",
        }
        created = await c.post(
            "/api/branch/tasks",
            headers=ah,
            json=dict(task, customer={"kind": "corporate", "id": corp_id}),
        )
        self.assertEqual(created.status_code, 201)

        def linked(desk):
            return next(w for w in desk["tasks"] if w["id"] == created.json()["id"])[
                "customer"
            ]

        self.assertEqual(
            linked((await c.get("/api/branch", headers=ah)).json())["name"], "Tên mới"
        )
        self.assertEqual((await c.delete(corporate, headers=ah)).status_code, 200)
        self.assertIsNone(linked((await c.get("/api/branch", headers=ah)).json()))
        journal = "/api/branch/ledger"
        self.assertEqual((await c.get(journal, headers=sh)).status_code, 403)
        head = (await c.get(journal, headers=ah)).json()
        self.assertTrue(head["valid"])
        receipt = next(r for r in head["recent"] if r["action"] == "retail.edit")
        self.assertEqual(
            receipt["changes"]["fields"]["city"],
            {"before": "Hà Nội", "after": current["city"]},
        )
        for checksum, expected in [(head["digest"], True), ("0" * 64, False)]:
            response = await c.get(
                journal,
                headers=ah,
                params={"height": head["height"], "checkpoint": checksum},
            )
            self.assertIs(response.json()["matched"], expected)
        with SessionLocal() as db:
            for stmt in [
                "UPDATE branch_integrity_receipts SET action='changed' WHERE height=1",
                "DELETE FROM branch_integrity_receipts WHERE height=1",
                "INSERT OR REPLACE INTO branch_integrity_receipts SELECT * FROM branch_integrity_receipts WHERE height=1",
            ]:
                with self.assertRaises(IntegrityError):
                    db.execute(text(stmt))
                db.rollback()
        # An invalid link must roll back the task insert and its audit entry together.
        bad = await c.post(
            "/api/branch/tasks",
            headers=ah,
            json=dict(task, customer={"kind": "retail", "id": "missing"}),
        )
        self.assertEqual(bad.status_code, 404)
        self.assertEqual(
            (await c.get(journal, headers=ah)).json()["digest"], head["digest"]
        )

    def test_provider_contracts(self):
        replies = {
            "openai": {
                "output": [{"content": [{"type": "output_text", "text": "ok"}]}]
            },
            "anthropic": {"content": [{"type": "text", "text": "ok"}]},
            "gemini": {"candidates": [{"content": {"parts": [{"text": "ok"}]}}]},
        }
        for provider, reply in replies.items():
            with (
                self.subTest(provider=provider),
                patch.object(settings, provider + "_api_key", "test-key"),
                patch("src.branch.ai.requests.post") as request,
            ):
                request.return_value.status_code = 200
                request.return_value.json.return_value = reply
                self.assertEqual(complete(provider, "hello"), "ok")
                self.assertTrue(
                    any(
                        "test-key" in v
                        for v in request.call_args.kwargs["headers"].values()
                    )
                )
                self.assertNotIn("test-key", request.call_args.args[0])
                self.assertIn("hello", str(request.call_args.kwargs["json"]))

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
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
            self.assertEqual((await c.get("/api/branch")).status_code, 401)
            admin = (await c.post("/api/auth/setup", json={"username":"manager","full_name":"Manager","password":"sample-12345"})).json()
            admin_headers = {"Authorization":"Bearer " + admin["token"]}
            staff = {"username":"staff","full_name":"Staff","password":"sample-12345","role":"staff"}
            uid = (await c.post("/api/admin/users", headers=admin_headers, json=staff)).json()["id"]
            token = (await c.post("/api/auth/login", json=staff)).json()["token"]
            staff_headers = {"Authorization":"Bearer " + token}
            form = {"title":"Họp giao ban","department":"khdn","due":"2026-12-01","owner_id":uid}
            new = await c.post("/api/branch/tasks", headers=admin_headers, json=form)
            self.assertEqual(new.status_code, 201)
            path = "/api/branch/tasks/" + str(new.json()["id"])
            desk = (await c.get("/api/branch", headers=staff_headers)).json()
            self.assertEqual(len(desk["departments"]), 8)
            self.assertEqual(len(desk["owners"]), 1)
            self.assertEqual(desk["tasks"][0]["title"], form["title"])
            change = {"status":"done","version":1}
            self.assertEqual((await c.patch(path+"/status",headers=staff_headers,json=change)).status_code, 200)
            self.assertEqual((await c.patch(path+"/status",headers=admin_headers,json=change)).status_code, 409)
            edit = dict(form, version=2, owner_id=admin["user"]["id"], title="Tổng hợp tháng")
            self.assertEqual((await c.patch(path,headers=staff_headers,json=edit)).status_code, 403)
            self.assertEqual((await c.patch(path,headers=admin_headers,json=edit)).status_code, 200)
            self.assertEqual((await c.patch(path+"/status",headers=staff_headers,json=dict(change,version=3))).status_code, 404)
            self.assertEqual((await c.get("/api/branch",headers=staff_headers)).json()["tasks"], [])
            self.assertEqual((await c.post("/api/branch/tasks",headers=admin_headers,json=dict(form,title="  "))).status_code, 422)
            self.assertEqual((await c.get("/api/branch/ai")).status_code, 401)
            with patch.object(settings, "openai_api_key", ""):
                self.assertEqual((await c.post("/api/branch/ai/ask",headers=staff_headers,json={"provider":"openai","prompt":"Test"})).status_code, 503)
            msg = {"jsonrpc":"2.0","id":1,"method":"tools/list"}
            with patch.object(settings,"branch_public_mcp",False):
                self.assertEqual((await c.post("/api/mcp",json=msg)).status_code, 404)
            with patch.object(settings,"branch_public_mcp",True):
                self.assertEqual((await c.post("/api/mcp",json=msg,headers={"Origin":"https://unrelated.example"})).status_code, 403)
                names = [tool["name"] for tool in (await c.post("/api/mcp",json=msg)).json()["result"]["tools"]]
                self.assertEqual(names, ["list_departments","find_workspace"])
                call = dict(msg,method="tools/call",params={"name":"find_workspace","arguments":{"department":"credit"}})
                self.assertIn("/corp/pipeline",(await c.post("/api/mcp",json=call)).json()["result"]["content"][0]["text"])
                self.assertEqual((await c.post("/api/mcp",json=dict(call,params={"name":"customers"}))).json()["error"]["code"],-32602)

    def test_provider_contracts(self):
        replies = {"openai":{"output":[{"content":[{"type":"output_text","text":"ok"}]}]},
                   "anthropic":{"content":[{"type":"text","text":"ok"}]},
                   "gemini":{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}}
        for provider, reply in replies.items():
            with self.subTest(provider=provider), patch.object(settings, provider+"_api_key","test-key"), patch("src.branch.ai.requests.post") as request:
                request.return_value.status_code = 200
                request.return_value.json.return_value = reply
                self.assertEqual(complete(provider,"hello"),"ok")
                self.assertTrue(any("test-key" in v for v in request.call_args.kwargs["headers"].values()))
                self.assertNotIn("test-key", request.call_args.args[0])
                self.assertIn("hello",str(request.call_args.kwargs["json"]))

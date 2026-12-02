"""Stateless Streamable HTTP MCP endpoint. Public tools use only the static directory."""
import json
import os
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from src.config import settings
from .catalog import directory

router = APIRouter()
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")
TOOLS = [
    {"name": "list_departments", "description": "Danh mục phòng nghiệp vụ của văn phòng Craftbyte.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "find_workspace", "description": "Tìm màn hình nghiệp vụ theo mã phòng.",
     "inputSchema": {"type": "object", "properties": {"department": {"type": "string"}},
                     "required": ["department"], "additionalProperties": False}},
]


@router.post("/api/mcp")
async def mcp(request: Request):
    if not settings.branch_public_mcp:
        raise HTTPException(404)
    origin = request.headers.get("origin")
    allowed = os.environ.get("CRM_CORS_ORIGINS", "").split(",")
    if origin and origin not in [s.strip() for s in allowed] and (
        urlsplit(origin).scheme not in ("http", "https") or urlsplit(origin).netloc != request.headers.get("host")
    ):
        raise HTTPException(403, "Origin không được phép")
    if request.headers.get("mcp-protocol-version", VERSIONS[0]) not in VERSIONS:
        raise HTTPException(400, "Phiên bản MCP chưa được hỗ trợ")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 32768:
            raise HTTPException(413)
        body.extend(chunk)
    request_id = None

    def error(code, message):
        return JSONResponse({"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}})

    try:
        msg = json.loads(body)
    except (ValueError, UnicodeError):
        return error(-32700, "Parse error")
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return error(-32600, "Invalid request")
    method = msg["method"]
    params = msg.get("params", {})
    if "id" not in msg:
        return Response(status_code=202)
    request_id = msg["id"]
    if not isinstance(params, dict):
        return error(-32602, "Invalid params")
    if method == "initialize":
        requested = params.get("protocolVersion")
        result = {"protocolVersion": requested if requested in VERSIONS else VERSIONS[0],
                  "capabilities": {"tools": {}}, "serverInfo": {"name": "craftbyte-branch", "version": "1.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        name, args = params.get("name"), params.get("arguments", {})
        if name == "list_departments" and args == {}:
            data = directory()
        elif name == "find_workspace" and isinstance(args, dict) and set(args) == {"department"}:
            data = next((d for d in directory() if d["code"] == args["department"]), None)
            if not data:
                return error(-32602, "Mã phòng không hợp lệ")
        else:
            return error(-32602, "Unknown tool or invalid arguments")
        result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
    else:
        return error(-32601, "Method not found")
    return {"jsonrpc": "2.0", "id": request_id, "result": result}

"""Explicit, user-initiated text requests to fixed vendor APIs. Keys stay on the server."""
from typing import Literal

import requests
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from src.accounts.deps import current_user
from src.config import settings
from src.corporate.access import get_settings
from .router import database

router = APIRouter(prefix="/api/branch/ai", tags=["branch-ai"])
Provider = Literal["openai", "anthropic", "gemini"]


class Question(BaseModel):
    provider: Provider
    prompt: str = Field(min_length=1, max_length=6000)


def providers():
    return {
        "openai": (settings.openai_api_key, settings.openai_model),
        "anthropic": (settings.anthropic_api_key, settings.anthropic_model),
        "gemini": (settings.gemini_api_key, settings.branch_gemini_model),
    }


@router.get("")
def configuration(user=Depends(current_user), db=Depends(database)):
    return {"enabled": bool(get_settings(db)["llm_enabled"]), "public_mcp": settings.branch_public_mcp,
            "providers": {p: {"configured": bool(key), "model": model} for p, (key, model) in providers().items()}}


def complete(provider: Provider, prompt: str):
    key, model = providers()[provider]
    if not key:
        raise HTTPException(503, "Chưa cấu hình khóa API trên máy chủ")
    if provider == "openai":
        url = "https://api.openai.com/v1/responses"
        headers = {"Authorization": f"Bearer {key}"}
        payload = {"model": model, "input": prompt, "max_output_tokens": 1024, "store": False}
    elif provider == "anthropic":
        url = "https://api.anthropic.com/v1/messages"
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        payload = {"model": model, "max_tokens": 1024, "messages": [{"role": "user", "content": prompt}]}
    else:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        headers = {"x-goog-api-key": key}
        payload = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"maxOutputTokens": 1024}}
    try:
        response = requests.post(url, headers=headers, json=payload, timeout=(6, 50), allow_redirects=False)
        if response.status_code != 200:
            code = response.status_code
            raise HTTPException(429 if code == 429 else 502, f"Nhà cung cấp trả về HTTP {code}. Kiểm tra khóa, model và hạn mức.")
        data = response.json()
        if provider == "gemini":
            parts = data["candidates"][0]["content"]["parts"]
            texts = [part["text"] for part in parts if "text" in part and not part.get("thought")]
        elif provider == "anthropic":
            texts = [part["text"] for part in data["content"] if part.get("type") == "text"]
        else:
            texts = [part["text"] for item in data["output"] for part in item.get("content", []) if part.get("type") == "output_text"]
        answer = "\n".join(texts).strip()
        if not answer:
            raise ValueError("empty response")
        return answer
    except requests.Timeout:
        raise HTTPException(504, "Nhà cung cấp phản hồi quá thời gian")
    except (requests.RequestException, KeyError, IndexError, TypeError, ValueError):
        raise HTTPException(502, "Không nhận được phản hồi văn bản hợp lệ từ nhà cung cấp")


@router.post("/ask")
def ask(body: Question, user=Depends(current_user), db=Depends(database)):
    if not get_settings(db)["llm_enabled"]:
        raise HTTPException(403, "Quản trị viên đã tắt AI")
    if not body.prompt.strip():
        raise HTTPException(422, "Nhập nội dung cần gửi")
    return {"answer": complete(body.provider, body.prompt.strip())}

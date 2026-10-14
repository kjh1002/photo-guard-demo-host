"""사진지킴이 게이트웨이 연동: 세션 생성(서버→서버)과 콜백 검증 (연동가이드 §2·§4, receiver_example.py 재사용)."""

import hashlib
import hmac
import json
import logging
import secrets
import time

import httpx
from fastapi import Request
from starlette.datastructures import UploadFile

from app.auth import AppError
from app.config import get_settings

log = logging.getLogger("demo")
TIMESTAMP_WINDOW = 300


def new_nonce() -> str:
    return secrets.token_urlsafe(24)  # 멱등키 허용 문자(A-Za-z0-9_-)와 state ≤128자 모두 충족


def create_session(class_name: str, modes: list[str], state: str, children: list[dict]) -> dict:
    """POST /api/v1/sessions → {session_id, url}. 응답의 session_token·url은 로그에 남기지 않는다."""
    s = get_settings()
    body = {"class_name": class_name, "modes": modes, "state": state, "children": children}
    headers = {"Authorization": f"Bearer {s.photoguard_api_key}", "Idempotency-Key": state}
    try:
        r = httpx.post(f"{s.photoguard_api_base}/api/v1/sessions", json=body, headers=headers, timeout=10.0)
        data = r.json() if r.status_code in (200, 201) else {}
        if not isinstance(data.get("session_id"), str) or not isinstance(data.get("url"), str):
            log.warning("gateway session create failed status=%d", r.status_code)
            raise AppError(502, "UPSTREAM", "사진지킴이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.")
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("gateway unreachable error=%s", type(exc).__name__)
        raise AppError(502, "UPSTREAM", "사진지킴이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.") from None
    return {"session_id": data["session_id"], "url": data["url"]}


def session_status(session_id: str) -> str:
    """GET /api/v1/sessions/{id} → state (연동가이드 §5). 팝업이 결과 없이 닫혔을 때 슬롯을 맞추는 데 쓴다."""
    s = get_settings()
    try:
        r = httpx.get(f"{s.photoguard_api_base}/api/v1/sessions/{session_id}",
                      headers={"Authorization": f"Bearer {s.photoguard_api_key}"}, timeout=10.0)
        if r.status_code == 404:  # 게이트웨이가 보관 기간이 지나 지운 세션 → 만료로 본다
            return "expired"
        data = r.json() if r.status_code == 200 else {}
        if not isinstance(data.get("state"), str):
            log.warning("gateway session status failed status=%d", r.status_code)
            raise AppError(502, "UPSTREAM", "사진지킴이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.")
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("gateway unreachable error=%s", type(exc).__name__)
        raise AppError(502, "UPSTREAM", "사진지킴이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.") from None
    return data["state"]


async def _part_bytes(value) -> bytes:
    """multipart 파트의 원본 바이트. filename 없는 파트는 str로 디코딩되므로 UTF-8로 되돌린다 (송신 불변식)."""
    if isinstance(value, UploadFile):
        return await value.read()
    if isinstance(value, str):
        return value.encode("utf-8")
    raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")


async def verify_callback(request: Request) -> tuple[dict, bytes, str]:
    """연동가이드 §4 검사 (1)~(5). 통과하면 (payload, photo_bytes, content_digest)."""
    bad = AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")
    form = await request.form()
    if "payload" not in form or "photo" not in form:
        raise bad
    payload_bytes, photo = await _part_bytes(form["payload"]), await _part_bytes(form["photo"])
    timestamp = request.headers.get("PhotoGuard-Timestamp", "")
    if not timestamp.isdigit() or abs(time.time() - int(timestamp)) > TIMESTAMP_WINDOW:  # (1) 시간 창
        raise bad
    secret = get_settings().photoguard_webhook_secret.encode()
    expected = "v1=" + hmac.new(secret, f"{timestamp}.".encode() + payload_bytes, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get("PhotoGuard-Signature", "")):  # (2) 서명
        log.warning("callback bad signature delivery=%s", request.headers.get("PhotoGuard-Delivery-Id", "-")[:64])
        raise bad
    try:
        data = json.loads(payload_bytes)
        partner_ok = data["partner_id"] == get_settings().photoguard_partner_id  # (3) 내 partner_id
        ids_ok = request.headers.get("PhotoGuard-Delivery-Id") == data["delivery_id"] == data["session_id"]  # (4)
        photo_ok = (hashlib.sha256(photo).hexdigest() == data["image"]["sha256"]
                    and len(photo) == data["image"]["bytes"])  # (5) 사진 해시·길이
        shape_ok = (isinstance(data["state"], str) and isinstance(data["exposed_child_ids"], list)
                    and isinstance(data["mode"], str))
    except (ValueError, KeyError, TypeError):
        raise bad from None
    if not (partner_ok and ids_ok and photo_ok and shape_ok):
        raise bad
    return data, photo, hashlib.sha256(payload_bytes + photo).hexdigest()

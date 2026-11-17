"""사진지킴이 게이트웨이 연동 — 제휴사 SDK(photoguard_partner.py, be 레포 sdk/python 복사본)를 앱 오류로 감싼다."""

import hashlib
import logging

from fastapi import Request
from starlette.datastructures import UploadFile

from app import photoguard_partner as sdk
from app.auth import AppError
from app.config import get_settings

log = logging.getLogger("demo")
UPSTREAM = AppError(502, "UPSTREAM", "사진지킴이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.")
BAD = AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")


def _pg() -> sdk.PhotoGuard:
    s = get_settings()
    return sdk.PhotoGuard(base_url=s.photoguard_api_base, partner_id=s.photoguard_partner_id,
                          api_key=s.photoguard_api_key, webhook_secret=s.photoguard_webhook_secret)


def new_nonce() -> str:
    return sdk.new_state()


def create_session(class_name: str, modes: list[str], state: str, children: list[dict]) -> dict:
    """POST /api/v1/sessions → {session_id, url}. 응답의 url(토큰 포함)은 로그에 남기지 않는다."""
    try:
        return _pg().create_session(class_name, modes, state, children)
    except sdk.GatewayError as exc:
        log.warning("gateway session create failed status=%d", exc.status)
        raise UPSTREAM from None


def session_status(session_id: str) -> str:
    """GET /api/v1/sessions/{id} → state (연동가이드 §5). 보관 기간이 지난 세션(404)은 expired."""
    try:
        return _pg().session_state(session_id)
    except sdk.GatewayError as exc:
        log.warning("gateway session status failed status=%d", exc.status)
        raise UPSTREAM from None


async def _part_bytes(value) -> bytes:
    """multipart 파트의 원본 바이트. filename 없는 파트는 str로 디코딩되므로 UTF-8로 되돌린다 (송신 불변식)."""
    if isinstance(value, UploadFile):
        return await value.read()
    if isinstance(value, str):
        return value.encode("utf-8")
    raise BAD


async def verify_callback(request: Request) -> tuple[dict, bytes, str]:
    """연동가이드 §4 검사 (1)~(5)는 SDK가, (6) 멱등 처리는 호출 측이.
    통과하면 (payload, photo_bytes, content_digest)."""
    form = await request.form()
    if "payload" not in form or "photo" not in form:
        raise BAD
    payload_bytes, photo = await _part_bytes(form["payload"]), await _part_bytes(form["photo"])
    try:
        data = _pg().verify_callback(request.headers, payload_bytes, photo)
    except sdk.CallbackRejected as exc:
        delivery = request.headers.get("PhotoGuard-Delivery-Id", "-")[:64]
        log.warning("callback rejected reason=%s delivery=%s", exc, delivery)
        raise BAD from None
    return data, photo, hashlib.sha256(payload_bytes + photo).hexdigest()


def trace(photo: bytes, mime: str) -> dict:
    """POST /api/v1/trace (연동가이드 §9) → {"found": False} 또는 {"found": True, "session_id", ...}."""
    try:
        return _pg().trace(photo, mime)
    except sdk.GatewayError as exc:
        log.warning("gateway trace failed status=%d", exc.status)
        if exc.status == 429:
            raise AppError(429, "RATE_LIMITED", "조회가 너무 잦아요. 1분 뒤에 다시 시도해 주세요.") from None
        if exc.status in (400, 413, 415, 422):
            raise AppError(400, "BAD_REQUEST", "사진을 읽지 못했어요. 10MB 이하 JPEG·PNG인지 확인해 주세요.") from None
        raise UPSTREAM from None

"""게이트웨이 연동 라우트: 세션 시작(교사), 콜백 수신(공개·서명 검증), 복귀 조회(교사)."""

import json
import logging
import os
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import gateway
from app.auth import AppError, conflict, not_found, require_teacher
from app.config import get_settings
from app.models import Album, AlbumPhoto, Child, Delivery, GatewaySession, Note, Photo, User, get_db
from app.routes_auth import Strict, consent_of_child
from app.routes_content import (
    ALBUM_MAX_PHOTOS,
    album_for,
    album_photos,
    draft_album,
    draft_note,
    mark_replaced,
    next_album_slot,
    note_for,
    photo_path,
    remove_photo,
)

router = APIRouter()
log = logging.getLogger("demo")
RESULTS = Literal["delivered", "delivery_unknown", "failed", "cancelled", "expired"]
RESET_RESULTS = {"failed", "cancelled", "expired"}
GATEWAY_STATES = {"created", "opened", "processing", "delivered", "delivery_unknown", *RESET_RESULTS}
JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


class StartIn(Strict):
    kind: Literal["album", "note"]
    target_id: int


class SyncIn(Strict):
    kind: Literal["album", "note"]
    target_id: int
    slot: int | None = Field(None, ge=1)


@router.post("/photoguard/start")
def start(body: StartIn, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    nonce = gateway.new_nonce()
    if body.kind == "album":
        album = draft_album(db, user, body.target_id)
        # 사진은 등록순으로 뒤에 붙는다 (칸 지정 없음). 처리 중인 것도 한 장으로 센다
        if len(album_photos(db, album.id)) >= ALBUM_MAX_PHOTOS:
            raise conflict(
                f"사진은 {ALBUM_MAX_PHOTOS}장까지 넣을 수 있어요. 처리 중인 사진은 비우거나 끝나길 기다려 주세요.")
        children = list(db.scalars(select(Child).where(Child.class_name == user.class_name).order_by(Child.id)))
        # 단체/개별은 교사가 게이트웨이 화면에서 고른다
        modes, slot = ["group", "individual"], next_album_slot(db, album.id)
    else:
        note = draft_note(db, user, body.target_id)
        # 알림장은 한 아이에게 가므로 개별만. 대상 원아만 전달 → 다른 아이 선택 불가
        children = [db.get(Child, note.child_id)]
        modes, slot = ["individual"], None
    created = gateway.create_session(
        user.class_name, modes, nonce,
        [{"id": str(c.id), "name": c.name, "consent": consent_of_child(db, c.id)} for c in children],
    )
    db.add(GatewaySession(session_id=created["session_id"], kind=body.kind, target_id=body.target_id, slot=slot,
                          state_nonce=nonce))
    if body.kind == "album":
        db.add(AlbumPhoto(album_id=album.id, slot=slot, state="pending", session_id=created["session_id"]))
    else:
        mark_replaced(db, note.session_id)
        remove_photo(db, note.photo_id)
        note.photo_id, note.photo_state, note.session_id = None, "pending", created["session_id"]
    return {"url": created["url"], "slot": slot}


@router.post("/photoguard/callback")
async def callback(request: Request, db: Session = Depends(get_db)):
    data, photo_bytes, digest = await gateway.verify_callback(request)
    partner_id, delivery_id = data["partner_id"], data["delivery_id"]
    ack = {"delivery_id": delivery_id, "status": "stored"}
    existing = db.scalar(select(Delivery).where(Delivery.partner_id == partner_id, Delivery.delivery_id == delivery_id))
    if existing is not None:  # (6) 멱등: 같은 내용이면 같은 ACK, 다른 내용이면 409
        if existing.content_sha256 == digest:
            return ack
        log.warning("callback conflict delivery=%s", delivery_id[:64])
        raise conflict("같은 전달 ID로 다른 내용이 왔어요.")
    gs = db.get(GatewaySession, delivery_id)
    if gs is None or gs.state_nonce != data["state"] or not photo_bytes.startswith(JPEG_MAGIC):
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")
    if gs.status != "created":  # 교사가 칸을 비웠거나 다시 시작한 세션 → 거절(게이트웨이가 failed로 기록)
        raise conflict("더 이상 받지 않는 세션이에요.")
    target = _target(db, gs)
    allowed_modes = ("group", "individual") if gs.kind == "album" else ("individual",)
    if target is None or data["mode"] not in allowed_modes:
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")
    allowed = _allowed_child_ids(db, gs)
    try:
        exposed = sorted({int(x) for x in data["exposed_child_ids"]})
    except (TypeError, ValueError):
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.") from None
    if not set(exposed) <= allowed or (data["mode"] == "individual" and len(exposed) != 1):  # 개별 = 정확히 한 아이
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")

    # 유일성 확보 + 사진 파일 + 슬롯 연결을 한 트랜잭션으로 (get_db가 정상 종료 시 커밋). 파일은 임시 쓰기 → rename
    photo_id = uuid.uuid4().hex
    db.add(Delivery(partner_id=partner_id, delivery_id=delivery_id, content_sha256=digest))
    db.add(Photo(id=photo_id, exposed_child_ids=json.dumps(exposed), mode=data["mode"], delivery_id=delivery_id))
    db.flush()
    target.photo_id = photo_id
    if gs.kind == "album":
        target.state = "stored"
    else:
        target.photo_state = "stored"
    gs.status = "delivered"
    final = photo_path(photo_id)
    tmp = final.with_suffix(".tmp")
    done = False
    try:
        tmp.write_bytes(photo_bytes)
        os.replace(tmp, final)
        db.flush()
        done = True
    finally:
        if not done:  # DB 기록에 실패하면 파일도 남기지 않는다
            tmp.unlink(missing_ok=True)
            final.unlink(missing_ok=True)
    return ack


def _target(db: Session, gs: GatewaySession):
    if gs.kind == "album":
        ap = db.get(AlbumPhoto, (gs.target_id, gs.slot))
        return ap if ap and ap.session_id == gs.session_id and ap.state == "pending" else None
    note = db.get(Note, gs.target_id)
    return note if note and note.session_id == gs.session_id and note.photo_state == "pending" else None


def _allowed_child_ids(db: Session, gs: GatewaySession) -> set[int]:
    if gs.kind == "album":
        album = db.get(Album, gs.target_id)
        return set(db.scalars(select(Child.id).where(Child.class_name == album.class_name)))
    return {db.get(Note, gs.target_id).child_id}


@router.post("/photoguard/trace")
async def trace(request: Request, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    """유출 의심 사진(본문 = 이미지 원본)의 출처를 게이트웨이에 묻고, 내 반의 앨범·알림장 칸으로 바꿔 돌려준다.
    사진은 저장하지 않는다. 다른 반 세션이면 찾지 못한 것으로 답한다."""
    photo = await request.body()
    mime = "image/jpeg" if photo.startswith(JPEG_MAGIC) else "image/png" if photo.startswith(PNG_MAGIC) else None
    if mime is None:
        raise AppError(400, "BAD_REQUEST", "JPEG·PNG 사진만 조회할 수 있어요.")
    found = await run_in_threadpool(gateway.trace, photo, mime)
    del photo
    gs = db.get(GatewaySession, found.get("session_id")) if found.get("found") else None
    if gs is None:
        return {"found": False}
    if gs.kind == "album":
        album = db.get(Album, gs.target_id)
        title, class_name = (album.title, album.class_name) if album else ("", None)
    else:
        note = db.get(Note, gs.target_id)
        child = db.get(Child, note.child_id) if note else None
        title, class_name = (note.title, child.class_name) if child else ("", None)
    if class_name != user.class_name:
        return {"found": False}
    return {"found": True, "kind": gs.kind, "target_id": gs.target_id, "slot": gs.slot, "title": title,
            "mode": found.get("mode"), "exposed_count": found.get("exposed_count"),
            "completed_at": found.get("completed_at"), "confidence": found.get("confidence")}


@router.get("/photoguard/return")
def gateway_return(photoguard_session: str = Query(max_length=128), photoguard_result: RESULTS = Query(),
                   photoguard_state: str = Query(max_length=128), user: User = Depends(require_teacher),
                   db: Session = Depends(get_db)):
    """복귀 쿼리는 안내용. 저장 여부(stored)는 콜백 수신 기록으로만 판단한다 (연동가이드 §3)."""
    gs = db.get(GatewaySession, photoguard_session)
    if gs is None or gs.state_nonce != photoguard_state:
        raise not_found()
    stored = _stored(db, gs)
    if not stored and photoguard_result in RESET_RESULTS and gs.status == "created":
        _reset(db, gs, photoguard_result)
    # delivery_unknown: pending 유지 — 화면은 "확인 중", 교사가 새로고침하거나 다시 시도한다
    return {"kind": gs.kind, "target_id": gs.target_id, "slot": gs.slot, "result": photoguard_result, "stored": stored}


def _stored(db: Session, gs: GatewaySession) -> bool:
    return db.scalar(select(Delivery.id).where(Delivery.partner_id == get_settings().photoguard_partner_id,
                                               Delivery.delivery_id == gs.session_id)) is not None


def _reset(db: Session, gs: GatewaySession, result: str) -> None:
    """게이트웨이가 종결(취소·만료·실패)한 세션: 세션 닫고 칸 비움."""
    gs.status = result
    target = _target(db, gs)
    if isinstance(target, AlbumPhoto):
        db.delete(target)
        db.flush()
    elif target is not None:
        target.photo_state, target.session_id = "empty", None


def _slot_state(db: Session, gs: GatewaySession) -> str:
    if gs.kind == "album":
        ap = db.get(AlbumPhoto, (gs.target_id, gs.slot))
        return ap.state if ap else "empty"
    return db.get(Note, gs.target_id).photo_state


@router.post("/photoguard/sync")
def sync(body: SyncIn, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    """팝업이 복귀 없이 닫혔거나 칸이 pending으로 남았을 때: 게이트웨이 상태 조회(§5)로 칸을 맞춘다.
    저장 여부는 여전히 콜백 기록 기준. 이 화면에 살아 있는 팝업이 없는데 게이트웨이가 아직 created/opened면 취소로 본다
    (칸을 비우고 세션을 닫아 이후 콜백은 409 → 게이트웨이가 failed로 기록)."""
    if body.kind == "album":
        if body.slot is None:
            raise AppError(422, "INVALID_INPUT", "입력값을 확인해 주세요.")
        album_for(db, user, body.target_id)  # 내 반의 대상이 아니면 404
        ap = db.get(AlbumPhoto, (body.target_id, body.slot))
        session_id = ap.session_id if ap else None
    else:
        session_id = note_for(db, user, body.target_id)[0].session_id
    gs = db.get(GatewaySession, session_id) if session_id else None
    if gs is None:
        raise not_found()
    hint = None
    if not _stored(db, gs) and gs.status == "created":
        state = gateway.session_status(gs.session_id)
        if state in RESET_RESULTS:
            _reset(db, gs, state)
        elif state in ("created", "opened"):
            _reset(db, gs, "cancelled")
        elif state == "processing":
            hint = "처리 중"
        elif state in ("delivered", "delivery_unknown"):
            hint = "확인 중"  # 콜백이 아직 안 왔을 수 있다 → pending 유지, 교사가 새로고침
        else:
            log.warning("gateway unknown state session=%s", gs.session_id[:64])
    out = {"kind": gs.kind, "target_id": gs.target_id, "slot": gs.slot, "slot_state": _slot_state(db, gs)}
    return {**out, "hint": hint} if hint else out

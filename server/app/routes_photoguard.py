"""게이트웨이 연동 라우트: 세션 시작(교사), 콜백 수신(공개·서명 검증), 복귀 조회(교사)."""

import json
import logging
import os
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import gateway
from app.auth import AppError, conflict, not_found, require_teacher
from app.config import get_settings
from app.models import Album, AlbumPhoto, Child, Delivery, GatewaySession, Note, Photo, User, get_db
from app.routes_auth import Strict, consent_of_child
from app.routes_content import draft_album, draft_note, mark_replaced, photo_path, remove_photo

router = APIRouter()
log = logging.getLogger("demo")
RESULTS = Literal["delivered", "delivery_unknown", "failed", "cancelled", "expired"]
RESET_RESULTS = {"failed", "cancelled", "expired"}
JPEG_MAGIC = b"\xff\xd8\xff"


class StartIn(Strict):
    kind: Literal["album", "note"]
    target_id: int
    slot: int | None = Field(None, ge=1, le=5)


@router.post("/photoguard/start")
def start(body: StartIn, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    nonce = gateway.new_nonce()
    if body.kind == "album":
        if body.slot is None:
            raise AppError(422, "INVALID_INPUT", "입력값을 확인해 주세요.")
        album = draft_album(db, user, body.target_id)
        ap = db.get(AlbumPhoto, (album.id, body.slot))
        if ap is not None and ap.state == "stored":
            raise conflict("이미 사진이 있는 칸이에요. 먼저 삭제해 주세요.")
        children = list(db.scalars(select(Child).where(Child.class_name == user.class_name).order_by(Child.id)))
        modes, slot = ["group"], body.slot
    else:
        note = draft_note(db, user, body.target_id)
        children = [db.get(Child, note.child_id)]  # 개별: 대상 원아만 전달 → 다른 아이 선택 자체가 불가능
        modes, slot = ["individual"], None
    created = gateway.create_session(
        user.class_name, modes, nonce,
        [{"id": str(c.id), "name": c.name, "consent": consent_of_child(db, c.id)} for c in children],
    )
    db.add(GatewaySession(session_id=created["session_id"], kind=body.kind, target_id=body.target_id, slot=slot,
                          state_nonce=nonce))
    if body.kind == "album":
        if ap is None:
            db.add(AlbumPhoto(album_id=album.id, slot=slot, state="pending", session_id=created["session_id"]))
        else:  # pending 칸 재시도: 이전 세션은 replaced
            mark_replaced(db, ap.session_id)
            ap.session_id = created["session_id"]
    else:
        mark_replaced(db, note.session_id)
        remove_photo(db, note.photo_id)
        note.photo_id, note.photo_state, note.session_id = None, "pending", created["session_id"]
    return {"url": created["url"]}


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
    if target is None or data["mode"] != ("group" if gs.kind == "album" else "individual"):
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")
    allowed = _allowed_child_ids(db, gs)
    try:
        exposed = sorted({int(x) for x in data["exposed_child_ids"]})
    except (TypeError, ValueError):
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.") from None
    if not set(exposed) <= allowed:
        raise AppError(400, "BAD_REQUEST", "요청을 처리할 수 없어요.")

    # 유일성 확보 + 사진 파일 + 슬롯 연결을 한 트랜잭션으로 (get_db가 정상 종료 시 커밋). 파일은 임시 쓰기 → rename
    photo_id = uuid.uuid4().hex
    db.add(Delivery(partner_id=partner_id, delivery_id=delivery_id, content_sha256=digest))
    db.add(Photo(id=photo_id, exposed_child_ids=json.dumps(exposed), delivery_id=delivery_id))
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


@router.get("/photoguard/return")
def gateway_return(photoguard_session: str = Query(max_length=128), photoguard_result: RESULTS = Query(),
                   photoguard_state: str = Query(max_length=128), user: User = Depends(require_teacher),
                   db: Session = Depends(get_db)):
    """복귀 쿼리는 안내용. 저장 여부(stored)는 콜백 수신 기록으로만 판단한다 (연동가이드 §3)."""
    gs = db.get(GatewaySession, photoguard_session)
    if gs is None or gs.state_nonce != photoguard_state:
        raise not_found()
    stored = db.scalar(select(Delivery.id).where(Delivery.partner_id == get_settings().photoguard_partner_id,
                                                 Delivery.delivery_id == gs.session_id)) is not None
    if not stored and photoguard_result in RESET_RESULTS and gs.status == "created":
        gs.status = photoguard_result
        target = _target(db, gs)
        if isinstance(target, AlbumPhoto):
            db.delete(target)
        elif target is not None:
            target.photo_state, target.session_id = "empty", None
    # delivery_unknown: pending 유지 — 화면은 "확인 중", 교사가 새로고침하거나 다시 시도한다
    return {"kind": gs.kind, "target_id": gs.target_id, "slot": gs.slot, "result": photoguard_result, "stored": stored}

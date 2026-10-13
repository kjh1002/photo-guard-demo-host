"""앨범(반 전체)·알림장(원아 1명)·사진 서빙. 없음과 권한 없음은 모두 404."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, Response
from fastapi import Path as PathParam
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import conflict, my_child_ids, not_found, require_decided, require_teacher
from app.config import get_settings
from app.models import Album, AlbumPhoto, Child, GatewaySession, Note, Photo, User, get_db, now
from app.routes_auth import Strict

router = APIRouter()
SLOTS = range(1, 6)
DEFAULT_TITLE = "무제"


class AlbumIn(Strict):
    title: str | None = Field(None, max_length=100)
    body: str | None = Field(None, max_length=5000)


class AlbumUpdate(Strict):
    title: str = Field(max_length=100)
    body: str = Field(max_length=5000)


class NoteIn(AlbumIn):
    child_id: int


def photo_path(photo_id: str) -> Path:
    return get_settings().photo_dir / f"{photo_id}.jpg"


def remove_photo(db: Session, photo_id: str | None) -> None:
    if photo_id and (photo := db.get(Photo, photo_id)):
        db.delete(photo)
        photo_path(photo_id).unlink(missing_ok=True)


def mark_replaced(db: Session, session_id: str | None) -> None:
    """슬롯을 비우거나 새 세션으로 바꿀 때 이전 게이트웨이 세션은 더 받지 않는다."""
    if session_id and (gs := db.get(GatewaySession, session_id)) and gs.status == "created":
        gs.status = "replaced"


def exposed_list(db: Session, photo: Photo | None) -> list[dict]:
    if photo is None:
        return []
    ids = json.loads(photo.exposed_child_ids)
    rows = db.execute(select(Child.id, Child.name).where(Child.id.in_(ids)).order_by(Child.id)) if ids else []
    return [{"child_id": cid, "name": name} for cid, name in rows]


# --- 앨범 ---
def album_for(db: Session, user: User, album_id: int) -> Album:
    album = db.get(Album, album_id)
    if album is None or album.class_name != user.class_name or (user.role == "parent" and album.status != "sent"):
        raise not_found()
    return album


def draft_album(db: Session, user: User, album_id: int) -> Album:
    album = album_for(db, user, album_id)
    if album.status != "draft":
        raise conflict("이미 보낸 앨범은 고칠 수 없어요.")
    return album


@router.post("/albums", status_code=201)
def create_album(body: AlbumIn, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    album = Album(class_name=user.class_name, title=body.title or DEFAULT_TITLE, body=body.body or "",
                  created_by=user.id)
    db.add(album)
    db.flush()
    return {"album_id": album.id}


@router.get("/albums")
def list_albums(user: User = Depends(require_decided), db: Session = Depends(get_db)):
    stored = func.sum(AlbumPhoto.state == "stored")
    pending = func.sum(AlbumPhoto.state == "pending")
    q = select(Album, func.coalesce(stored, 0), func.coalesce(pending, 0)).outerjoin(
        AlbumPhoto, AlbumPhoto.album_id == Album.id
    ).where(Album.class_name == user.class_name).group_by(Album.id).order_by(Album.id.desc())
    if user.role == "parent":
        q = q.where(Album.status == "sent")
    out = []
    for album, count, pending_count in db.execute(q):
        row = {"album_id": album.id, "title": album.title, "created_at": album.created_at,
               "sent_at": album.sent_at, "photo_count": count}
        if user.role == "teacher":
            row.update(status=album.status, pending_count=pending_count)
        out.append(row)
    return out


@router.get("/albums/{album_id}")
def get_album(album_id: int, user: User = Depends(require_decided), db: Session = Depends(get_db)):
    album = album_for(db, user, album_id)
    rows = {ap.slot: ap for ap in db.scalars(select(AlbumPhoto).where(AlbumPhoto.album_id == album.id))}
    photos = []
    for slot in SLOTS:
        ap = rows.get(slot)
        photo = db.get(Photo, ap.photo_id) if ap and ap.photo_id else None
        if user.role == "teacher":
            photos.append({"slot": slot, "photo_id": ap.photo_id if ap else None,
                           "state": ap.state if ap else "empty", "exposed": exposed_list(db, photo)})
        elif photo is not None:
            photos.append({"photo_id": photo.id, "slot": slot, "exposed": exposed_list(db, photo)})
    out = {"album_id": album.id, "title": album.title, "body": album.body, "sent_at": album.sent_at, "photos": photos}
    if user.role == "teacher":
        out.update(status=album.status, created_at=album.created_at)
    return out


@router.put("/albums/{album_id}")
def update_album(album_id: int, body: AlbumUpdate, user: User = Depends(require_teacher),
                 db: Session = Depends(get_db)):
    album = draft_album(db, user, album_id)
    album.title, album.body = body.title or DEFAULT_TITLE, body.body
    return {"ok": True}


@router.delete("/albums/{album_id}/photos/{slot}")
def delete_slot(album_id: int, slot: int = PathParam(ge=1, le=5), user: User = Depends(require_teacher),
                db: Session = Depends(get_db)):
    album = draft_album(db, user, album_id)
    ap = db.get(AlbumPhoto, (album.id, slot))
    if ap is None:
        raise not_found()
    mark_replaced(db, ap.session_id)
    db.delete(ap)
    db.flush()
    remove_photo(db, ap.photo_id)
    return {"ok": True}


@router.post("/albums/{album_id}/send")
def send_album(album_id: int, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    album = draft_album(db, user, album_id)
    pending = db.scalar(select(AlbumPhoto.slot).where(AlbumPhoto.album_id == album.id, AlbumPhoto.state == "pending"))
    if pending is not None:
        raise conflict("아직 사진을 받는 중인 칸이 있어요. 잠시 후 다시 시도해 주세요.")
    album.status, album.sent_at = "sent", now()
    return {"ok": True}


# --- 알림장 ---
def note_for(db: Session, user: User, note_id: int) -> tuple[Note, Child]:
    note = db.get(Note, note_id)
    child = db.get(Child, note.child_id) if note else None
    if note is None or child is None or child.class_name != user.class_name:
        raise not_found()
    if user.role == "parent" and (note.status != "sent" or note.child_id not in my_child_ids(db, user)):
        raise not_found()
    return note, child


def draft_note(db: Session, user: User, note_id: int) -> Note:
    note, _ = note_for(db, user, note_id)
    if note.status != "draft":
        raise conflict("이미 보낸 알림장은 고칠 수 없어요.")
    return note


def _note_row(db: Session, user: User, note: Note, child: Child, detail: bool) -> dict:
    row = {"note_id": note.id, "child": {"child_id": child.id, "name": child.name}, "title": note.title,
           "sent_at": note.sent_at}
    if detail:
        photo = db.get(Photo, note.photo_id) if note.photo_id else None
        row.update(body=note.body, photo_id=note.photo_id,
                   exposed=bool(photo and child.id in json.loads(photo.exposed_child_ids)))
    else:
        row["has_photo"] = note.photo_id is not None
    if user.role == "teacher":
        row.update(status=note.status, photo_state=note.photo_state, created_at=note.created_at)
    return row


@router.post("/notes", status_code=201)
def create_note(body: NoteIn, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    child = db.get(Child, body.child_id)
    if child is None or child.class_name != user.class_name:
        raise not_found()
    note = Note(child_id=child.id, title=body.title or DEFAULT_TITLE, body=body.body or "", created_by=user.id)
    db.add(note)
    db.flush()
    return {"note_id": note.id}


@router.get("/notes")
def list_notes(user: User = Depends(require_decided), db: Session = Depends(get_db)):
    q = select(Note, Child).join(Child, Child.id == Note.child_id).where(Child.class_name == user.class_name)
    if user.role == "parent":
        q = q.where(Note.status == "sent", Note.child_id.in_(my_child_ids(db, user)))
    return [_note_row(db, user, note, child, detail=False) for note, child in db.execute(q.order_by(Note.id.desc()))]


@router.get("/notes/{note_id}")
def get_note(note_id: int, user: User = Depends(require_decided), db: Session = Depends(get_db)):
    note, child = note_for(db, user, note_id)
    return _note_row(db, user, note, child, detail=True)


@router.put("/notes/{note_id}")
def update_note(note_id: int, body: AlbumUpdate, user: User = Depends(require_teacher),
                db: Session = Depends(get_db)):
    note = draft_note(db, user, note_id)
    note.title, note.body = body.title or DEFAULT_TITLE, body.body
    return {"ok": True}


@router.delete("/notes/{note_id}/photo")
def delete_note_photo(note_id: int, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    note = draft_note(db, user, note_id)
    if note.photo_state == "empty":
        raise not_found()
    mark_replaced(db, note.session_id)
    photo_id = note.photo_id
    note.photo_id, note.photo_state, note.session_id = None, "empty", None
    db.flush()
    remove_photo(db, photo_id)
    return {"ok": True}


@router.post("/notes/{note_id}/send")
def send_note(note_id: int, user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    note = draft_note(db, user, note_id)
    if note.photo_state == "pending":
        raise conflict("아직 사진을 받는 중이에요. 잠시 후 다시 시도해 주세요.")
    note.status, note.sent_at = "sent", now()
    return {"ok": True}


# --- 사진 ---
@router.get("/photos/{photo_id}")
def get_photo(photo_id: str = PathParam(pattern=r"^[0-9a-f]{32}$"), user: User = Depends(require_decided),
              db: Session = Depends(get_db)):
    """권한 확인 뒤 앱이 직접 읽어 응답한다 (정적 서빙 없음). 앨범 사진=같은 반, 알림장 사진=그 원아의 학부모·교사."""
    photo = db.get(Photo, photo_id)
    ap = db.scalar(select(AlbumPhoto).where(AlbumPhoto.photo_id == photo_id)) if photo else None
    note = db.scalar(select(Note).where(Note.photo_id == photo_id)) if photo and ap is None else None
    if ap is not None:
        album_for(db, user, ap.album_id)
    elif note is not None:
        note_for(db, user, note.id)
    else:
        raise not_found()
    try:
        data = photo_path(photo_id).read_bytes()
    except OSError:
        raise not_found() from None
    return Response(data, media_type="image/jpeg", headers={
        "Cache-Control": "no-store, private", "Content-Disposition": 'inline; filename="photo.jpg"'})

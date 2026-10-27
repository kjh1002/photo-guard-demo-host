"""SQLite 모델 (계획 §3). 날짜는 UTC ISO 문자열로 저장한다."""

from datetime import UTC, datetime
from typing import Annotated

from sqlalchemy import ForeignKey, UniqueConstraint, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from app.config import get_settings

PK = Annotated[int, mapped_column(primary_key=True)]
Str = Annotated[str, mapped_column()]


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[PK]
    role: Mapped[Str]  # teacher | parent
    login_id: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[Str]
    name: Mapped[Str]
    class_name: Mapped[Str]
    created_at: Mapped[str] = mapped_column(default=now)


class Child(Base):
    __tablename__ = "children"
    id: Mapped[PK]
    name: Mapped[Str]
    class_name: Mapped[Str]


class Guardian(Base):
    __tablename__ = "guardians"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("children.id"), primary_key=True)


class Consent(Base):
    """얼굴 공개 동의. 미선택 = 행 없음."""

    __tablename__ = "consents"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("children.id"), primary_key=True)
    face_share: Mapped[Str]  # granted | denied
    decided_at: Mapped[str] = mapped_column(default=now)
    text_version: Mapped[int] = mapped_column(default=1)


class LoginSession(Base):
    """서버 측 세션. id는 쿠키 토큰의 HMAC (DB 유출 시 토큰 복원 불가)."""

    __tablename__ = "sessions"
    id: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    csrf: Mapped[Str]
    expires_at: Mapped[Str]


class Album(Base):
    __tablename__ = "albums"
    id: Mapped[PK]
    class_name: Mapped[Str]
    title: Mapped[Str]
    body: Mapped[Str]
    status: Mapped[str] = mapped_column(default="draft")  # draft | sent
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[str] = mapped_column(default=now)
    sent_at: Mapped[str | None] = mapped_column(default=None)


class AlbumPhoto(Base):
    """앨범 사진. slot은 앨범 안 등록 순번(1부터 증가, 비워져도 번호를 재사용하지 않는다).
    행이 있는 것만 화면에 등록순으로 보인다."""

    __tablename__ = "album_photos"
    album_id: Mapped[int] = mapped_column(ForeignKey("albums.id"), primary_key=True)
    slot: Mapped[int] = mapped_column(primary_key=True)
    state: Mapped[Str]  # pending | stored
    session_id: Mapped[str | None] = mapped_column(default=None)
    photo_id: Mapped[str | None] = mapped_column(ForeignKey("photos.id"), default=None)


class Note(Base):
    """알림장 (원아 1명 대상). 사진은 1장."""

    __tablename__ = "notes"
    id: Mapped[PK]
    child_id: Mapped[int] = mapped_column(ForeignKey("children.id"))
    title: Mapped[Str]
    body: Mapped[Str]
    status: Mapped[str] = mapped_column(default="draft")
    photo_state: Mapped[str] = mapped_column(default="empty")  # empty | pending | stored
    session_id: Mapped[str | None] = mapped_column(default=None)
    photo_id: Mapped[str | None] = mapped_column(ForeignKey("photos.id"), default=None)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[str] = mapped_column(default=now)
    sent_at: Mapped[str | None] = mapped_column(default=None)


class Photo(Base):
    """콜백으로만 생성. 파일은 PHOTO_DIR/<id>.jpg."""

    __tablename__ = "photos"
    id: Mapped[str] = mapped_column(primary_key=True)
    exposed_child_ids: Mapped[Str]  # JSON 배열
    mode: Mapped[str] = mapped_column(default="group")  # group | individual (교사가 게이트웨이 화면에서 고른 사진 종류)
    delivery_id: Mapped[Str]
    received_at: Mapped[str] = mapped_column(default=now)


class GatewaySession(Base):
    __tablename__ = "gateway_sessions"
    session_id: Mapped[str] = mapped_column(primary_key=True)
    kind: Mapped[Str]  # album | note
    target_id: Mapped[int]
    slot: Mapped[int | None]
    state_nonce: Mapped[str] = mapped_column(unique=True)
    # created | delivered | cancelled | expired | failed | replaced
    status: Mapped[str] = mapped_column(default="created")
    created_at: Mapped[str] = mapped_column(default=now)


class Delivery(Base):
    """콜백 멱등 기록 (연동가이드 §4)."""

    __tablename__ = "deliveries"
    __table_args__ = (UniqueConstraint("partner_id", "delivery_id"),)
    id: Mapped[PK]
    partner_id: Mapped[Str]
    delivery_id: Mapped[Str]
    content_sha256: Mapped[Str]
    received_at: Mapped[str] = mapped_column(default=now)


engine = create_engine(f"sqlite:///{get_settings().database_path}", connect_args={"check_same_thread": False})


@event.listens_for(engine, "connect")
def _pragmas(conn, _record):
    cur = conn.cursor()
    cur.execute("PRAGMA foreign_keys=ON")
    cur.execute("PRAGMA journal_mode=WAL")
    cur.close()


SessionLocal = sessionmaker(engine, expire_on_commit=False)


def init_db() -> None:
    get_settings().database_path.parent.mkdir(parents=True, exist_ok=True)
    get_settings().photo_dir.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(engine)
    # 이미 있는 DB에 뒤늦게 추가된 열 (create_all은 기존 표를 바꾸지 않는다). 기존 사진은 전부 단체 사진이었다
    with engine.begin() as conn:
        if "mode" not in {c["name"] for c in inspect(conn).get_columns("photos")}:
            conn.execute(text("ALTER TABLE photos ADD COLUMN mode VARCHAR NOT NULL DEFAULT 'group'"))


def get_db():
    """요청 단위 트랜잭션: 정상 종료면 커밋, 예외면 롤백."""
    with SessionLocal() as db, db.begin():
        yield db


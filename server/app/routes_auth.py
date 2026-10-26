"""공개(자녀 목록·가입·로그인), 인증 공통(me·logout), 학부모 동의, 교사 반 원아 목록."""

from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import auth
from app.auth import AppError, current_session, current_user, require_parent, require_teacher
from app.models import Child, Consent, Guardian, LoginSession, User, get_db, now

router = APIRouter()
CONSENT_TEXT_VERSION = 1
CONSENT_TEXT = (
    "알림장·앨범에 올라가는 단체 사진에서 우리 아이 얼굴을 보여줄지 선택해 주세요. "
    "'가리고 싶어요'를 고르면 우리 아이 얼굴은 항상 가려진 채로 게시됩니다. "
    "선택은 언제든 바꿀 수 있고, 바뀐 선택은 다음 사진부터 반영됩니다(이미 게시된 사진은 바뀌지 않아요)."
)
FaceShare = Literal["granted", "denied"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class SignupIn(Strict):
    login_id: str = Field(pattern=r"^[a-z0-9_-]{3,32}$")
    password: str = Field(min_length=10, max_length=128)  # 비밀번호 정책 ≥10자
    name: str = Field(min_length=1, max_length=32)
    child_id: int
    face_share: FaceShare  # 동의 선택 없으면 422


class LoginIn(Strict):
    login_id: str = Field(max_length=32)
    password: str = Field(max_length=128)


class ConsentIn(Strict):
    face_share: FaceShare


class ProfileIn(Strict):
    name: str = Field(min_length=1, max_length=32)


def consent_of_child(db: Session, child_id: int) -> str:
    """원아의 동의 상태 → 게이트웨이 consent 값. 거부가 하나라도 있으면 denied, 행 없음은 unknown."""
    values = set(db.scalars(select(Consent.face_share).where(Consent.child_id == child_id)))
    return "denied" if "denied" in values else "granted" if "granted" in values else "unknown"


def _children_of(db: Session, user: User) -> list[dict]:
    rows = db.execute(select(Child.id, Child.name).join(Guardian, Guardian.child_id == Child.id)
                      .where(Guardian.user_id == user.id).order_by(Child.id))
    return [{"child_id": cid, "name": name} for cid, name in rows]


@router.get("/public/children")
def public_children(db: Session = Depends(get_db)):
    return [{"child_id": c.id, "name": c.name} for c in db.scalars(select(Child).order_by(Child.id))]


@router.get("/public/consent")
def public_consent():
    """가입 화면의 동의문 (공개)."""
    return {"text_version": CONSENT_TEXT_VERSION, "text": CONSENT_TEXT}


@router.post("/auth/signup", status_code=201)
def signup(body: SignupIn, db: Session = Depends(get_db)):
    child = db.get(Child, body.child_id)
    if child is None:
        raise AppError(422, "INVALID_INPUT", "입력값을 확인해 주세요.")
    user = User(role="parent", login_id=body.login_id, password_hash=auth.hash_password(body.password),
                name=body.name, class_name=child.class_name)
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise AppError(409, "CONFLICT", "이미 사용 중인 아이디예요.") from None
    db.add(Guardian(user_id=user.id, child_id=child.id))
    db.add(Consent(user_id=user.id, child_id=child.id, face_share=body.face_share, text_version=CONSENT_TEXT_VERSION))
    return {"ok": True}


@router.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    auth.check_login_rate(request)
    user = db.scalar(select(User).where(User.login_id == body.login_id))
    if not auth.verify_password(user.password_hash if user else None, body.password):  # 실패 문구는 하나로 통일
        raise AppError(401, "UNAUTHENTICATED", "아이디 또는 비밀번호가 올바르지 않아요.")
    auth.create_session(db, response, user)
    return {"ok": True}


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db), _=Depends(current_session)):
    auth.destroy_session(db, request, response)
    return {"ok": True}


@router.get("/me")
def me(sess: LoginSession = Depends(current_session), user: User = Depends(current_user),
       db: Session = Depends(get_db)):
    return {"user_id": user.id, "login_id": user.login_id, "role": user.role, "name": user.name,
            "class_name": user.class_name, "csrf_token": sess.csrf, "children": _children_of(db, user),
            "consent_pending": auth.consent_pending(db, user)}


@router.put("/me")
def put_me(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.name = body.name
    db.add(user)
    return {"ok": True}


@router.get("/consent")
def get_consent(user: User = Depends(require_parent), db: Session = Depends(get_db)):
    row = db.scalar(select(Consent).where(Consent.user_id == user.id).order_by(Consent.child_id))
    return {"face_share": row.face_share if row else None, "decided_at": row.decided_at if row else None,
            "text_version": CONSENT_TEXT_VERSION, "text": CONSENT_TEXT}


@router.put("/consent")
def put_consent(body: ConsentIn, user: User = Depends(require_parent), db: Session = Depends(get_db)):
    for child_id in auth.my_child_ids(db, user):
        db.merge(Consent(user_id=user.id, child_id=child_id, face_share=body.face_share, decided_at=now(),
                         text_version=CONSENT_TEXT_VERSION))
    return {"ok": True}


@router.get("/class/children")
def class_children(user: User = Depends(require_teacher), db: Session = Depends(get_db)):
    children = db.scalars(select(Child).where(Child.class_name == user.class_name).order_by(Child.id))
    return [{"child_id": c.id, "name": c.name, "face_share": consent_of_child(db, c.id)} for c in children]

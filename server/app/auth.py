"""고정 오류, 비밀번호 해시(argon2id), 서버 측 세션 쿠키, CSRF, 역할 검사."""

import hashlib
import hmac
import secrets
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Consent, Guardian, LoginSession, User, get_db

COOKIE = "dh_session"
SESSION_HOURS = 12
UNSAFE = frozenset({"POST", "PUT", "DELETE", "PATCH"})
LOGIN_LIMIT, LOGIN_WINDOW = 10, 60


class AppError(Exception):
    """고정 오류 응답 {code, message}. 입력값은 되돌려주지 않는다."""

    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def not_found() -> AppError:  # 없음과 권한 없음을 구분하지 않는다
    return AppError(404, "NOT_FOUND", "찾을 수 없어요.")


def forbidden(message: str = "권한이 없어요.") -> AppError:
    return AppError(403, "FORBIDDEN", message)


def conflict(message: str) -> AppError:
    return AppError(409, "CONFLICT", message)


# --- 비밀번호 (시큐어코딩가이드 암호화-취약한 비밀번호 허용) ---
_ph = PasswordHasher()
_DUMMY_HASH = _ph.hash(secrets.token_hex(16))  # 없는 아이디도 같은 시간이 걸리게


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(stored: str | None, password: str) -> bool:
    try:
        return _ph.verify(stored or _DUMMY_HASH, password) and stored is not None
    except VerifyMismatchError:
        return False


# --- 로그인 레이트리밋 ---
# ponytail: 프로세스 메모리의 IP별 시도 기록. 워커 1개인 데모용 — 다중 워커면 Redis 등으로 옮긴다
_attempts: dict[str, deque] = defaultdict(deque)


def check_login_rate(request: Request) -> None:
    ip = request.client.host if request.client else "-"
    q, t = _attempts[ip], datetime.now(UTC).timestamp()
    while q and q[0] < t - LOGIN_WINDOW:
        q.popleft()
    if len(q) >= LOGIN_LIMIT:
        raise AppError(429, "RATE_LIMITED", "잠시 후 다시 시도해 주세요.")
    q.append(t)


# --- 세션 ---
def _session_key(token: str) -> str:
    return hmac.new(get_settings().session_secret.encode(), token.encode(), hashlib.sha256).hexdigest()


def create_session(db: Session, response: Response, user: User) -> None:
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id, LoginSession.expires_at < _now_iso()))
    token = secrets.token_urlsafe(32)
    expires = datetime.now(UTC) + timedelta(hours=SESSION_HOURS)
    db.add(LoginSession(id=_session_key(token), user_id=user.id, csrf=secrets.token_hex(16),
                        expires_at=expires.isoformat(timespec="seconds")))
    # Lax: 게이트웨이 복귀가 교차 사이트 최상위 GET이라 Strict면 세션이 안 붙는다 (계획 §5)
    response.set_cookie(COOKIE, token, max_age=SESSION_HOURS * 3600, httponly=True, secure=True, samesite="lax",
                        path="/")


def destroy_session(db: Session, request: Request, response: Response) -> None:
    token = request.cookies.get(COOKIE, "")
    if token:
        db.execute(delete(LoginSession).where(LoginSession.id == _session_key(token)))
    response.delete_cookie(COOKIE, path="/")


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def current_session(request: Request, db: Session = Depends(get_db)) -> LoginSession:
    token = request.cookies.get(COOKIE, "")
    sess = db.get(LoginSession, _session_key(token)) if token else None
    if sess is None or sess.expires_at < _now_iso():
        raise AppError(401, "UNAUTHENTICATED", "로그인이 필요해요.")
    if request.method in UNSAFE:  # CSRF: 세션에 묶인 토큰을 헤더로 되돌려야 한다 (시큐어코딩가이드 CSRF)
        if not hmac.compare_digest(sess.csrf, request.headers.get("X-CSRF-Token", "")):
            raise forbidden("요청을 확인할 수 없어요. 새로고침 후 다시 시도해 주세요.")
    return sess


def current_user(sess: LoginSession = Depends(current_session), db: Session = Depends(get_db)) -> User:
    user = db.get(User, sess.user_id)
    if user is None:
        raise AppError(401, "UNAUTHENTICATED", "로그인이 필요해요.")
    return user


def require_teacher(user: User = Depends(current_user)) -> User:
    if user.role != "teacher":
        raise forbidden()
    return user


def my_child_ids(db: Session, user: User) -> list[int]:
    return list(db.scalars(select(Guardian.child_id).where(Guardian.user_id == user.id)))


def consent_pending(db: Session, user: User) -> bool:
    return user.role == "parent" and db.scalar(select(Consent.user_id).where(Consent.user_id == user.id)) is None


def require_parent(user: User = Depends(current_user), db: Session = Depends(get_db)) -> User:
    if user.role != "parent":
        raise forbidden()
    return user


def require_decided(user: User = Depends(current_user), db: Session = Depends(get_db)) -> User:
    """학부모는 동의 선택 전에는 내용을 볼 수 없다 (화면 모달과 별개로 서버에서도 막는다). 교사는 통과."""
    if consent_pending(db, user):
        raise AppError(403, "CONSENT_REQUIRED", "얼굴 공개 동의를 먼저 선택해 주세요.")
    return user

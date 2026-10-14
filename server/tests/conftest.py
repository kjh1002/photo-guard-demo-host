"""임시 SQLite·사진 디렉터리 위에서 TestClient로 시험한다. 환경변수는 앱 import 전에 넣는다."""

import hashlib
import json
import os
import secrets
import tempfile
import time

import pytest

_TMP = tempfile.mkdtemp(prefix="demo-host-test-")
os.environ.update({
    "DATABASE_PATH": f"{_TMP}/test.sqlite3", "PHOTO_DIR": f"{_TMP}/photos",
    "SESSION_SECRET": secrets.token_hex(16), "PHOTOGUARD_API_BASE": "https://pg.example",
    "PHOTOGUARD_API_KEY": "pk_test_cp_x_" + secrets.token_hex(8), "PHOTOGUARD_WEBHOOK_SECRET": "whsec_" + secrets.token_hex(16),
    "PHOTOGUARD_PARTNER_ID": "cp_demo", "ALLOWED_ORIGIN": "https://testserver",
})

from fastapi.testclient import TestClient  # noqa: E402

from app import auth, gateway, seed  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Child, Consent, Guardian, SessionLocal, User  # noqa: E402

PASSWORD = "demo-pass-12345"
ORIGIN = {"Origin": "https://testserver"}
SECRET = os.environ["PHOTOGUARD_WEBHOOK_SECRET"]


@pytest.fixture(scope="session", autouse=True)
def _seeded():
    seed.seed(PASSWORD)
    with SessionLocal() as db, db.begin():  # 다른 반 학부모 (권한 시험용)
        other = Child(name="바다", class_name="해바라기반")
        db.add(other)
        db.flush()
        u = User(role="parent", login_id="parent-other", password_hash=seed.hash_password(PASSWORD), name="바다 보호자",
                 class_name="해바라기반")
        db.add(u)
        db.flush()
        db.add(Guardian(user_id=u.id, child_id=other.id))
        db.add(Consent(user_id=u.id, child_id=other.id, face_share="granted"))
        db.add(User(role="teacher", login_id="teacher-other", password_hash=seed.hash_password(PASSWORD),
                    name="다른 반 교사", class_name="해바라기반"))


@pytest.fixture
def client():
    auth._attempts.clear()  # 시험마다 로그인 레이트리밋 초기화
    with TestClient(app, base_url="https://testserver") as c:  # Secure 쿠키는 https에서만 전송된다
        yield c


def login(client: TestClient, login_id: str) -> dict:
    """로그인 후 상태 변경 요청에 쓸 헤더(Origin + CSRF)를 돌려준다."""
    r = client.post("/api/auth/login", json={"login_id": login_id, "password": PASSWORD}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    me = client.get("/api/me").json()
    return {**ORIGIN, "X-CSRF-Token": me["csrf_token"]}


@pytest.fixture
def fake_gateway(monkeypatch):
    """게이트웨이 세션 생성을 흉내 낸다. 만든 세션의 (session_id, state, 요청 본문)을 기록."""
    calls = []

    def create_session(class_name, modes, state, children):
        sid = f"s_{secrets.token_hex(6)}"
        calls.append({"session_id": sid, "state": state, "class_name": class_name, "modes": modes,
                      "children": children})
        return {"session_id": sid, "url": f"https://pg.example/#/s/st_{secrets.token_hex(4)}"}

    monkeypatch.setattr(gateway, "create_session", create_session)
    return calls


# --- 송신기(app/core/webhook.py)와 같은 multipart·서명 ---
def jpeg(seed_byte: bytes = b"\x00") -> bytes:
    return b"\xff\xd8\xff\xe0" + seed_byte * 64 + b"\xff\xd9"


def _multipart(boundary: bytes, payload: bytes, photo: bytes) -> bytes:
    return (
        b"--" + boundary + b'\r\nContent-Disposition: form-data; name="payload"\r\nContent-Type: application/json\r\n\r\n'
        + payload
        + b"\r\n--" + boundary
        + b'\r\nContent-Disposition: form-data; name="photo"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'
        + photo
        + b"\r\n--" + boundary + b"--\r\n"
    )


def sign(secret: str, timestamp: str, payload: bytes) -> str:
    import hmac
    return hmac.new(secret.encode(), f"{timestamp}.".encode() + payload, hashlib.sha256).hexdigest()


def payload_for(session: dict, exposed: list[str], mode: str, photo: bytes) -> dict:
    return {"version": 1, "delivery_id": session["session_id"], "session_id": session["session_id"],
            "partner_id": "cp_demo", "state": session["state"], "mode": mode, "exposed_child_ids": exposed,
            "full_review_confirmed": True, "no_exposed_confirmed": not exposed, "rules_version": 1,
            "image": {"width": 640, "height": 480, "sha256": hashlib.sha256(photo).hexdigest(), "bytes": len(photo)},
            "completed_at": "2026-10-13T00:00:00+00:00"}


def post_callback(client: TestClient, payload: dict, photo: bytes, delivery_id: str | None = None,
                  secret: str = SECRET, timestamp: str | None = None):
    payload_bytes = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    boundary = secrets.token_hex(16).encode()
    timestamp = timestamp or str(int(time.time()))
    return client.post("/api/photoguard/callback", content=_multipart(boundary, payload_bytes, photo), headers={
        "Content-Type": f"multipart/form-data; boundary={boundary.decode()}",
        "PhotoGuard-Delivery-Id": delivery_id or payload["delivery_id"],
        "PhotoGuard-Timestamp": timestamp,
        "PhotoGuard-Signature": f"v1={sign(secret, timestamp, payload_bytes)}",
    })

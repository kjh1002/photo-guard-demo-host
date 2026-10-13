"""시연 데이터 (API.md §시드). 여러 번 실행해도 같은 결과. 비밀번호는 SEED_PASSWORD 환경변수."""

import os
import sys

from sqlalchemy import select

from app.auth import hash_password
from app.models import Child, Consent, Guardian, SessionLocal, User, init_db

CLASS = "무지개반"
CHILDREN = ["하늘", "서준", "다은", "지우", "민준"]
# (login_id, 표시 이름, 자녀, 동의: granted/denied/None=미선택)
PARENTS = [("parent-haneul", "하늘 보호자", "하늘", "granted"),
           ("parent-seojun", "서준 보호자", "서준", None),
           ("parent-daeun", "다은 보호자", "다은", "denied")]


def seed(password: str) -> None:
    if len(password) < 10:
        raise SystemExit("SEED_PASSWORD는 10자 이상이어야 해요.")
    init_db()
    with SessionLocal() as db, db.begin():
        for name in CHILDREN:
            if db.scalar(select(Child).where(Child.name == name, Child.class_name == CLASS)) is None:
                db.add(Child(name=name, class_name=CLASS))
        db.flush()
        users = [("teacher", "teacher", "담임 선생님", None, None), *(("parent", *p) for p in PARENTS)]
        for role, login_id, name, child_name, consent in users:
            user = db.scalar(select(User).where(User.login_id == login_id))
            if user is None:
                user = User(role=role, login_id=login_id, password_hash=hash_password(password), name=name,
                            class_name=CLASS)
                db.add(user)
                db.flush()
            if child_name is None:
                continue
            child = db.scalar(select(Child).where(Child.name == child_name, Child.class_name == CLASS))
            if db.get(Guardian, (user.id, child.id)) is None:
                db.add(Guardian(user_id=user.id, child_id=child.id))
            if consent and db.get(Consent, (user.id, child.id)) is None:
                db.add(Consent(user_id=user.id, child_id=child.id, face_share=consent))


if __name__ == "__main__":
    seed(os.environ.get("SEED_PASSWORD", ""))
    sys.stdout.write("시드 완료\n")

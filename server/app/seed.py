"""시연 데이터 (API.md §시드). 여러 번 실행해도 같은 결과.
비밀번호는 SEED_PASSWORD 환경변수 — 실행할 때마다 시드 계정 전부에 다시 적용한다 (값을 바꾸고 다시 돌리면 전부 바뀐다).
시연용 계정이라 가입 정책(≥10자)보다 짧아도 된다."""

import os
import sys

from sqlalchemy import select

from app.auth import hash_password, verify_password
from app.models import Child, Consent, Guardian, SessionLocal, User, init_db

CLASS = "무지개반"
# (원아 이름, 학부모 login_id(None=미가입), 동의: granted/denied/None=미선택). 표시 이름은 "<원아> 보호자".
# 합계 30명 = 동의 12 · 미동의 13 · 모름 5 (모름 = 학부모 미가입 3 + 가입했지만 미선택 2 → 로그인 시 모달)
ROSTER = [
    ("하늘", "parent-haneul", "granted"), ("서준", "parent-seojun", None), ("다은", "parent-daeun", "denied"),
    ("지우", None, None), ("민준", None, None),
    ("예린", "parent-yerin", "granted"), ("도윤", "parent-doyun", "granted"), ("수아", "parent-sua", "granted"),
    ("지안", "parent-jian", "granted"), ("유나", "parent-yuna", "granted"), ("주원", "parent-juwon", "granted"),
    ("채원", "parent-chaewon", "granted"), ("아린", "parent-arin", "granted"), ("지호", "parent-jiho", "granted"),
    ("하린", "parent-harin", "granted"), ("윤서", "parent-yunseo", "granted"),
    ("시우", "parent-siwoo", "denied"), ("하준", "parent-hajun", "denied"), ("은우", "parent-eunwoo", "denied"),
    ("서윤", "parent-seoyun", "denied"), ("건우", "parent-geonwoo", "denied"), ("현우", "parent-hyunwoo", "denied"),
    ("소율", "parent-soyul", "denied"), ("태양", "parent-taeyang", "denied"), ("이안", "parent-ian", "denied"),
    ("지율", "parent-jiyul", "denied"), ("연우", "parent-yeonwoo", "denied"), ("다온", "parent-daon", "denied"),
    ("로하", "parent-roha", None), ("시은", None, None),
]
_SPLIT = {"granted": 12, "denied": 13, None: 5}  # 표가 바뀌면 여기도 맞춰야 시드가 돈다

def seed(password: str) -> None:
    if len(password) < 4:
        raise SystemExit("SEED_PASSWORD는 4자 이상이어야 해요.")
    if len({n for n, _, _ in ROSTER}) != 30 or {v: sum(1 for _, _, c in ROSTER if c == v) for v in _SPLIT} != _SPLIT:
        raise SystemExit("ROSTER가 30명·동의 12·거부 13·모름 5와 맞지 않아요.")
    init_db()
    with SessionLocal() as db, db.begin():
        for name, _, _ in ROSTER:
            if db.scalar(select(Child).where(Child.name == name, Child.class_name == CLASS)) is None:
                db.add(Child(name=name, class_name=CLASS))
        db.flush()
        parents = (("parent", lid, f"{child} 보호자", child, consent) for child, lid, consent in ROSTER if lid)
        users = [("teacher", "teacher", "담임 선생님", None, None), *parents]
        for role, login_id, name, child_name, consent in users:
            user = db.scalar(select(User).where(User.login_id == login_id))
            if user is None:
                user = User(role=role, login_id=login_id, password_hash=hash_password(password), name=name,
                            class_name=CLASS)
                db.add(user)
                db.flush()
            elif not verify_password(user.password_hash, password):
                user.password_hash = hash_password(password)  # SEED_PASSWORD가 바뀌면 기존 시드 계정도 따라간다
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

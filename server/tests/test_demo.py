"""가입·동의·권한·앨범·알림장·콜백 왕복 시험."""

import pytest

from app import gateway
from tests.conftest import ORIGIN, PASSWORD, jpeg, login, payload_for, post_callback


def _child_id(client, name):
    return next(c["child_id"] for c in client.get("/api/public/children").json() if c["name"] == name)


# --- 가입·로그인·동의 ---
def test_signup_requires_consent_choice(client):
    body = {"login_id": "parent-jiwoo", "password": PASSWORD, "name": "지우 보호자", "child_id": _child_id(client, "지우")}
    assert client.post("/api/auth/signup", json=body, headers=ORIGIN).status_code == 422
    assert client.post("/api/auth/signup", json={**body, "password": "short"}, headers=ORIGIN).status_code == 422
    r = client.post("/api/auth/signup", json={**body, "face_share": "granted"}, headers=ORIGIN)
    assert r.status_code == 201, r.text
    assert client.post("/api/auth/signup", json={**body, "face_share": "granted"}, headers=ORIGIN).status_code == 409
    login(client, "parent-jiwoo")
    assert client.get("/api/me").json()["consent_pending"] is False


def test_login_failure_is_uniform_and_unauthenticated_is_401(client):
    assert client.get("/api/me").status_code == 401
    r1 = client.post("/api/auth/login", json={"login_id": "nobody", "password": PASSWORD}, headers=ORIGIN)
    r2 = client.post("/api/auth/login", json={"login_id": "teacher", "password": "wrong-password-1"}, headers=ORIGIN)
    assert r1.status_code == r2.status_code == 401 and r1.json() == r2.json()


def test_parent_without_consent_row_is_pending_until_decided(client):
    h = login(client, "parent-seojun")
    me = client.get("/api/me").json()
    assert me["consent_pending"] is True and me["role"] == "parent"
    assert client.get("/api/consent").json()["face_share"] is None
    assert client.get("/api/albums").status_code == 403  # 선택 전에는 서버도 내용을 막는다
    assert client.put("/api/consent", json={"face_share": "denied"}, headers=h).status_code == 200
    assert client.get("/api/me").json()["consent_pending"] is False
    assert client.get("/api/consent").json()["face_share"] == "denied"
    assert client.get("/api/albums").status_code == 200


def test_csrf_and_origin_required_on_unsafe_requests(client):
    h = login(client, "teacher")
    assert client.post("/api/albums", json={}, headers=ORIGIN).status_code == 403  # CSRF 없음
    assert client.post("/api/albums", json={}, headers={"X-CSRF-Token": h["X-CSRF-Token"]}).status_code == 403  # Origin
    assert client.post("/api/albums", json={}, headers={**h, "Origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/albums", json={}, headers=h).status_code == 201
    assert client.post("/api/albums", json={"extra": 1}, headers=h).status_code == 422  # 알 수 없는 필드


def test_teacher_only_routes_rejected_for_parents(client):
    h = login(client, "parent-haneul")
    assert client.post("/api/albums", json={}, headers=h).status_code == 403
    assert client.get("/api/class/children").status_code == 403
    assert client.post("/api/photoguard/start", json={"kind": "album", "target_id": 1}, headers=h).status_code == 403
    assert client.get("/api/photoguard/return?photoguard_session=x&photoguard_result=delivered&photoguard_state=y"
                      ).status_code == 403


def test_security_headers_and_fixed_errors(client):
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json() == {"code": "NOT_FOUND", "message": "요청을 처리할 수 없어요."}
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    assert r.headers["cache-control"] == "no-store, private" and r.headers["referrer-policy"] == "no-referrer"
    h = login(client, "teacher")
    big = client.post("/api/albums", content=b"{" + b" " * 70000 + b"}", headers={**h, "Content-Type": "application/json"})
    assert big.status_code == 413


# --- 앨범 + 게이트웨이 ---
def test_class_children_consent_mapping(client):
    login(client, "teacher")
    rows = {c["name"]: c["face_share"] for c in client.get("/api/class/children").json()}
    assert rows["하늘"] == "granted" and rows["다은"] == "denied" and rows["민준"] == "unknown"


def test_pending_slot_blocks_send_and_return_resets(client, fake_gateway):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={"title": "", "body": "소풍"}, headers=h).json()["album_id"]
    r = client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h)
    assert r.status_code == 200 and r.json()["url"].startswith("https://pg.example/#/s/") and r.json()["slot"] == 1
    call = fake_gateway[-1]
    assert call["modes"] == ["group", "individual"] and len(call["children"]) == 30 and call["class_name"] == "무지개반"
    assert {c["consent"] for c in call["children"]} == {"granted", "denied", "unknown"}
    detail = client.get(f"/api/albums/{album_id}").json()
    assert detail["title"] == "" and detail["max_photos"] == 5
    assert detail["photos"] == [{"slot": 1, "photo_id": None, "state": "pending", "mode": None, "exposed": []}]
    assert client.post(f"/api/albums/{album_id}/send", headers=h).status_code == 409
    mine = next(a for a in client.get("/api/albums").json() if a["album_id"] == album_id)
    assert mine["pending_count"] == 1 and mine["photo_count"] == 0 and mine["status"] == "draft"
    assert type(mine["pending_count"]) is int and type(mine["photo_count"]) is int  # bool(True == 1)로 직렬화되면 화면에 숫자가 빠진다
    # 취소 복귀 → 칸 비움
    r = client.get("/api/photoguard/return", params={"photoguard_session": call["session_id"],
                                                     "photoguard_result": "cancelled",
                                                     "photoguard_state": call["state"]})
    assert r.json() == {"kind": "album", "target_id": album_id, "slot": 1, "result": "cancelled", "stored": False}
    assert client.get(f"/api/albums/{album_id}").json()["photos"] == []  # 취소된 사진은 목록에서 사라진다 (빈 칸 없음)
    # nonce 불일치 → 404
    assert client.get("/api/photoguard/return", params={"photoguard_session": call["session_id"],
                                                        "photoguard_result": "delivered",
                                                        "photoguard_state": "wrong"}).status_code == 404
    assert client.post(f"/api/albums/{album_id}/send", headers=h).status_code == 200
    assert client.put(f"/api/albums/{album_id}", json={"title": "x", "body": ""}, headers=h).status_code == 409


def test_album_individual_photo_goes_only_to_that_family(client, fake_gateway):
    """앨범에서 교사가 '개별 사진'을 고르면: 콜백은 받되, 그 아이의 가족에게만 보이고 다른 가족에게는 사진·장수 모두 없다."""
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={"title": "개별"}, headers=h).json()["album_id"]
    client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h)
    call = fake_gateway[-1]
    haneul = str(_child_id(client, "하늘"))
    photo = jpeg(b"\x07")
    assert post_callback(client, payload_for(call, [haneul], "individual", photo), photo).status_code == 200
    detail = client.get(f"/api/albums/{album_id}").json()
    assert detail["photos"][0]["mode"] == "individual" and detail["photos"][0]["state"] == "stored"
    photo_id = detail["photos"][0]["photo_id"]
    assert client.post(f"/api/albums/{album_id}/send", headers=h).status_code == 200
    login(client, "parent-haneul")
    assert [p["photo_id"] for p in client.get(f"/api/albums/{album_id}").json()["photos"]] == [photo_id]
    assert client.get(f"/api/photos/{photo_id}").status_code == 200
    login(client, "parent-daeun")  # 다른 가족
    assert client.get(f"/api/albums/{album_id}").json()["photos"] == []
    assert next(a for a in client.get("/api/albums").json() if a["album_id"] == album_id)["photo_count"] == 0
    assert client.get(f"/api/photos/{photo_id}").status_code == 404
    # 알림장은 개별만: 단체 모드 콜백은 거절
    h = login(client, "teacher")
    note_id = client.post("/api/notes", json={"child_id": int(haneul), "title": "", "body": ""}, headers=h).json()["note_id"]
    client.post("/api/photoguard/start", json={"kind": "note", "target_id": note_id}, headers=h)
    call = fake_gateway[-1]
    other = jpeg(b"\x08")
    assert post_callback(client, payload_for(call, [haneul], "group", other), other).status_code == 400


def test_album_callback_end_to_end(client, fake_gateway):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={"title": "운동회"}, headers=h).json()["album_id"]
    assert client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id},
                       headers=h).json()["slot"] == 1
    call = fake_gateway[-1]
    haneul = str(_child_id(client, "하늘"))
    photo = jpeg(b"\x01")
    payload = payload_for(call, [haneul], "group", photo)
    r = post_callback(client, payload, photo)
    assert r.status_code == 200 and r.json() == {"delivery_id": call["session_id"], "status": "stored"}
    # 같은 내용 재전송 → 같은 ACK, 다른 내용 → 409
    assert post_callback(client, payload, photo).json() == r.json()
    other = jpeg(b"\x02")
    assert post_callback(client, payload_for(call, [], "group", other), other).status_code == 409
    # 복귀: 저장 확인
    ret = client.get("/api/photoguard/return", params={"photoguard_session": call["session_id"],
                                                       "photoguard_result": "delivered",
                                                       "photoguard_state": call["state"]}).json()
    assert ret["stored"] is True and ret["slot"] == 1
    slot = client.get(f"/api/albums/{album_id}").json()["photos"][0]
    assert slot["state"] == "stored" and slot["exposed"] == [{"child_id": int(haneul), "name": "하늘"}]
    photo_id = slot["photo_id"]
    # 다음 사진은 뒤에 붙는다 (2번). 보내기 전에 취소해 둔다
    r = client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h)
    assert r.json()["slot"] == 2
    assert [p["slot"] for p in client.get(f"/api/albums/{album_id}").json()["photos"]] == [1, 2]
    client.get("/api/photoguard/return", params={"photoguard_session": fake_gateway[-1]["session_id"],
                                                 "photoguard_result": "cancelled",
                                                 "photoguard_state": fake_gateway[-1]["state"]})
    assert [p["slot"] for p in client.get(f"/api/albums/{album_id}").json()["photos"]] == [1]
    # 학부모는 보내기 전에는 못 본다
    hp = login(client, "parent-haneul")
    assert client.get(f"/api/albums/{album_id}").status_code == 404
    assert client.get(f"/api/photos/{photo_id}").status_code == 404
    h = login(client, "teacher")  # 새 세션 = 새 CSRF 토큰
    assert client.post(f"/api/albums/{album_id}/send", headers=h).status_code == 200
    login(client, "parent-haneul")
    row = next(a for a in client.get("/api/albums").json() if a["album_id"] == album_id)
    assert row["photo_count"] == 1 and type(row["photo_count"]) is int and row["sent_at"] and "status" not in row
    detail = client.get(f"/api/albums/{album_id}").json()
    assert detail["photos"] == [{"photo_id": photo_id, "slot": 1, "mode": "group",
                                 "exposed": [{"child_id": int(haneul), "name": "하늘"}]}]
    img = client.get(f"/api/photos/{photo_id}")
    assert img.status_code == 200 and img.content == photo
    assert img.headers["content-type"] == "image/jpeg" and img.headers["cache-control"] == "no-store, private"
    assert img.headers["content-disposition"] == 'inline; filename="photo.jpg"'
    assert img.headers["x-content-type-options"] == "nosniff"
    # 다른 반 학부모는 못 본다
    login(client, "parent-other")
    assert client.get(f"/api/photos/{photo_id}").status_code == 404
    assert client.get(f"/api/albums/{album_id}").status_code == 404
    assert client.get("/api/albums").json() == []
    del hp


def test_callback_rejects_tampering(client, fake_gateway):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={}, headers=h).json()["album_id"]
    slot = client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h).json()["slot"]
    call = fake_gateway[-1]
    photo = jpeg(b"\x03")
    payload = payload_for(call, [], "group", photo)
    assert post_callback(client, payload, jpeg(b"\x04")).status_code == 400  # 사진 바뀜
    assert post_callback(client, payload, photo, secret="whsec_wrong").status_code == 400  # 서명
    assert post_callback(client, payload, photo, timestamp="1000000000").status_code == 400  # 시간 창
    assert post_callback(client, payload, photo, delivery_id="s_other").status_code == 400  # 헤더 ID 불일치
    assert post_callback(client, {**payload, "partner_id": "cp_else"}, photo).status_code == 400
    assert post_callback(client, {**payload, "state": "nope"}, photo).status_code == 400  # nonce
    assert post_callback(client, {**payload, "exposed_child_ids": ["9999"]}, photo).status_code == 400
    assert post_callback(client, {**payload, "mode": "individual", "exposed_child_ids": []}, photo).status_code == 400
    assert post_callback(client, {**payload, "mode": "solo"}, photo).status_code == 400
    assert client.get(f"/api/albums/{album_id}").json()["photos"][0]["state"] == "pending"
    assert post_callback(client, payload, photo).status_code == 200
    # 저장된 사진 삭제 → 파일·행 제거
    photo_id = client.get(f"/api/albums/{album_id}").json()["photos"][0]["photo_id"]
    assert client.delete(f"/api/albums/{album_id}/photos/{slot}", headers=h).status_code == 200
    assert client.get(f"/api/photos/{photo_id}").status_code == 404
    assert client.get(f"/api/albums/{album_id}").json()["photos"] == []
    assert client.delete(f"/api/albums/{album_id}/photos/{slot}", headers=h).status_code == 404


def test_album_photos_append_in_order_without_gaps_and_cap(client, fake_gateway):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={}, headers=h).json()["album_id"]
    start = lambda: client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h)  # noqa: E731
    assert [start().json()["slot"] for _ in range(3)] == [1, 2, 3]
    # 가운데(2번)를 취소하면 목록에서 빠지고, 다음 사진은 빈 번호를 재사용하지 않고 4번이 된다
    second = fake_gateway[-2]
    client.get("/api/photoguard/return", params={"photoguard_session": second["session_id"],
                                                 "photoguard_result": "failed", "photoguard_state": second["state"]})
    assert [p["slot"] for p in client.get(f"/api/albums/{album_id}").json()["photos"]] == [1, 3]
    assert start().json()["slot"] == 4
    # 늦게 온 2번 세션의 콜백은 거절된다 (취소된 세션)
    photo = jpeg(b"\x08")
    assert post_callback(client, payload_for(second, [], "group", photo), photo).status_code == 409
    # 처리 중인 사진도 한 장으로 세어 5장(1·3·4·5·6)이 차면 더 시작할 수 없다
    assert [start().json()["slot"] for _ in range(2)] == [5, 6]
    assert start().status_code == 409
    # 처리 중인 사진을 비우면(삭제) 다시 추가할 수 있고, 그 세션의 콜백도 거절된다
    last = fake_gateway[-1]
    assert client.delete(f"/api/albums/{album_id}/photos/6", headers=h).status_code == 200
    assert [p["slot"] for p in client.get(f"/api/albums/{album_id}").json()["photos"]] == [1, 3, 4, 5]
    assert post_callback(client, payload_for(last, [], "group", photo), photo).status_code == 409
    assert start().json()["slot"] == 7


# --- 팝업이 결과 없이 닫힘 → /photoguard/sync ---
@pytest.mark.parametrize("gw_state, slot_state, hint", [
    ("created", "empty", None), ("opened", "empty", None), ("processing", "pending", "처리 중"),
    ("delivered", "pending", "확인 중"), ("delivery_unknown", "pending", "확인 중"),
    ("cancelled", "empty", None), ("expired", "empty", None), ("failed", "empty", None),
])
def test_sync_maps_gateway_state(client, fake_gateway, monkeypatch, gw_state, slot_state, hint):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={}, headers=h).json()["album_id"]
    slot = client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h).json()["slot"]
    asked = []
    monkeypatch.setattr(gateway, "session_status", lambda sid: asked.append(sid) or gw_state)
    body = {"kind": "album", "target_id": album_id, "slot": slot}
    r = client.post("/api/photoguard/sync", json=body, headers=h)
    assert r.status_code == 200, r.text
    expected = {"kind": "album", "target_id": album_id, "slot": slot, "slot_state": slot_state}
    assert r.json() == ({**expected, "hint": hint} if hint else expected)
    assert asked == [fake_gateway[-1]["session_id"]]
    photos = client.get(f"/api/albums/{album_id}").json()["photos"]
    assert ([p["state"] for p in photos] == [slot_state]) if slot_state != "empty" else photos == []
    # 종결됐으면 다시 조회하지 않는다(세션 closed); 콜백도 더 받지 않는다
    if slot_state == "empty":
        assert client.post("/api/photoguard/sync", json=body, headers=h).status_code == 404  # 칸이 비어 세션 없음
        assert len(asked) == 1
        photo = jpeg(b"\x06")
        assert post_callback(client, payload_for(fake_gateway[-1], [], "group", photo), photo).status_code == 409


def test_sync_stored_note_skips_gateway_and_rejects_others(client, fake_gateway, monkeypatch):
    h = login(client, "teacher")
    seojun = _child_id(client, "서준")
    note_id = client.post("/api/notes", json={"child_id": seojun}, headers=h).json()["note_id"]
    client.post("/api/photoguard/start", json={"kind": "note", "target_id": note_id}, headers=h)
    body = {"kind": "note", "target_id": note_id}
    monkeypatch.setattr(gateway, "session_status", lambda sid: pytest.fail("저장된 세션은 조회하지 않는다"))
    photo = jpeg(b"\x07")
    assert post_callback(client, payload_for(fake_gateway[-1], [str(seojun)], "individual", photo), photo).status_code == 200
    r = client.post("/api/photoguard/sync", json=body, headers=h)
    assert r.json() == {"kind": "note", "target_id": note_id, "slot": None, "slot_state": "stored"}
    assert client.post("/api/photoguard/sync", json={**body, "target_id": 9999}, headers=h).status_code == 404
    assert client.post("/api/photoguard/sync", json=body, headers=ORIGIN).status_code == 403  # CSRF 없음
    assert client.post("/api/photoguard/sync", json=body, headers=login(client, "teacher-other")).status_code == 404
    assert client.post("/api/photoguard/sync", json=body, headers=login(client, "parent-haneul")).status_code == 403


# --- 알림장 ---
def test_note_individual_flow_and_photo_authz(client, fake_gateway):
    h = login(client, "teacher")
    seojun = _child_id(client, "서준")
    note_id = client.post("/api/notes", json={"child_id": seojun, "title": "오늘 서준이", "body": "잘 놀았어요"},
                          headers=h).json()["note_id"]
    assert client.post("/api/notes", json={"child_id": 9999}, headers=h).status_code == 404
    assert client.post("/api/photoguard/start", json={"kind": "note", "target_id": note_id}, headers=h).status_code == 200
    call = fake_gateway[-1]
    assert call["modes"] == ["individual"] and [c["id"] for c in call["children"]] == [str(seojun)]
    assert client.post(f"/api/notes/{note_id}/send", headers=h).status_code == 409  # pending
    photo = jpeg(b"\x05")
    assert post_callback(client, payload_for(call, [str(seojun)], "individual", photo), photo).status_code == 200
    detail = client.get(f"/api/notes/{note_id}").json()
    assert detail["photo_state"] == "stored" and detail["exposed"] is True and detail["status"] == "draft"
    assert client.get("/api/notes").json()[0]["created_at"]
    # 사진 삭제 → empty, 다시 받기
    assert client.delete(f"/api/notes/{note_id}/photo", headers=h).status_code == 200
    assert client.get(f"/api/photos/{detail['photo_id']}").status_code == 404
    assert client.get(f"/api/notes/{note_id}").json()["photo_state"] == "empty"
    assert client.delete(f"/api/notes/{note_id}/photo", headers=h).status_code == 404
    client.post("/api/photoguard/start", json={"kind": "note", "target_id": note_id}, headers=h)
    call = fake_gateway[-1]
    assert post_callback(client, payload_for(call, [str(seojun)], "individual", photo), photo).status_code == 200
    detail = client.get(f"/api/notes/{note_id}").json()
    photo_id = detail["photo_id"]
    assert client.post(f"/api/notes/{note_id}/send", headers=h).status_code == 200
    # 서준 학부모(동의 결정 후)만 본다
    hs = login(client, "parent-seojun")
    client.put("/api/consent", json={"face_share": "granted"}, headers=hs)
    notes = client.get("/api/notes").json()
    assert [n["note_id"] for n in notes] == [note_id] and notes[0]["has_photo"] is True
    assert notes[0]["child"] == {"child_id": seojun, "name": "서준"}
    seen = client.get(f"/api/notes/{note_id}").json()
    assert seen["sent_at"] and seen == {
        "note_id": note_id, "child": {"child_id": seojun, "name": "서준"}, "title": "오늘 서준이", "body": "잘 놀았어요",
        "sent_at": seen["sent_at"], "photo_id": photo_id, "exposed": True}
    assert client.get(f"/api/photos/{photo_id}").status_code == 200
    login(client, "parent-haneul")  # 같은 반이라도 다른 아이의 알림장 사진은 못 본다
    assert client.get(f"/api/photos/{photo_id}").status_code == 404
    assert client.get(f"/api/notes/{note_id}").status_code == 404
    assert client.get("/api/notes").json() == []


def test_public_consent_text(client):
    r = client.get("/api/public/consent").json()
    assert r["text_version"] == 1 and "얼굴" in r["text"]


def test_photo_id_must_be_uuid_hex(client):
    login(client, "teacher")
    assert client.get("/api/photos/..%2Fetc%2Fpasswd").status_code in (404, 422)
    assert client.get("/api/photos/zz").status_code == 422


def test_callback_body_limit(client):
    big = b"\x00" * (12 * 1024 * 1024 + 1)
    r = client.post("/api/photoguard/callback", content=big, headers={"Content-Type": "multipart/form-data; boundary=x"})
    assert r.status_code == 413


def test_profile_update(client):
    h = login(client, "parent-haneul")
    before = client.get("/api/me").json()
    assert before["login_id"] == "parent-haneul"
    assert client.put("/api/me", json={"name": "하늘 어머니"}, headers=h).status_code == 200
    me = client.get("/api/me").json()
    assert (me["name"], me["role"], me["login_id"]) == ("하늘 어머니", "parent", "parent-haneul")
    assert client.put("/api/me", json={"name": ""}, headers=h).status_code == 422
    assert client.put("/api/me", json={"name": "x" * 33}, headers=h).status_code == 422
    assert client.put("/api/me", json={"name": "x", "role": "teacher"}, headers=h).status_code == 422
    assert client.put("/api/me", json={"name": before["name"]}, headers=h).status_code == 200
    assert client.get("/api/me").json()["name"] == before["name"]

    ht = login(client, "teacher")
    name = client.get("/api/me").json()["name"]
    assert client.put("/api/me", json={"name": "담임 선생님"}, headers=ht).status_code == 200
    assert client.get("/api/me").json()["name"] == "담임 선생님"
    assert client.put("/api/me", json={"name": name}, headers=ht).status_code == 200


def test_reseed_keeps_existing_passwords(client):
    """SEED_PASSWORD를 바꿔 다시 시드해도 이미 있는 계정의 비밀번호는 그대로다."""
    from app import seed as seed_module
    from tests.conftest import ORIGIN, PASSWORD

    seed_module.seed("1313")
    for who in ("teacher", "parent-haneul", "parent-roha"):
        assert client.post("/api/auth/login", json={"login_id": who, "password": "1313"}, headers=ORIGIN).status_code != 200
        assert client.post("/api/auth/login", json={"login_id": who, "password": PASSWORD}, headers=ORIGIN).status_code == 200


def test_note_child_change_only_without_photo_and_empty_title_kept(client, fake_gateway):
    h = login(client, "teacher")
    seojun, haneul = _child_id(client, "서준"), _child_id(client, "하늘")
    note_id = client.post("/api/notes", json={"child_id": seojun}, headers=h).json()["note_id"]
    assert client.get(f"/api/notes/{note_id}").json()["title"] == ""
    r = client.put(f"/api/notes/{note_id}", json={"title": "", "body": "", "child_id": haneul}, headers=h)
    assert r.status_code == 200 and client.get(f"/api/notes/{note_id}").json()["child"]["child_id"] == haneul
    assert client.put(f"/api/notes/{note_id}", json={"title": "", "body": "", "child_id": 9999}, headers=h).status_code == 404
    client.post("/api/photoguard/start", json={"kind": "note", "target_id": note_id}, headers=h)
    assert [c["id"] for c in fake_gateway[-1]["children"]] == [str(haneul)]
    r = client.put(f"/api/notes/{note_id}", json={"title": "", "body": "", "child_id": seojun}, headers=h)
    assert r.status_code == 409 and client.get(f"/api/notes/{note_id}").json()["child"]["child_id"] == haneul
    assert client.put(f"/api/notes/{note_id}", json={"title": "제목", "body": ""}, headers=h).status_code == 200


def test_trace_maps_session_to_my_album(client, fake_gateway, monkeypatch):
    h = login(client, "teacher")
    album_id = client.post("/api/albums", json={"title": "소풍"}, headers=h).json()["album_id"]
    client.post("/api/photoguard/start", json={"kind": "album", "target_id": album_id}, headers=h)
    sid = fake_gateway[-1]["session_id"]
    answer = {"found": True, "session_id": sid, "state": "delivered", "mode": "group", "exposed_count": 2,
              "completed_at": "2026-11-17T01:00:00+00:00", "confidence": 0.97}
    seen = []
    monkeypatch.setattr(gateway, "trace", lambda photo, mime: seen.append(mime) or answer)
    r = client.post("/api/photoguard/trace", content=jpeg(b"\x09"), headers={**h, "Content-Type": "image/jpeg"})
    assert r.status_code == 200 and seen == ["image/jpeg"]
    assert r.json() == {"found": True, "kind": "album", "target_id": album_id, "slot": 1, "title": "소풍",
                        "mode": "group", "exposed_count": 2, "completed_at": answer["completed_at"], "confidence": 0.97}
    assert client.post("/api/photoguard/trace", content=b"not an image", headers=h).status_code == 400
    # 다른 반 교사에게는 찾지 못한 것으로
    ho = login(client, "teacher-other")
    assert client.post("/api/photoguard/trace", content=jpeg(), headers=ho).json() == {"found": False}
    # 학부모는 쓸 수 없다
    hp = login(client, "parent-haneul")
    assert client.post("/api/photoguard/trace", content=jpeg(), headers=hp).status_code == 403
    monkeypatch.setattr(gateway, "trace", lambda photo, mime: {"found": False})
    h = login(client, "teacher")
    assert client.post("/api/photoguard/trace", content=jpeg(), headers=h).json() == {"found": False}


def test_trace_body_limit(client):
    h = login(client, "teacher")
    big = b"\xff\xd8\xff" + b"\x00" * (10 * 1024 * 1024)
    assert client.post("/api/photoguard/trace", content=big, headers=h).status_code == 413

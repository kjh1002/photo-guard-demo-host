# 가상 알림장 서버 API (v1)

접두 `/api`. JSON. 오류 `{code, message}`(한국어). 세션 쿠키 `dh_session`(HttpOnly·Secure·SameSite=Lax). 상태 변경 요청(POST/PUT/DELETE)은 `X-CSRF-Token`(= `GET /api/me`의 `csrf_token`) 필수.

## 공개
- `GET /api/public/children` → `[{child_id, name}]` (가입 화면의 자녀 선택용)
- `POST /api/auth/signup` `{login_id, password, name, child_id, face_share: "granted"|"denied"}` → 201. 동의 선택 없으면 422.
- `POST /api/auth/login` `{login_id, password}` → 200 (세션 발급)
- `POST /api/photoguard/callback` — 게이트웨이 콜백(서명 검증). ACK `{delivery_id, status:"stored"}`

## 인증 공통
- `POST /api/auth/logout`
- `GET /api/me` → `{user_id, role:"teacher"|"parent", name, class_name, csrf_token, children:[{child_id,name}], consent_pending:boolean}`
  - `consent_pending=true`(학부모, 동의 기록 없음)면 화면은 차단 모달을 띄우고 `PUT /api/consent` 전까지 다른 내용을 보여주지 않는다.

## 학부모
- `GET /api/consent` → `{face_share: "granted"|"denied"|null, decided_at, text_version, text}`
- `PUT /api/consent` `{face_share}` → `{ok}` (변경은 다음 사진부터 반영)
- `GET /api/albums` → 보낸 앨범만 `[{album_id, title, created_at, sent_at, photo_count}]`
- `GET /api/albums/{id}` → `{album_id, title, body, sent_at, photos:[{photo_id, slot, exposed:[{child_id,name}]}]}`
- `GET /api/notes` → 내 아이 대상 알림장 `[{note_id, child:{child_id,name}, title, sent_at, has_photo}]`
- `GET /api/notes/{id}` → `{note_id, child, title, body, sent_at, photo_id|null, exposed:boolean}`
- `GET /api/photos/{photo_id}` → image/jpeg, `Cache-Control: no-store` (권한: 앨범 사진=같은 반 학부모·교사, 알림장 사진=그 원아의 학부모·교사)

## 교사
- `GET /api/class/children` → `[{child_id, name, face_share:"granted"|"denied"|"unknown"}]`
- 앨범(반 전체 대상, 원아 선택 없음)
  - `POST /api/albums` `{title?, body?}` → 201 `{album_id}` (status draft)
  - `GET /api/albums` → 전체 `[{album_id, title, status:"draft"|"sent", created_at, sent_at, photo_count}]`
  - `GET /api/albums/{id}` → `{..., status, photos:[{slot, photo_id|null, state:"empty"|"pending"|"stored"|"failed", exposed:[...]}]}` (slot 1..5)
  - `PUT /api/albums/{id}` `{title, body}` (draft만)
  - `DELETE /api/albums/{id}/photos/{slot}` (draft만)
  - `POST /api/albums/{id}/send` → `{ok}` (사진 0장이어도 허용, pending 슬롯이 있으면 409)
- 알림장(원아 1명 대상)
  - `POST /api/notes` `{child_id, title?, body?}` → 201 `{note_id}` (draft)
  - `GET /api/notes` → 전체, `GET /api/notes/{id}`, `PUT /api/notes/{id}`, `POST /api/notes/{id}/send`
- 게이트웨이
  - `POST /api/photoguard/start` `{kind:"album"|"note", target_id, slot?}` → `{url}`. 서버가 게이트웨이 `POST /api/v1/sessions`를 호출(앨범: `modes:["group"]`, children=반 전체(동의 상태 매핑: granted/denied/행 없음→unknown); 알림장: `modes:["individual"]`, children=[대상 원아]). `state`=무작위 nonce(서버가 세션↔대상 매핑 보관). 슬롯 상태 `pending`.
  - `GET /api/photoguard/return?photoguard_session=&photoguard_result=&photoguard_state=` → `{kind, target_id, slot, result, stored:boolean}` (stored는 콜백 수신 기록 기준)

## 콜백 처리 규칙 (연동가이드 §4)
타임스탬프 ±300초 → 서명(`v1=HMAC-SHA256(webhook_secret, ts + "." + payload_bytes)`) → `partner_id` → 헤더 `PhotoGuard-Delivery-Id == payload.delivery_id == payload.session_id` → 사진 sha256·길이 → `deliveries(partner_id, delivery_id)` UNIQUE + 내용 해시 비교(다른 내용 409) → 사진 파일 저장 + 슬롯 연결 **한 트랜잭션** → ACK.

## 시드 (`python -m app.seed` (server/ 디렉터리에서))
반 "무지개반", 교사 `teacher`(비밀번호 환경변수 `SEED_PASSWORD`), 원아 하늘·서준·다은·지우·민준, 학부모 `parent-haneul`(동의), `parent-seojun`(**미선택 → 로그인 시 모달**), `parent-daeun`(거부). 지우·민준은 학부모 미가입.

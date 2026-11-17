# 도담도담 서버 API (v1)

접두 `/api`. JSON. 오류 `{code, message}`(한국어). 세션 쿠키 `dh_session`(HttpOnly·Secure·SameSite=Lax). 상태 변경 요청(POST/PUT/DELETE)은 `X-CSRF-Token`(= `GET /api/me`의 `csrf_token`) 필수.

## 공개
- `GET /api/public/children` → `[{child_id, name}]` (가입 화면의 자녀 선택용)
- `POST /api/auth/signup` `{login_id, password, name, child_id, face_share: "granted"|"denied"}` → 201. 동의 선택 없으면 422.
- `POST /api/auth/login` `{login_id, password}` → 200 (세션 발급)
- `POST /api/photoguard/callback` — 게이트웨이 콜백(서명 검증). ACK `{delivery_id, status:"stored"}`

## 인증 공통
- `POST /api/auth/logout`
- `GET /api/me` → `{user_id, login_id, role:"teacher"|"parent", name, class_name, csrf_token, children:[{child_id,name}], consent_pending:boolean}`
  - `consent_pending=true`(학부모, 동의 기록 없음)면 화면은 차단 모달을 띄우고 `PUT /api/consent` 전까지 다른 내용을 보여주지 않는다.
- `PUT /api/me` `{name}` → `{ok}` (교사·학부모 공통. 이름 1~32자. 아이디·반·역할은 바꿀 수 없다)

## 학부모
- `GET /api/consent` → `{face_share: "granted"|"denied"|null, decided_at, text_version, text}`
- `PUT /api/consent` `{face_share}` → `{ok}` (변경은 다음 사진부터 반영)
- `GET /api/albums` → 보낸 앨범만 `[{album_id, title, created_at, sent_at, photo_count}]`
- `GET /api/albums/{id}` → `{album_id, title, body, sent_at, photos:[{photo_id, slot, exposed:[{child_id,name}]}]}` (등록순)
- `GET /api/notes` → 내 아이 대상 알림장 `[{note_id, child:{child_id,name}, title, sent_at, has_photo}]`
- `GET /api/notes/{id}` → `{note_id, child, title, body, sent_at, photo_id|null, exposed:boolean}`
- `GET /api/photos/{photo_id}` → image/jpeg, `Cache-Control: no-store` (권한: 앨범 사진=같은 반 학부모·교사, 알림장 사진=그 원아의 학부모·교사)

## 교사
- `GET /api/class/children` → `[{child_id, name, face_share:"granted"|"denied"|"unknown"}]`
- 앨범(반 전체 대상, 원아 선택 없음)
  - `POST /api/albums` `{title?, body?}` → 201 `{album_id}` (status draft)
  - `GET /api/albums` → 전체 `[{album_id, title, status:"draft"|"sent", created_at, sent_at, photo_count}]`
  - `GET /api/albums/{id}` → `{..., status, max_photos:5, photos:[{slot, photo_id|null, state:"pending"|"stored", exposed:[...]}]}`. **사진은 등록순 목록**이다: `slot`은 앨범 안 순번(1부터 증가, 비워진 번호 재사용 없음)이고 행이 있는 것만 온다. 취소·실패·삭제된 사진은 목록에서 빠지므로 빈 칸이 생기지 않는다. 화면 번호는 목록 순서로 매긴다
  - `PUT /api/albums/{id}` `{title, body}` (draft만)
  - `DELETE /api/albums/{id}/photos/{slot}` (draft만. `pending`도 지울 수 있다 → 세션 종결, 뒤늦은 콜백은 409)
  - `POST /api/albums/{id}/send` → `{ok}` (사진 0장이어도 허용, pending 사진이 있으면 409)
- 알림장(원아 1명 대상)
  - `POST /api/notes` `{child_id, title?, body?}` → 201 `{note_id}` (draft)
  - `GET /api/notes` → 전체, `GET /api/notes/{id}`, `PUT /api/notes/{id}`, `POST /api/notes/{id}/send`
- 게이트웨이
  - `POST /api/photoguard/start` `{kind:"album"|"note", target_id}` → `{url, slot}`. 앨범은 서버가 다음 순번을 정해 `pending` 행을 뒤에 붙인다 (pending 포함 5장이면 409). 서버가 게이트웨이 `POST /api/v1/sessions`를 호출(앨범: `modes:["group","individual"]` — 단체/개별은 교사가 게이트웨이 화면에서 고른다, children=반 전체(동의 상태 매핑: granted/denied/행 없음→unknown); 알림장: `modes:["individual"]`, children=[대상 원아]). 앨범의 개별 사진(`photos.mode`)은 보이는 아이의 가족에게만 보이고 장수에도 들지 않는다. 알림장은 `photo_state` `pending`(slot null).
  - `GET /api/photoguard/return?photoguard_session=&photoguard_result=&photoguard_state=` → `{kind, target_id, slot, result, stored:boolean}` (stored는 콜백 수신 기록 기준)
  - `POST /api/photoguard/trace` (교사, 본문 = JPEG·PNG 원본 ≤10MiB) → 게이트웨이 `/api/v1/trace`로 출처 조회 → `{found:false}` 또는 `{found:true, kind, target_id, slot, title, mode, exposed_count, completed_at, confidence}`. 다른 반 세션이면 `found:false`, 사진은 저장하지 않는다
  - `POST /api/photoguard/sync` `{kind, target_id, slot?}` → `{kind, target_id, slot, slot_state:"empty"|"pending"|"stored", hint?}`. 팝업이 복귀 없이 닫혔을 때, 그리고 pending 칸의 "상태 확인"에서 호출. 내 반 대상이 아니거나 칸에 세션이 없으면 404. 세션이 아직 `created`이고 콜백 기록이 없으면 게이트웨이 `GET /api/v1/sessions/{id}`(연동가이드 §5)로 상태를 읽어 `cancelled/expired/failed`→칸 비움·세션 종결, `created/opened`→**취소로 간주**(이 화면에 살아 있는 팝업이 없으므로) 칸 비움·세션 종결(뒤늦은 콜백은 409), `processing`→pending 유지 + `hint:"처리 중"`, `delivered/delivery_unknown`→pending 유지 + `hint:"확인 중"`(콜백이 곧 올 수 있음). 저장 여부는 항상 콜백 기록으로만 확정한다.

## 팝업 흐름 (PG 결제창 방식)
"사진 추가" 클릭 → 화면이 **클릭 핸들러 안에서 동기로** `window.open('', 'photoguard', 'popup,…')`을 연 뒤 `start`를 호출하고 팝업을 `url`로 보낸다(차단되면 안내 후 현재 창에서 이동). 게이트웨이는 팝업 안에서 끝나면 등록된 `return_url`로 이동하고, 복귀 화면(`/photoguard/return`)은 `GET /api/photoguard/return`으로 결과를 확인한 뒤 `BroadcastChannel('photoguard-return')`에 `{kind, target_id, slot, result, stored}`를 보내고 `window.close()`한다(닫히지 않으면 결과 화면 + "이 창을 닫아 주세요" 안내, 열어 준 창이 없으면 예전처럼 결과 화면 + 돌아가기). 본창은 방송을 받으면 앨범·알림장을 다시 읽고, 팝업이 방송 없이 닫히면(1초마다 `closed` 확인) `sync`로 칸을 맞춘다. 게이트웨이 쪽 변경은 없다.

## 콜백 처리 규칙 (연동가이드 §4)
타임스탬프 ±300초 → 서명(`v1=HMAC-SHA256(webhook_secret, ts + "." + payload_bytes)`) → `partner_id` → 헤더 `PhotoGuard-Delivery-Id == payload.delivery_id == payload.session_id` → 사진 sha256·길이 → `deliveries(partner_id, delivery_id)` UNIQUE + 내용 해시 비교(다른 내용 409) → 사진 파일 저장 + 슬롯 연결 **한 트랜잭션** → ACK.

## 시드 (`python -m app.seed` (server/ 디렉터리에서))
반 "무지개반", 교사 `teacher`(비밀번호 환경변수 `SEED_PASSWORD`(4자 이상), 학부모도 같은 비밀번호; 새로 만드는 계정에만 적용하고 이미 있는 계정의 비밀번호는 바꾸지 않음), 원아 30명 = 동의 12 · 거부 13 · 모름 5 (`seed.py`의 `ROSTER`).
학부모 login_id는 `parent-<원아 로마자>` (예: `parent-haneul`(동의), `parent-daeun`(거부)). 모름 5 = 학부모 미가입 3(지우·민준·시은) + 가입했지만 미선택 2(`parent-seojun`·`parent-roha`, **로그인 시 모달**).
여러 번 실행해도 같은 결과이며 기존 행은 건드리지 않으므로, 이미 돌린 DB에 다시 실행하면 25명이 추가된다.

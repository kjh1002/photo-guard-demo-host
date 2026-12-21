# 도담도담 (제휴사 데모)

> **공개용 사본입니다.** 원본은 대회 팀의 비공개 레포입니다. 서버 주소·클라우드 식별자는 예시 값으로 바꿨고, 커밋 내역은 메시지 표기를 통일했습니다(커밋 단위·날짜·작성자는 원본 그대로). 화면 예시 사진은 AI로 만든 가상 인물입니다.

구성: [Backend](https://github.com/kjh1002/photo-guard-be) · [Frontend](https://github.com/kjh1002/photo-guard-fe) · [제휴사 데모](https://github.com/kjh1002/photo-guard-demo-host)

## 맡은 일

37개 커밋 중 18개를 작성했습니다. 게이트웨이를 실제 제휴사처럼 불러 쓰는 서버를 만들고, 결제창처럼 팝업으로 열었다가 결과를 받아 앨범에 싣는 흐름을 붙였습니다. 화면 개편과 유출 조회 화면은 naooung이 했습니다.

---

우리반 사진지킴이 게이트웨이의 **제휴사 역할**을 하는 시연용 알림장 서비스. 교사가 앨범·알림장을 쓰며 "사진 추가"를 누르면 게이트웨이 화면(PG 결제창 방식)이 열리고, 가린 사진이 콜백으로 돌아와 앨범에 게시된다.

- `server/` FastAPI + SQLite — 계정·동의·앨범·알림장·콜백 수신
- `web/` React(Vite) — 학부모·교사 화면
- `docs/API.md` — 서버 API 명세 (server·web 공통 계약)

브랜드·로고·문구는 어떤 실제 서비스도 가져오지 않는다. 사진은 AI 생성 가상 인물만 사용한다.

## 배포 (게이트웨이와 별도 서버)

`compose.yaml` 하나로 독립 기동한다: **caddy**(TLS 자동 발급 · 정적 React `web/dist` · `/api` → demo-host) + **demo-host**(FastAPI, SQLite·사진은 `./data`).
게이트웨이 호출은 공인망으로 `https://photo-guard.cloud`, 결과는 게이트웨이가 이 서버의 `https://<SITE_ADDRESS>/api/photoguard/callback` 으로 보낸다.

1. 서버: Docker + compose 플러그인, 배포 사용자(ssh 키), `sudo -n` 으로 `mkdir`·`chown` 만 허용, `/opt/photoguard/demo`. 방화벽은 **VCN 보안 목록과 호스트 iptables 양쪽**에서 22·80·443 허용 (OCI 이미지는 iptables 가 기본 차단).
2. 게이트웨이 서버에서 제휴사 등록 (`scripts/deploy.sh` 가 명령을 안내한다) → `partner_id`·`api_key`·`webhook_secret`.
3. `/opt/photoguard/demo/.env` (chmod 600): `.env.example` 의 전 키. `SITE_ADDRESS`·`ALLOWED_ORIGIN` 은 이 서버 호스트명.
4. DNS: `SITE_ADDRESS` A 레코드 → 서버 공인 IP.
5. 레포 Actions: secrets `DEPLOY_SSH_KEY`, vars `DEPLOY_HOST`·`DEPLOY_USER`·`DEPLOY_KNOWN_HOSTS`. `main` push 마다 `server deploy scripts compose.yaml` + `web/dist` 를 rsync 하고 `scripts/deploy.sh` 를 실행한다.
6. 확인: `https://<SITE_ADDRESS>/` 200, `/api/me` 401(JSON), 교사 로그인 → 사진 추가 → 팝업 완료 → 앨범에 사진.

**Cloudflare 프록시(주황 구름)를 켤 때**
- SSL/TLS 모드 **Full (strict)**. Caddy 의 Let's Encrypt 발급은 HTTP 검증이라 프록시를 통과한다. 발급이 안 되면 Cloudflare Origin CA 인증서를 `deploy/` 에 두고 사이트 블록에 `tls /etc/caddy/origin.pem /etc/caddy/origin.key` 를 추가.
- **Rocket Loader 끄기** (Vite 모듈 스크립트를 지연시켜 화면이 깨질 수 있다).
- **Bot Fight Mode·WAF 에서 `/api/photoguard/callback` 예외**. 게이트웨이 콜백은 서버가 보내는 multipart POST 라 봇으로 분류되면 403 이 돌아가 게이트웨이가 `failed` 로 기록한다.
- 로그인 시도 제한은 접속 IP 기준인데 프록시 뒤에서는 모두 Cloudflare IP 로 보인다. 시연에는 영향 없고, 필요하면 Caddy 에서 Cloudflare 대역을 신뢰해 `CF-Connecting-IP` 를 넘기도록 바꾼다.

로컬 확인: `web` 에서 `npm ci && npm run build`, `.env` 에 `SITE_ADDRESS=demo.localhost` 와 더미 값 → `docker compose up -d --build` → `https://demo.localhost` (내부 CA, 브라우저 경고 무시).

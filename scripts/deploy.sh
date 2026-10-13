#!/bin/sh
# 서버(/opt/photoguard/demo)에서 실행되는 배포 스크립트 (GitHub Actions가 rsync 후 호출).
# .env 는 운영자가 한 번 만든다 (비밀은 레포·CI에 없다). 없거나 비어 있으면 필요한 키와 게이트웨이 등록 명령을 안내하고 중단한다.
set -eu
umask 077
cd "$(dirname "$0")/.."

missing=""
for key in DATABASE_PATH PHOTO_DIR SESSION_SECRET PHOTOGUARD_API_BASE PHOTOGUARD_PARTNER_ID PHOTOGUARD_API_KEY \
           PHOTOGUARD_WEBHOOK_SECRET ALLOWED_ORIGIN SEED_PASSWORD; do
    { [ -f .env ] && grep -q "^$key=." .env; } || missing="$missing $key"
done
if [ -n "$missing" ]; then
    cat >&2 <<MSG
$PWD/.env is missing or incomplete (see .env.example). Missing:$missing
Register the demo as a partner on the gateway and put the issued values into $PWD/.env (chmod 600):
  cd /opt/photoguard/be && docker compose run --rm --no-deps -T \\
    -e PG_CLI_URL="postgresql+psycopg://svc_cli:\$(grep ^SVC_CLI_DB_PASSWORD= .env | cut -d= -f2-)@postgres/\$(grep ^POSTGRES_DB= .env | cut -d= -f2-)" \\
    api python -m app.cli create-partner --name "가상 알림장(데모)" --env live \\
    --callback https://demo-203-0-113-38.sslip.io/api/photoguard/callback --return https://demo-203-0-113-38.sslip.io/photoguard/return
MSG
    exit 1
fi
chmod 600 .env

# 컨테이너는 uid 10001(compose user:)로 돌고 /data 에만 쓴다
sudo -n mkdir -p data/photos web/dist
sudo -n chown -R 10001:10001 data

docker compose up -d --build --remove-orphans
# 시드(반·교사·원아·학부모)는 멱등: 이미 있으면 그대로 둔다
docker compose exec -T demo-host python -m app.seed
docker image prune -f >/dev/null
docker compose ps --format '{{.Service}} {{.State}}'

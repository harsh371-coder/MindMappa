#!/usr/bin/env bash
set -euo pipefail

rand_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    python3 -c "import secrets; print(secrets.token_hex($bytes))"
  fi
}

if [ ! -f .env ]; then
  PG_PW="$(rand_hex 16)"
  APP_PW="$(rand_hex 16)"
  SESSION_SECRET="$(rand_hex 32)"
  FIELD_KEY="$(rand_hex 32)"
  MINIO_KEY="ai_$(rand_hex 8)"
  MINIO_SECRET="$(rand_hex 20)"

  cat > .env <<EOF
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:3000
DEMO_MODE=true
DEMO_CLOCK_ISO=
POSTGRES_PASSWORD=${PG_PW}
APP_DB_PASSWORD=${APP_PW}
DATABASE_URL=postgresql://ai_app:${APP_PW}@localhost:5432/academic_intelligence
DATABASE_ADMIN_URL=postgresql://postgres:${PG_PW}@localhost:5432/academic_intelligence
SESSION_SECRET=${SESSION_SECRET}
FIELD_ENCRYPTION_KEY=${FIELD_KEY}
AI_MODE=fixed
AI_MOCK_DELAY_MS=250
AI_MOCK_COST_RUPEES=0.12
AI_DAILY_LIMIT_INR=50
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_BUCKET=academic-evidence-private
STORAGE_REGION=ap-south-1
STORAGE_ACCESS_KEY=${MINIO_KEY}
STORAGE_SECRET_KEY=${MINIO_SECRET}
SCANNER_HOST=localhost
SCANNER_PORT=3310
SCANNER_MODE=mock
EOF
  echo "Generated local .env with random secrets (gitignored)."
fi

docker compose up -d --build
docker compose --profile seed run --rm seed

echo "Waiting for http://localhost:3000/health/ready ..."
for _ in $(seq 1 30); do
  if curl -fsS http://localhost:3000/health/ready >/dev/null 2>&1; then
    echo "Academic Intelligence is ready at http://localhost:3000"
    echo "Demo accounts use invented .example emails. See seed output above for temporary local passwords."
    exit 0
  fi
  sleep 2
done

echo "App did not become ready in time. Check: docker compose logs app" >&2
exit 1

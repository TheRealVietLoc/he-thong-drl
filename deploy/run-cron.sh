#!/usr/bin/env bash
# Gọi API dọn ảnh hết hạn bằng CRON_SECRET trong .env
set -euo pipefail
cd "$(dirname "$0")/.."
CRON_SECRET=$(grep -E '^CRON_SECRET=' .env | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
PORT=$(grep -E '^PORT=' .env | head -1 | cut -d= -f2- | tr -d '"' || true)
PORT=${PORT:-3000}
echo "[$(date -Is)] purge-expired-images"
curl -fsS -H "Authorization: Bearer ${CRON_SECRET}" "http://127.0.0.1:${PORT}/api/cron/purge-expired-images"
echo

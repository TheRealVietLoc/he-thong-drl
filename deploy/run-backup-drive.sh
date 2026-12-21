#!/usr/bin/env bash
# Gọi API sao lưu tự động lên Google Drive (chỉ chạy khi admin đã bật "Tự động hằng ngày")
set -euo pipefail
cd "$(dirname "$0")/.."
CRON_SECRET=$(grep -E '^CRON_SECRET=' .env | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
PORT=$(grep -E '^PORT=' .env | head -1 | cut -d= -f2- | tr -d '"' || true)
PORT=${PORT:-3000}
echo "[$(date -Is)] backup-drive"
curl -fsS --max-time 600 -H "Authorization: Bearer ${CRON_SECRET}" "http://127.0.0.1:${PORT}/api/cron/backup-drive"
echo

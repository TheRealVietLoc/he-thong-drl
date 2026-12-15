#!/usr/bin/env bash
# Sao lưu PostgreSQL (pg_dump định dạng custom), giữ 14 bản mới nhất
set -euo pipefail
cd "$(dirname "$0")/.."
DATABASE_URL=$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
mkdir -p backups
FILE="backups/drl-$(date +%Y%m%d-%H%M).dump"
pg_dump --format=custom --no-owner "$DATABASE_URL" -f "$FILE"
ls -1t backups/drl-*.dump | tail -n +15 | xargs -r rm --
echo "[$(date -Is)] backup ok: $FILE"

/**
 * Khôi phục dữ liệu từ file sao lưu (.json.gz) tải từ Google Drive hoặc nút "Tải về máy".
 *   npm run db:restore-backup -- duong/dan/drl-backup-2026-12-21_09h30.json.gz          (chỉ xem thử)
 *   npm run db:restore-backup -- duong/dan/drl-backup-2026-12-21_09h30.json.gz --yes    (ghi đè thật)
 * CẢNH BÁO: --yes XÓA toàn bộ dữ liệu hiện tại của các bảng có trong file rồi nạp lại từ file.
 * Nên chạy "deploy/backup-db.sh" trước để có đường lùi.
 */
import 'dotenv/config';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { ensureSchema, isCollectionName, pool, withTransaction } from '../db.js';
import type { BackupFile } from '../backup.js';

async function main() {
  const file = process.argv[2];
  const confirm = process.argv.includes('--yes');
  if (!file || !fs.existsSync(file)) {
    throw new Error('Cú pháp: npm run db:restore-backup -- <file.json.gz> [--yes]');
  }
  const raw = fs.readFileSync(file);
  const text = (file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8');
  const backup = JSON.parse(text) as BackupFile;
  if (backup.app !== 'actvn-diem-ren-luyen' || backup.version !== 1 || !backup.tables) {
    throw new Error('File không phải bản sao lưu của hệ thống Điểm rèn luyện.');
  }

  console.log(`Bản sao lưu lúc: ${backup.createdAt}`);
  const names = Object.keys(backup.tables).filter(isCollectionName);
  for (const name of names) console.log(`  ${name}: ${backup.tables[name].length} bản ghi`);

  if (!confirm) {
    console.log('\nChưa ghi gì. Thêm --yes để XÓA dữ liệu hiện tại và nạp lại từ file này.');
    return;
  }

  await ensureSchema();
  await withTransaction(async (client) => {
    for (const name of names) {
      await client.query(`DELETE FROM ${name}`);
      const rows = backup.tables[name];
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        await client.query(
          `INSERT INTO ${name} (id, data, updated_at)
           SELECT x.id, x.data, now() FROM jsonb_to_recordset($1::jsonb) AS x(id text, data jsonb)`,
          [JSON.stringify(chunk)]
        );
      }
    }
  });
  console.log('\nĐã khôi phục xong. Khởi động lại app: pm2 restart drl');
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

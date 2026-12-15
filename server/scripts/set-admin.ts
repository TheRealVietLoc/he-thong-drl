/**
 * Cấp quyền admin cho 1 mã sinh viên (dùng khi cài mới, chưa có admin nào).
 *   npm run db:set-admin -- CT060101
 * Hồ sơ users/<MÃ> phải tồn tại (sinh viên đã đăng nhập ít nhất 1 lần, hoặc đã được import).
 */
import 'dotenv/config';
import { getDocument, pool, putDocument } from '../db.js';

async function main() {
  const code = String(process.argv[2] || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) throw new Error('Cú pháp: npm run db:set-admin -- <MÃ_SINH_VIÊN>');
  const user = await getDocument(pool, 'users', code);
  if (!user) throw new Error(`Không tìm thấy hồ sơ users/${code}. Hãy đăng nhập web bằng tài khoản này trước.`);
  await putDocument(pool, 'users', code, {
    ...user,
    role: 'admin',
    promotedBy: 'server-script',
    updatedAt: { __ts: Date.now() },
  });
  console.log(`Đã cấp quyền admin cho ${code}.`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});

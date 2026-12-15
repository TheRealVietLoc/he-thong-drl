/**
 * Chuyển toàn bộ dữ liệu từ Firestore sang PostgreSQL (chạy 1 lần trên VPS).
 *
 *   npm run db:migrate-from-firestore            # chép thật
 *   npm run db:migrate-from-firestore -- --dry   # chỉ đếm, không ghi
 *
 * Cần trong .env: DATABASE_URL, FIREBASE_SERVICE_ACCOUNT_KEY, FIREBASE_FIRESTORE_DATABASE_ID.
 * Chạy lại nhiều lần an toàn: tài liệu trùng ID sẽ được ghi đè bằng bản mới nhất từ Firestore.
 */
import 'dotenv/config';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, ensureSchema, pool, putDocument } from '../db.js';
import { readServiceAccount } from '../auth.js';

const dryRun = process.argv.includes('--dry');

function convert(value: unknown): unknown {
  if (value instanceof Timestamp) return { __ts: value.toMillis() };
  if (value instanceof Date) return { __ts: value.getTime() };
  if (Array.isArray(value)) return value.map(convert);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = convert(v);
    }
    return out;
  }
  return value;
}

async function main() {
  const sa = readServiceAccount();
  if (!sa) throw new Error('Thiếu hoặc sai FIREBASE_SERVICE_ACCOUNT_KEY trong .env');
  const databaseId =
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    '(default)';

  const app = initializeApp({ credential: cert(sa), projectId: sa.projectId }, 'migrate');
  const firestore = getFirestore(app, databaseId);
  await ensureSchema();

  console.log(`Nguồn: project ${sa.projectId}, database ${databaseId}${dryRun ? ' (DRY RUN)' : ''}`);
  for (const name of COLLECTIONS) {
    const snap = await firestore.collection(name).get();
    let written = 0;
    if (!dryRun) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const d of snap.docs) {
          await putDocument(client, name, d.id, convert(d.data()) as Record<string, unknown>);
          written++;
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
    console.log(`  ${name.padEnd(15)} Firestore: ${String(snap.size).padStart(6)}   đã ghi: ${written}`);
  }
  await pool.end();
  console.log('Xong.');
}

main().catch(async (err) => {
  console.error('Lỗi chuyển dữ liệu:', err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});

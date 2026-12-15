/**
 * Gộp học kỳ tạm vào học kỳ thật (dùng sau khi migrate từ Firestore).
 *   npx tsx server/scripts/merge-semester.ts                 # liệt kê học kỳ + số sự kiện
 *   npx tsx server/scripts/merge-semester.ts <ID_TAM> <ID_THAT>
 * Chuyển toàn bộ sự kiện, điểm danh, phúc khảo từ học kỳ tạm sang học kỳ thật,
 * rồi xóa học kỳ tạm. Chạy trong 1 transaction: lỗi thì không thay đổi gì.
 */
import 'dotenv/config';
import { pool, withTransaction } from '../db.js';

async function list() {
  const res = await pool.query(
    `SELECT s.id, s.data->>'name' AS name, s.data->>'isCurrent' AS current,
            (SELECT count(*) FROM events e WHERE e.data->>'semesterId' = s.id) AS events
       FROM semesters s ORDER BY s.data->>'name'`
  );
  console.table(res.rows);
}

async function main() {
  const [fromId, toId] = process.argv.slice(2);
  if (!fromId || !toId) {
    await list();
    console.log('Cú pháp: npx tsx server/scripts/merge-semester.ts <ID_TAM> <ID_THAT>');
    return;
  }
  if (fromId === toId) throw new Error('Hai ID phải khác nhau.');

  const result = await withTransaction(async (c) => {
    const to = await c.query('SELECT 1 FROM semesters WHERE id = $1', [toId]);
    if (!to.rowCount) throw new Error(`Không thấy học kỳ thật: ${toId}`);
    const from = await c.query('SELECT 1 FROM semesters WHERE id = $1', [fromId]);
    if (!from.rowCount) throw new Error(`Không thấy học kỳ tạm: ${fromId}`);

    const counts: Record<string, number> = {};
    for (const table of ['events', 'participations', 'appeals']) {
      const r = await c.query(
        `UPDATE ${table}
            SET data = jsonb_set(data, '{semesterId}', to_jsonb($2::text)), updated_at = now()
          WHERE data->>'semesterId' = $1`,
        [fromId, toId]
      );
      counts[table] = r.rowCount ?? 0;
    }
    await c.query('DELETE FROM semesters WHERE id = $1', [fromId]);
    return counts;
  });

  console.log(`Đã chuyển sang học kỳ ${toId}:`, result, `và xóa học kỳ tạm ${fromId}.`);
  await list();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

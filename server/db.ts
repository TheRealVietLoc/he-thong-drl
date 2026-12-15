import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const COLLECTIONS = ['semesters', 'users', 'events', 'participations', 'appeals'] as const;
export type CollectionName = (typeof COLLECTIONS)[number];
export type DocData = Record<string, unknown>;
export type Queryable = pg.Pool | pg.PoolClient;

export function isCollectionName(value: unknown): value is CollectionName {
  return typeof value === 'string' && (COLLECTIONS as readonly string[]).includes(value);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.warn('[db] Chưa đặt DATABASE_URL, server sẽ không kết nối được PostgreSQL.');
}

export const pool = new pg.Pool({
  connectionString,
  max: Number(process.env.DATABASE_POOL_SIZE || 10),
});

export async function ensureSchema(): Promise<void> {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const sql = fs.readFileSync(path.join(dir, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

/** Chạy một hàm trong transaction; tự ROLLBACK khi lỗi. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function getDocument(
  db: Queryable,
  collection: CollectionName,
  id: string,
  forUpdate = false
): Promise<DocData | null> {
  const res = await db.query(
    `SELECT data FROM ${collection} WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [id]
  );
  return res.rowCount ? (res.rows[0].data as DocData) : null;
}

export async function putDocument(
  db: Queryable,
  collection: CollectionName,
  id: string,
  data: DocData
): Promise<void> {
  await db.query(
    `INSERT INTO ${collection} (id, data, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [id, JSON.stringify(data)]
  );
}

export async function deleteDocument(
  db: Queryable,
  collection: CollectionName,
  id: string
): Promise<void> {
  await db.query(`DELETE FROM ${collection} WHERE id = $1`, [id]);
}

export interface QueryFilter {
  field: string;
  op: '==' | 'in';
  value: unknown;
}

export interface QuerySpec {
  collection: CollectionName;
  filters: QueryFilter[];
  startAfterId?: string | null;
  limit?: number | null;
}

const FIELD_NAME_REGEX = /^[a-zA-Z0-9_]{1,64}$/;
export const MAX_QUERY_LIMIT = 5000;

export async function queryDocuments(
  db: Queryable,
  spec: QuerySpec
): Promise<Array<{ id: string; data: DocData }>> {
  const where: string[] = [];
  const params: unknown[] = [];

  for (const f of spec.filters) {
    if (!FIELD_NAME_REGEX.test(f.field)) {
      throw new Error(`Tên trường không hợp lệ: ${f.field}`);
    }
    if (f.op === '==') {
      if (typeof f.value === 'string') {
        params.push(f.value);
        where.push(`data->>'${f.field}' = $${params.length}`);
      } else {
        params.push(JSON.stringify(f.value ?? null));
        where.push(`data->'${f.field}' = $${params.length}::jsonb`);
      }
    } else if (f.op === 'in') {
      const values = Array.isArray(f.value) ? f.value.map((v) => String(v)) : [];
      params.push(values);
      where.push(`data->>'${f.field}' = ANY($${params.length}::text[])`);
    } else {
      throw new Error('Toán tử truy vấn không được hỗ trợ.');
    }
  }

  if (spec.startAfterId) {
    params.push(spec.startAfterId);
    where.push(`id > $${params.length}`);
  }

  const limit = Math.min(Math.max(Number(spec.limit) || MAX_QUERY_LIMIT, 1), MAX_QUERY_LIMIT);
  params.push(limit);

  const sql =
    `SELECT id, data FROM ${spec.collection}` +
    (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
    ` ORDER BY id COLLATE "C" LIMIT $${params.length}`;
  const res = await db.query(sql, params);
  return res.rows.map((r) => ({ id: r.id as string, data: r.data as DocData }));
}

/** Thông báo thay đổi để đẩy realtime (SSE) tới các trình duyệt đang mở. */
export interface ChangeNotice {
  collection: CollectionName;
  ids: string[];
  studentCodes: string[];
}

export const changeBus = new EventEmitter();
changeBus.setMaxListeners(0);

export function publishChanges(notices: ChangeNotice[]): void {
  const merged = new Map<CollectionName, ChangeNotice>();
  for (const n of notices) {
    const cur = merged.get(n.collection) || { collection: n.collection, ids: [], studentCodes: [] };
    cur.ids.push(...n.ids);
    cur.studentCodes.push(...n.studentCodes);
    merged.set(n.collection, cur);
  }
  for (const n of merged.values()) {
    changeBus.emit('change', {
      collection: n.collection,
      ids: Array.from(new Set(n.ids)),
      studentCodes: Array.from(new Set(n.studentCodes.filter(Boolean))),
    });
  }
}

/** Mã sinh viên gắn với tài liệu (dùng để lọc thông báo realtime). */
export function studentCodeOf(collection: CollectionName, id: string, data: DocData | null): string {
  if (collection === 'users') return id;
  const code = data && typeof data.studentCode === 'string' ? data.studentCode : '';
  return code;
}

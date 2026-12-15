/**
 * API dữ liệu thay thế Firestore SDK:
 *   POST /api/db/get     { collection, id }
 *   POST /api/db/query   { collection, filters, startAfterId, limit }
 *   POST /api/db/commit  { writes: [{ type: 'set'|'update'|'delete', collection, id, data?, merge? }] }
 *   GET  /api/db/stream  (Server-Sent Events: báo collection nào vừa thay đổi)
 * Mọi quyền đọc/ghi được kiểm tra bằng server/rules.ts (chuyển thể từ firestore.rules).
 */
import { Router, type Request, type Response } from 'express';
import {
  changeBus,
  deleteDocument,
  getDocument,
  isCollectionName,
  pool,
  publishChanges,
  putDocument,
  queryDocuments,
  studentCodeOf,
  withTransaction,
  type ChangeNotice,
  type CollectionName,
  type DocData,
  type QueryFilter,
} from '../db.js';
import { HttpError, verifyCaller } from '../auth.js';
import { canCreate, canDelete, canGet, canList, canUpdate, createRuleContext } from '../rules.js';

const MAX_WRITES_PER_COMMIT = 500;

function parseCollection(v: unknown): CollectionName {
  if (!isCollectionName(v)) throw new HttpError(400, 'Collection không hợp lệ.', 'invalid-argument');
  return v;
}

function parseId(v: unknown): string {
  if (typeof v !== 'string' || !v || v.length > 128 || v.includes('/')) {
    throw new HttpError(400, 'Document ID không hợp lệ.', 'invalid-argument');
  }
  return v;
}

/** Thay sentinel serverTimestamp() bằng thời gian máy chủ của lần commit. */
function resolveSentinels(value: unknown, now: number, depth = 0): unknown {
  if (depth > 20) throw new HttpError(400, 'Dữ liệu lồng quá sâu.', 'invalid-argument');
  if (Array.isArray(value)) return value.map((v) => resolveSentinels(v, now, depth + 1));
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.__sv === 'serverTimestamp' && Object.keys(obj).length === 1) return { __ts: now };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      out[k] = resolveSentinels(v, now, depth + 1);
    }
    return out;
  }
  return value;
}

function asDocData(v: unknown): DocData {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new HttpError(400, 'Dữ liệu tài liệu không hợp lệ.', 'invalid-argument');
  }
  return v as DocData;
}

function sendError(res: Response, err: unknown) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ ok: false, code: err.code, error: err.message });
    return;
  }
  console.error('[db-api]', err);
  res.status(500).json({ ok: false, code: 'internal', error: 'Lỗi máy chủ.' });
}

const denied = () =>
  new HttpError(403, 'Missing or insufficient permissions.', 'permission-denied');

export function createDbRouter(): Router {
  const router = Router();

  router.post('/get', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCaller(req);
      const collection = parseCollection(req.body?.collection);
      const id = parseId(req.body?.id);
      const ctx = createRuleContext(pool, caller, Date.now());
      const data = await getDocument(pool, collection, id);
      if (!(await canGet(ctx, collection, id, data))) throw denied();
      res.json({ ok: true, exists: data !== null, id, data });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/query', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCaller(req);
      const collection = parseCollection(req.body?.collection);
      const rawFilters = Array.isArray(req.body?.filters) ? req.body.filters : [];
      const filters: QueryFilter[] = rawFilters.map((f: Record<string, unknown>) => {
        if (typeof f?.field !== 'string' || (f.op !== '==' && f.op !== 'in')) {
          throw new HttpError(400, 'Điều kiện truy vấn không hợp lệ.', 'invalid-argument');
        }
        if (f.op === 'in' && (!Array.isArray(f.value) || f.value.length > 30)) {
          throw new HttpError(400, "Toán tử 'in' tối đa 30 giá trị.", 'invalid-argument');
        }
        return { field: f.field, op: f.op, value: f.value };
      });
      const ctx = createRuleContext(pool, caller, Date.now());
      if (!(await canList(ctx, collection, filters))) throw denied();
      const docs = await queryDocuments(pool, {
        collection,
        filters,
        startAfterId: typeof req.body?.startAfterId === 'string' ? req.body.startAfterId : null,
        limit: typeof req.body?.limit === 'number' ? req.body.limit : null,
      });
      res.json({ ok: true, docs });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/commit', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCaller(req);
      const writes = Array.isArray(req.body?.writes) ? req.body.writes : [];
      if (writes.length === 0 || writes.length > MAX_WRITES_PER_COMMIT) {
        throw new HttpError(400, `Mỗi lần ghi từ 1 đến ${MAX_WRITES_PER_COMMIT} thao tác.`, 'invalid-argument');
      }
      const now = Date.now();
      const notices: ChangeNotice[] = [];

      await withTransaction(async (client) => {
        const ctx = createRuleContext(client, caller, now);
        for (const w of writes) {
          const collection = parseCollection(w?.collection);
          const id = parseId(w?.id);
          const existing = await getDocument(client, collection, id, true);

          if (w.type === 'delete') {
            if (!(await canDelete(ctx, collection, id))) throw denied();
            await deleteDocument(client, collection, id);
            notices.push({ collection, ids: [id], studentCodes: [studentCodeOf(collection, id, existing)] });
            continue;
          }

          const patch = asDocData(resolveSentinels(asDocData(w.data), now));
          let next: DocData;
          if (w.type === 'set') {
            next = w.merge && existing ? { ...existing, ...patch } : patch;
          } else if (w.type === 'update') {
            if (!existing) {
              throw new HttpError(404, `No document to update: ${collection}/${id}`, 'not-found');
            }
            next = { ...existing, ...patch };
          } else {
            throw new HttpError(400, 'Loại thao tác ghi không hợp lệ.', 'invalid-argument');
          }

          const allowed = existing
            ? await canUpdate(ctx, collection, id, next, existing)
            : await canCreate(ctx, collection, id, next);
          if (!allowed) throw denied();

          await putDocument(client, collection, id, next);
          notices.push({
            collection,
            ids: [id],
            studentCodes: [studentCodeOf(collection, id, next), studentCodeOf(collection, id, existing)],
          });
        }
      });

      publishChanges(notices);
      res.json({ ok: true, commitTime: now });
    } catch (err) {
      sendError(res, err);
    }
  });

  /**
   * Kênh realtime: chỉ gửi tên collection + mã sinh viên bị ảnh hưởng,
   * trình duyệt tự gọi lại /query (vẫn qua kiểm tra quyền) để lấy dữ liệu mới.
   */
  router.get('/stream', async (req: Request, res: Response) => {
    try {
      await verifyCaller(req);
    } catch (err) {
      sendError(res, err);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    const onChange = (notice: ChangeNotice) => {
      res.write(`data: ${JSON.stringify(notice)}\n\n`);
    };
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
    changeBus.on('change', onChange);

    req.on('close', () => {
      clearInterval(heartbeat);
      changeBus.off('change', onChange);
    });
  });

  return router;
}

/**
 * Các API nghiệp vụ trước đây là Vercel Functions trong thư mục api/,
 * nay chạy trên Express và đọc/ghi PostgreSQL thay cho Firestore REST.
 * Giữ nguyên đường dẫn và định dạng phản hồi để giao diện không phải đổi.
 */
import { Router, type Request, type Response } from 'express';
import {
  destroySingleCloudinaryImage,
  extractCloudinaryPublicIdFromUrl,
  normalizeCloudinaryPublicId,
  purgeEventImagesOnCloudinary,
  resolveCloudinaryServerCredentials,
} from '../../api/_lib/cloudinaryPurge.js';
import { isStudentOwnedPublicId, parseRequestedPublicIds } from '../../api/delete-photo.js';
import { normalizeDeleteEventIds } from '../../api/admin/delete-event.js';
import { normalizeAndValidateImportStudent } from '../../api/admin/import-accounts.js';
import { verifyCronAuthorizationHeader } from '../../api/cron/purge-expired-images.js';
import {
  deleteDocument,
  getDocument,
  pool,
  publishChanges,
  putDocument,
  queryDocuments,
  withTransaction,
  type DocData,
} from '../db.js';
import { HttpError, isAdminCode, requireAdminAuth, verifyCaller } from '../auth.js';

const IMPORT_MAX_BATCH = 100;
const IMPORT_CONCURRENCY = 5;

function fail(res: Response, err: unknown, fallback: string, shape: 'ok' | 'plain' = 'ok') {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof Error ? err.message : fallback;
  if (!(err instanceof HttpError)) console.error('[app-api]', err);
  res.status(status).json(shape === 'ok' ? { ok: false, error: message } : { error: message });
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter((x): x is string => x !== null) : [];

function collectPublicIds(participations: DocData[], appeals: DocData[]): string[] {
  const unique = new Set<string>();
  const add = (value: string | null) => {
    const normalized = normalizeCloudinaryPublicId(value);
    if (normalized) unique.add(normalized);
  };
  for (const p of participations) {
    add(str(p.checkInPhotoPublicId));
    add(str(p.checkInPhotoPath));
    add(extractCloudinaryPublicIdFromUrl(str(p.checkInPhotoUrl)));
    add(str(p.checkOutPhotoPublicId));
    add(str(p.checkOutPhotoPath));
    add(extractCloudinaryPublicIdFromUrl(str(p.checkOutPhotoUrl)));
  }
  for (const a of appeals) {
    strList(a.evidencePhotoPublicIds).forEach(add);
    strList(a.evidencePhotoPaths).forEach(add);
    strList(a.evidencePhotoUrls).forEach((u) => add(extractCloudinaryPublicIdFromUrl(u)));
  }
  return Array.from(unique);
}

async function requireAdmin(req: Request) {
  const caller = await verifyCaller(req);
  if (!(await isAdminCode(pool, caller.studentCode))) {
    throw new HttpError(403, 'Yêu cầu quyền Quản trị viên.');
  }
  return caller;
}

export function createAppRouter(): Router {
  const router = Router();

  // GET /api/time — đồng hồ máy chủ cho giao diện
  router.all('/time', (req, res) => {
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) {
      res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      return;
    }
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
    });
    res.json({ serverTime: Date.now() });
  });

  // POST /api/delete-photo — xóa ảnh Cloudinary (sinh viên xóa ảnh của mình, admin xóa mọi ảnh)
  router.post('/delete-photo', async (req, res) => {
    try {
      const caller = await verifyCaller(req);
      const parsed = parseRequestedPublicIds(req.body ?? {});
      if (!parsed.ok) {
        res.status(400).json({ ok: false, error: (parsed as { error: string }).error });
        return;
      }
      const { publicIds } = parsed;
      const isSingleOwnPhoto =
        publicIds.length === 1 && isStudentOwnedPublicId(publicIds[0], caller.studentCode);
      if (!isSingleOwnPhoto && !(await isAdminCode(pool, caller.studentCode))) {
        res.status(403).json({ ok: false, error: 'Bạn không có quyền xóa ảnh này.' });
        return;
      }

      const creds = resolveCloudinaryServerCredentials();
      const results = await Promise.all(publicIds.map((id) => destroySingleCloudinaryImage(id, creds)));
      const failures = results.filter((r) => !r.ok);
      if (failures.length > 0) {
        const detail = failures.map((f) => f.error || f.result).slice(0, 3).join('; ');
        res.status(502).json({
          ok: false,
          publicId: publicIds[0],
          publicIds,
          results,
          error: `Không thể xóa ảnh trên máy chủ lưu trữ (${detail}).`,
        });
        return;
      }
      res.json({ ok: true, publicId: publicIds[0], publicIds, result: results[0]?.result || 'ok', results });
    } catch (err) {
      fail(res, err, 'Lỗi máy chủ khi xóa ảnh.');
    }
  });

  // POST /api/admin/delete-event — xóa sự kiện + điểm danh + phúc khảo + ảnh
  router.post('/admin/delete-event', async (req, res) => {
    try {
      await requireAdmin(req);
      const parsed = normalizeDeleteEventIds(req.body ?? {});
      if (!parsed.ok) {
        res.status(400).json({ ok: false, error: (parsed as { error: string }).error });
        return;
      }
      const { eventIds } = parsed;
      const partIds: string[] = [];
      const appealIds: string[] = [];
      const studentCodes: string[] = [];
      let deletedImages = 0;

      for (const eventId of eventIds) {
        const filters = [{ field: 'eventId', op: '==' as const, value: eventId }];
        const [parts, appeals] = await Promise.all([
          queryDocuments(pool, { collection: 'participations', filters }),
          queryDocuments(pool, { collection: 'appeals', filters }),
        ]);
        parts.forEach((p) => {
          partIds.push(p.id);
          studentCodes.push(String(p.data.studentCode || ''));
        });
        appeals.forEach((a) => appealIds.push(a.id));
        const publicIds = collectPublicIds(parts.map((p) => p.data), appeals.map((a) => a.data));
        const summary = await purgeEventImagesOnCloudinary(eventId, publicIds);
        deletedImages += summary.totalDeleted;
      }

      await withTransaction(async (client) => {
        for (const id of partIds) await deleteDocument(client, 'participations', id);
        for (const id of appealIds) await deleteDocument(client, 'appeals', id);
        for (const id of eventIds) await deleteDocument(client, 'events', id);
      });

      publishChanges([
        { collection: 'participations', ids: partIds, studentCodes },
        { collection: 'appeals', ids: appealIds, studentCodes },
        { collection: 'events', ids: eventIds, studentCodes: [] },
      ]);

      res.json({
        ok: true,
        deletedEvents: eventIds.length,
        deletedParticipations: partIds.length,
        deletedAppeals: appealIds.length,
        deletedImages,
      });
    } catch (err) {
      fail(res, err, 'Lỗi máy chủ khi xóa sự kiện.');
    }
  });

  // POST /api/admin/import-accounts — tạo tài khoản Firebase Auth + hồ sơ users
  router.post('/admin/import-accounts', async (req, res) => {
    try {
      await requireAdmin(req);
      const adminAuth = requireAdminAuth();
      const students = req.body?.students;
      if (!Array.isArray(students) || students.length === 0) {
        res.status(400).json({ error: 'Danh sách sinh viên trống.' });
        return;
      }
      if (students.length > IMPORT_MAX_BATCH) {
        res.status(400).json({ error: `Mỗi lô tối đa ${IMPORT_MAX_BATCH} sinh viên.` });
        return;
      }

      let created = 0;
      let updated = 0;
      let skipped = 0;
      const errors: Array<{ studentCode: string; reason: string }> = [];
      const changedCodes: string[] = [];
      let cursor = 0;

      const processOne = async (raw: unknown) => {
        const validated = normalizeAndValidateImportStudent(raw as never);
        if (!validated.ok) {
          errors.push((validated as { ok: false; error: { studentCode: string; reason: string } }).error);
          return;
        }
        const { studentCodeUpper, email, defaultPassword, fullName, className } = validated.data;
        try {
          const existing = await getDocument(pool, 'users', studentCodeUpper);
          if (existing?.role === 'admin') {
            skipped++;
            return;
          }

          let uid: string;
          let isNew = false;
          try {
            const user = await adminAuth.getUserByEmail(email);
            uid = user.uid;
            if (!user.emailVerified) await adminAuth.updateUser(uid, { emailVerified: true });
          } catch (lookupErr: unknown) {
            if ((lookupErr as { code?: string })?.code !== 'auth/user-not-found') throw lookupErr;
            const user = await adminAuth.createUser({
              email,
              password: defaultPassword,
              displayName: fullName,
              emailVerified: true,
            });
            uid = user.uid;
            isNew = true;
          }

          await putDocument(pool, 'users', studentCodeUpper, {
            uid,
            email,
            fullName,
            className,
            role: 'student',
            promotedBy: null,
            updatedAt: { __ts: Date.now() },
          });
          changedCodes.push(studentCodeUpper);
          if (isNew) created++;
          else updated++;
        } catch (itemErr: unknown) {
          errors.push({
            studentCode: studentCodeUpper,
            reason: itemErr instanceof Error ? itemErr.message : 'Lỗi xử lý tài khoản.',
          });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(IMPORT_CONCURRENCY, students.length) }, async () => {
          while (cursor < students.length) {
            const idx = cursor++;
            await processOne(students[idx]);
          }
        })
      );

      publishChanges([{ collection: 'users', ids: changedCodes, studentCodes: changedCodes }]);
      res.json({ created, updated, skipped, failed: errors.length, errors });
    } catch (err) {
      fail(res, err, 'Lỗi máy chủ khi nạp tài khoản.', 'plain');
    }
  });

  // GET|POST /api/cron/purge-expired-images — dọn ảnh sự kiện đã quá hạn lưu (gọi bằng crontab)
  router.all('/cron/purge-expired-images', async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'POST') {
        res.status(405).json({ ok: false, error: 'Method Not Allowed.' });
        return;
      }
      if (!verifyCronAuthorizationHeader(req.headers.authorization, process.env.CRON_SECRET)) {
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
      }

      const now = Date.now();
      const expired = await pool.query(
        `SELECT id FROM events
          WHERE jsonb_typeof(data->'imagesExpireAt') = 'object'
            AND (data->'imagesExpireAt'->>'__ts')::bigint <= $1
            AND (data->'imagesPurgedAt' IS NULL OR jsonb_typeof(data->'imagesPurgedAt') = 'null')`,
        [now]
      );

      let purgedEvents = 0;
      let deletedImages = 0;
      const errors: Array<{ eventId: string; error: string }> = [];

      for (const row of expired.rows as Array<{ id: string }>) {
        const eventId = row.id;
        try {
          const filters = [{ field: 'eventId', op: '==' as const, value: eventId }];
          const [parts, appeals] = await Promise.all([
            queryDocuments(pool, { collection: 'participations', filters }),
            queryDocuments(pool, { collection: 'appeals', filters }),
          ]);
          const publicIds = collectPublicIds(parts.map((p) => p.data), appeals.map((a) => a.data));
          const summary = await purgeEventImagesOnCloudinary(eventId, publicIds);
          deletedImages += summary.totalDeleted;

          const studentCodes: string[] = [];
          await withTransaction(async (client) => {
            for (const p of parts) {
              const next = {
                ...p.data,
                checkInPhotoUrl: null,
                checkInPhotoPublicId: null,
                checkInPhotoPath: null,
                checkOutPhotoUrl: null,
                checkOutPhotoPublicId: null,
                checkOutPhotoPath: null,
              };
              await putDocument(client, 'participations', p.id, next);
              studentCodes.push(String(p.data.studentCode || ''));
            }
            for (const a of appeals) {
              await putDocument(client, 'appeals', a.id, {
                ...a.data,
                evidencePhotoUrls: [],
                evidencePhotoPublicIds: [],
                evidencePhotoPaths: [],
              });
            }
            const ev = await getDocument(client, 'events', eventId, true);
            if (ev) await putDocument(client, 'events', eventId, { ...ev, imagesPurgedAt: { __ts: Date.now() } });
          });

          publishChanges([
            { collection: 'participations', ids: parts.map((p) => p.id), studentCodes },
            { collection: 'appeals', ids: appeals.map((a) => a.id), studentCodes },
            { collection: 'events', ids: [eventId], studentCodes: [] },
          ]);
          purgedEvents++;
        } catch (eventErr: unknown) {
          errors.push({
            eventId,
            error: eventErr instanceof Error ? eventErr.message : 'Lỗi không xác định khi dọn ảnh.',
          });
        }
      }

      res.json({ ok: errors.length === 0, purgedEvents, deletedImages, errors });
    } catch (err) {
      fail(res, err, 'Lỗi máy chủ khi chạy Cron dọn ảnh.');
    }
  });

  return router;
}

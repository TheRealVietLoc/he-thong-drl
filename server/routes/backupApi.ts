/**
 * API sao lưu dữ liệu lên Google Drive (chỉ Quản trị viên):
 *   GET  /api/admin/backup/status            trạng thái kết nối + danh sách bản sao lưu trên Drive
 *   POST /api/admin/backup/drive/auth-url    lấy link đăng nhập Google để kết nối
 *   GET  /api/admin/backup/drive/callback    Google chuyển về sau khi cấp quyền
 *   POST /api/admin/backup/drive/disconnect  ngắt kết nối
 *   POST /api/admin/backup/run               sao lưu ngay lên Drive
 *   POST /api/admin/backup/auto              bật/tắt sao lưu tự động hằng ngày { enabled }
 *   GET  /api/admin/backup/download          tải bản sao lưu về máy (không cần Drive)
 *   GET|POST /api/cron/backup-drive          crontab gọi (CRON_SECRET) để sao lưu tự động
 */
import { Router, type Request, type Response } from 'express';
import { verifyCronAuthorizationHeader } from '../../api/cron/purge-expired-images.js';
import { pool } from '../db.js';
import { HttpError, isAdminCode, verifyCaller } from '../auth.js';
import {
  buildAuthUrl,
  completeOAuth,
  createBackupBuffer,
  disconnectDrive,
  getBackupStatus,
  isAutoDailyEnabled,
  runDriveBackup,
  setAutoDaily,
  verifyState,
} from '../backup.js';

async function requireAdmin(req: Request) {
  const caller = await verifyCaller(req);
  if (!(await isAdminCode(pool, caller.studentCode))) {
    throw new HttpError(403, 'Yêu cầu quyền Quản trị viên.');
  }
  return caller;
}

function fail(res: Response, err: unknown, fallback: string) {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof Error ? err.message : fallback;
  if (!(err instanceof HttpError)) console.error('[backup-api]', err);
  res.status(status).json({ ok: false, error: message });
}

export function createBackupRouter(): Router {
  const router = Router();

  router.get('/admin/backup/status', async (req, res) => {
    try {
      await requireAdmin(req);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, ...(await getBackupStatus()) });
    } catch (err) {
      fail(res, err, 'Không đọc được trạng thái sao lưu.');
    }
  });

  router.post('/admin/backup/drive/auth-url', async (req, res) => {
    try {
      const caller = await requireAdmin(req);
      res.json({ ok: true, url: buildAuthUrl(caller.studentCode) });
    } catch (err) {
      fail(res, err, 'Không tạo được liên kết kết nối Google.');
    }
  });

  router.get('/admin/backup/drive/callback', async (req, res) => {
    const back = (status: string, message?: string) => {
      const params = new URLSearchParams({ driveBackup: status });
      if (message) params.set('message', message.slice(0, 300));
      res.redirect(302, `/?${params}`);
    };
    try {
      if (typeof req.query.error === 'string') {
        back('error', req.query.error === 'access_denied' ? 'Bạn đã hủy cấp quyền Google Drive.' : req.query.error);
        return;
      }
      const studentCode = verifyState(String(req.query.state || ''));
      if (!(await isAdminCode(pool, studentCode))) throw new HttpError(403, 'Yêu cầu quyền Quản trị viên.');
      const code = String(req.query.code || '');
      if (!code) throw new HttpError(400, 'Thiếu mã xác nhận từ Google.');
      await completeOAuth(code, studentCode);
      back('connected');
    } catch (err) {
      if (!(err instanceof HttpError)) console.error('[backup-api] callback', err);
      back('error', err instanceof Error ? err.message : 'Kết nối Google Drive thất bại.');
    }
  });

  router.post('/admin/backup/drive/disconnect', async (req, res) => {
    try {
      await requireAdmin(req);
      await disconnectDrive();
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'Không ngắt kết nối được.');
    }
  });

  router.post('/admin/backup/run', async (req, res) => {
    try {
      const caller = await requireAdmin(req);
      const result = await runDriveBackup('manual', caller.studentCode);
      res.json({ ...result, ok: true });
    } catch (err) {
      fail(res, err, 'Sao lưu thất bại.');
    }
  });

  router.post('/admin/backup/auto', async (req, res) => {
    try {
      await requireAdmin(req);
      await setAutoDaily(req.body?.enabled === true);
      res.json({ ok: true, autoDaily: req.body?.enabled === true });
    } catch (err) {
      fail(res, err, 'Không lưu được cài đặt.');
    }
  });

  router.get('/admin/backup/download', async (req, res) => {
    try {
      await requireAdmin(req);
      const { buffer, fileName } = await createBackupBuffer();
      res.set({
        'Content-Type': 'application/gzip',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      });
      res.send(buffer);
    } catch (err) {
      fail(res, err, 'Không tạo được bản sao lưu.');
    }
  });

  router.all('/cron/backup-drive', async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'POST') {
        res.status(405).json({ ok: false, error: 'Method Not Allowed.' });
        return;
      }
      if (!verifyCronAuthorizationHeader(req.headers.authorization, process.env.CRON_SECRET)) {
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
      }
      if (!(await isAutoDailyEnabled())) {
        res.json({ ok: true, skipped: 'Sao lưu tự động đang tắt hoặc chưa kết nối Drive.' });
        return;
      }
      const result = await runDriveBackup('auto');
      res.json({ ok: true, fileName: result.fileName, size: result.size, pruned: result.pruned });
    } catch (err) {
      fail(res, err, 'Sao lưu tự động thất bại.');
    }
  });

  return router;
}

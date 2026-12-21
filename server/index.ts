/**
 * Máy chủ production cho VPS:
 *  - /api/db/*  : API dữ liệu PostgreSQL (thay Firestore)
 *  - /api/*     : các API nghiệp vụ (xóa ảnh, xóa sự kiện, nạp tài khoản, cron, đồng hồ, sao lưu Drive)
 *  - còn lại    : giao diện React đã build trong dist/
 * Chạy: npm run start (PM2 dùng deploy/ecosystem.config.cjs)
 */
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ensureSchema, pool } from './db.js';
import { createDbRouter } from './routes/dbApi.js';
import { createAppRouter } from './routes/appApi.js';
import { createBackupRouter } from './routes/backupApi.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

app.use('/api', express.json({ limit: '1mb' }));
app.use('/api/db', createDbRouter());
app.use('/api', createAppRouter());
app.use('/api', createBackupRouter());
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: 'Not Found' }));

if (fs.existsSync(distDir)) {
  app.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '365d', fallthrough: true })
  );
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get('*', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  console.warn('[server] Chưa có thư mục dist/. Hãy chạy "npm run build" trước.');
}

await ensureSchema();
app.listen(port, host, () => {
  console.log(`[server] Đang chạy tại http://${host}:${port}`);
});

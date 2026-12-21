/**
 * Sao lưu dữ liệu PostgreSQL lên Google Drive.
 *
 * - Bản sao lưu là 1 file JSON nén gzip chứa toàn bộ các bảng dữ liệu
 *   (semesters, users, events, participations, appeals). Khôi phục bằng
 *   "npm run db:restore-backup -- <file>".
 * - Đăng nhập Google bằng OAuth (quyền drive.file: app chỉ thấy file do chính nó tạo).
 *   Refresh token lưu trong bảng app_settings, trình duyệt không đọc được.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { COLLECTIONS, pool } from './db.js';
import { HttpError } from './auth.js';

const gzip = promisify(zlib.gzip);

const SETTINGS_ID = 'drive_backup';
const FOLDER_NAME = 'DRL - Sao lưu dữ liệu';
const FILE_PREFIX = 'drl-backup-';
const OAUTH_SCOPES = ['https://www.googleapis.com/auth/drive.file', 'openid', 'email'];
const STATE_TTL_MS = 10 * 60 * 1000;

export interface BackupRunInfo {
  at: number;
  ok: boolean;
  trigger: 'manual' | 'auto';
  by?: string;
  fileName?: string;
  fileId?: string;
  size?: number;
  counts?: Record<string, number>;
  error?: string;
}

interface DriveSettings {
  refreshToken?: string | null;
  email?: string | null;
  connectedBy?: string | null;
  connectedAt?: number | null;
  folderId?: string | null;
  autoDaily?: boolean;
  lastRun?: BackupRunInfo | null;
}

export interface DriveFileInfo {
  id: string;
  name: string;
  size: number;
  createdTime: string;
  webViewLink?: string;
}

/* ----------------------------- Cấu hình ----------------------------- */

function oauthConfig() {
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  const baseUrl = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!clientId || !clientSecret || !baseUrl) return null;
  return { clientId, clientSecret, redirectUri: `${baseUrl}/api/admin/backup/drive/callback` };
}

export function isDriveConfigured(): boolean {
  return oauthConfig() !== null;
}

function requireConfig() {
  const cfg = oauthConfig();
  if (!cfg) {
    throw new HttpError(
      500,
      'Máy chủ chưa cấu hình GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET và PUBLIC_BASE_URL trong .env.'
    );
  }
  return cfg;
}

export function keepCount(): number {
  const n = Number(process.env.BACKUP_KEEP || 30);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 30;
}

/* --------------------------- Lưu cấu hình --------------------------- */

async function readSettings(): Promise<DriveSettings> {
  const res = await pool.query('SELECT data FROM app_settings WHERE id = $1', [SETTINGS_ID]);
  return res.rowCount ? (res.rows[0].data as DriveSettings) : {};
}

async function patchSettings(patch: Partial<DriveSettings>): Promise<DriveSettings> {
  const res = await pool.query(
    `INSERT INTO app_settings (id, data, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = app_settings.data || EXCLUDED.data, updated_at = now()
     RETURNING data`,
    [SETTINGS_ID, JSON.stringify(patch)]
  );
  return res.rows[0].data as DriveSettings;
}

/* ---------------------- OAuth (kết nối tài khoản) ---------------------- */

function sign(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function buildAuthUrl(studentCode: string): string {
  const cfg = requireConfig();
  const payload = Buffer.from(
    JSON.stringify({ c: studentCode, e: Date.now() + STATE_TTL_MS, n: crypto.randomBytes(8).toString('hex') })
  ).toString('base64url');
  const state = `${payload}.${sign(payload, cfg.clientSecret)}`;
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** Kiểm tra state ký bằng HMAC, trả về mã admin đã bấm "Kết nối". */
export function verifyState(state: string): string {
  const cfg = requireConfig();
  const [payload, mac] = String(state || '').split('.');
  if (!payload || !mac) throw new HttpError(400, 'Thiếu tham số state.');
  const expected = sign(payload, cfg.clientSecret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(400, 'Tham số state không hợp lệ.');
  }
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { c?: string; e?: number };
  if (!parsed.c || !parsed.e || parsed.e < Date.now()) {
    throw new HttpError(400, 'Liên kết kết nối đã hết hạn, hãy bấm Kết nối lại.');
  }
  return parsed.c;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) {
    const err = new HttpError(502, `Google từ chối: ${data.error_description || data.error || res.status}`);
    (err as HttpError & { googleError?: string }).googleError = data.error;
    throw err;
  }
  return data;
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.email === 'string' ? payload.email : null;
  } catch {
    return null;
  }
}

export async function completeOAuth(code: string, studentCode: string): Promise<void> {
  const cfg = requireConfig();
  const data = await tokenRequest({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: 'authorization_code',
  });
  if (!data.refresh_token) {
    throw new HttpError(502, 'Google không trả refresh token. Hãy gỡ quyền app trong tài khoản Google rồi kết nối lại.');
  }
  const prev = await readSettings();
  const email = emailFromIdToken(data.id_token);
  await patchSettings({
    refreshToken: data.refresh_token,
    email,
    connectedBy: studentCode,
    connectedAt: Date.now(),
    // đổi sang tài khoản Google khác thì thư mục cũ không còn truy cập được
    folderId: prev.email && prev.email === email ? prev.folderId ?? null : null,
  });
}

export async function disconnectDrive(): Promise<void> {
  const s = await readSettings();
  if (s.refreshToken) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.refreshToken)}`, {
      method: 'POST',
    }).catch(() => undefined);
  }
  await patchSettings({ refreshToken: null, email: null, connectedBy: null, connectedAt: null, folderId: null });
}

async function getAccessToken(s: DriveSettings): Promise<string> {
  const cfg = requireConfig();
  if (!s.refreshToken) throw new HttpError(400, 'Chưa kết nối Google Drive.');
  try {
    const data = await tokenRequest({
      refresh_token: s.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: 'refresh_token',
    });
    return data.access_token;
  } catch (err) {
    if ((err as { googleError?: string }).googleError === 'invalid_grant') {
      await patchSettings({ refreshToken: null });
      throw new HttpError(
        400,
        'Quyền truy cập Google Drive đã hết hạn hoặc bị thu hồi. Hãy bấm "Kết nối Google Drive" lại.'
      );
    }
    throw err;
  }
}

/* ---------------------------- Drive API ---------------------------- */

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => '');
    let msg = text;
    try {
      msg = JSON.parse(text)?.error?.message || text;
    } catch {
      /* giữ nguyên */
    }
    throw new HttpError(502, `Google Drive lỗi ${res.status}: ${msg.slice(0, 300)}`);
  }
  return res;
}

async function ensureFolder(token: string, s: DriveSettings): Promise<string> {
  if (s.folderId) {
    const res = await driveFetch(
      token,
      `https://www.googleapis.com/drive/v3/files/${s.folderId}?fields=id,trashed`
    );
    if (res.ok) {
      const f = (await res.json()) as { trashed?: boolean };
      if (!f.trashed) return s.folderId;
    }
  }
  const res = await driveFetch(token, 'https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  });
  const folder = (await res.json()) as { id: string };
  await patchSettings({ folderId: folder.id });
  return folder.id;
}

async function listBackupFiles(token: string, folderId: string, pageSize = 100): Promise<DriveFileInfo[]> {
  const q = `'${folderId}' in parents and trashed = false and name contains '${FILE_PREFIX}'`;
  const params = new URLSearchParams({
    q,
    orderBy: 'createdTime desc',
    pageSize: String(pageSize),
    fields: 'files(id,name,size,createdTime,webViewLink)',
  });
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files?${params}`);
  const data = (await res.json()) as { files?: Array<DriveFileInfo & { size?: string }> };
  return (data.files || []).map((f) => ({ ...f, size: Number(f.size || 0) }));
}

async function uploadFile(token: string, folderId: string, name: string, body: Buffer): Promise<DriveFileInfo> {
  // Resumable upload: không giới hạn 5 MB như multipart.
  const init = await driveFetch(
    token,
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,createdTime,webViewLink',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/gzip',
        'X-Upload-Content-Length': String(body.length),
      },
      body: JSON.stringify({ name, parents: [folderId], mimeType: 'application/gzip' }),
    }
  );
  const location = init.headers.get('location');
  if (!location) throw new HttpError(502, 'Google Drive không trả địa chỉ tải lên.');
  const put = await fetch(location, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(body.length) },
    body: new Uint8Array(body),
  });
  if (!put.ok) {
    throw new HttpError(502, `Tải file lên Google Drive thất bại (${put.status}).`);
  }
  const f = (await put.json()) as DriveFileInfo & { size?: string };
  return { ...f, size: Number(f.size || body.length) };
}

async function pruneOldBackups(token: string, folderId: string): Promise<number> {
  const files = await listBackupFiles(token, folderId, 200);
  const extra = files.slice(keepCount());
  for (const f of extra) {
    await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${f.id}`, { method: 'DELETE' }).catch(
      (e) => console.warn('[backup] Không xóa được bản cũ', f.name, e)
    );
  }
  return extra.length;
}

/* --------------------------- Tạo bản sao lưu --------------------------- */

export interface BackupFile {
  version: 1;
  app: 'actvn-diem-ren-luyen';
  createdAt: string;
  tables: Record<string, Array<{ id: string; data: unknown }>>;
}

export async function createBackupBuffer(): Promise<{
  buffer: Buffer;
  fileName: string;
  counts: Record<string, number>;
}> {
  const client = await pool.connect();
  const tables: BackupFile['tables'] = {};
  const counts: Record<string, number> = {};
  try {
    // Một snapshot nhất quán cho mọi bảng
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const name of COLLECTIONS) {
      const res = await client.query(`SELECT id, data FROM ${name} ORDER BY id COLLATE "C"`);
      tables[name] = res.rows as Array<{ id: string; data: unknown }>;
      counts[name] = res.rowCount ?? 0;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  const now = new Date();
  const payload: BackupFile = { version: 1, app: 'actvn-diem-ren-luyen', createdAt: now.toISOString(), tables };
  const buffer = await gzip(Buffer.from(JSON.stringify(payload), 'utf8'));
  // Tên file theo giờ Việt Nam (UTC+7)
  const vn = new Date(now.getTime() + 7 * 3600 * 1000).toISOString();
  const stamp = `${vn.slice(0, 10)}_${vn.slice(11, 13)}h${vn.slice(14, 16)}`;
  return { buffer, fileName: `${FILE_PREFIX}${stamp}.json.gz`, counts };
}

let running = false;

export async function runDriveBackup(trigger: 'manual' | 'auto', by?: string) {
  if (running) throw new HttpError(409, 'Đang có một lượt sao lưu chạy, hãy đợi xong.');
  running = true;
  const started = Date.now();
  try {
    const s = await readSettings();
    const token = await getAccessToken(s);
    const folderId = await ensureFolder(token, s);
    const { buffer, fileName, counts } = await createBackupBuffer();
    const file = await uploadFile(token, folderId, fileName, buffer);
    const pruned = await pruneOldBackups(token, folderId);
    const info: BackupRunInfo = {
      at: started,
      ok: true,
      trigger,
      by,
      fileName: file.name,
      fileId: file.id,
      size: file.size,
      counts,
    };
    await patchSettings({ lastRun: info });
    return { ...info, pruned, file };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định.';
    await patchSettings({ lastRun: { at: started, ok: false, trigger, by, error: message } }).catch(() => undefined);
    throw err;
  } finally {
    running = false;
  }
}

export async function setAutoDaily(enabled: boolean): Promise<void> {
  await patchSettings({ autoDaily: enabled });
}

export async function isAutoDailyEnabled(): Promise<boolean> {
  const s = await readSettings();
  return Boolean(s.autoDaily && s.refreshToken);
}

export async function getBackupStatus() {
  const s = await readSettings();
  const configured = isDriveConfigured();
  const connected = configured && Boolean(s.refreshToken);
  let files: DriveFileInfo[] = [];
  let filesError: string | null = null;
  let folderUrl: string | null = null;
  if (connected) {
    try {
      const token = await getAccessToken(s);
      if (s.folderId) {
        files = await listBackupFiles(token, s.folderId, 20);
        folderUrl = `https://drive.google.com/drive/folders/${s.folderId}`;
      }
    } catch (err) {
      filesError = err instanceof Error ? err.message : 'Không đọc được danh sách trên Drive.';
    }
  }
  return {
    configured,
    connected: configured && Boolean((await readSettings()).refreshToken),
    email: s.email ?? null,
    connectedBy: s.connectedBy ?? null,
    connectedAt: s.connectedAt ?? null,
    autoDaily: Boolean(s.autoDaily),
    keep: keepCount(),
    lastRun: s.lastRun ?? null,
    running,
    folderUrl,
    files,
    filesError,
  };
}

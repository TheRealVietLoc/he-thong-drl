import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const FIRESTORE_DATABASE_ID =
  'ai-studio-actvnqunlskinimr-4a0743d9-29fa-4f1f-a015-7b79c3c85831';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/identitytoolkit',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

const STUDENT_CODE_REGEX = /^[A-Z0-9_-]{2,32}$/;
const ACTVN_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@actvn\.edu\.vn$/i;
const MAX_BATCH_SIZE = 100;
const MAX_BODY_BYTES = 512 * 1024;
const WORKER_CONCURRENCY = 5;

export interface ServiceAccountCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
  method?: string;
  headers: IncomingMessage['headers'];
}

export interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (payload: unknown) => void;
}

export interface RawImportStudentInput {
  studentCode?: unknown;
  fullName?: unknown;
  className?: unknown;
}

export interface NormalizedImportStudent {
  studentCodeUpper: string;
  prefixLower: string;
  email: string;
  defaultPassword: string;
  fullName: string;
  className: string;
}

export interface ImportAccountErrorItem {
  studentCode: string;
  reason: string;
}

interface CachedAccessToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.trim().match(/^Bearer\s+([^\s]+)$/);
  if (!match || !match[1] || match[1].trim().length < 10) return null;
  return match[1].trim();
}

export function parseServiceAccountJson(raw: string | undefined): ServiceAccountCredentials {
  if (!raw || !raw.trim()) {
    throw new Error('Thiếu biến môi trường FIREBASE_SERVICE_ACCOUNT_KEY.');
  }

  let candidate = raw.trim();
  if (
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('"') && candidate.endsWith('"'))
  ) {
    const unwrapped = candidate.slice(1, -1).trim();
    if (unwrapped.startsWith('{') && unwrapped.endsWith('}')) {
      candidate = unwrapped;
    }
  }

  let parsed: Record<string, unknown>;
  try {
    const firstPass = JSON.parse(candidate) as unknown;
    if (typeof firstPass === 'string') {
      parsed = JSON.parse(firstPass) as Record<string, unknown>;
    } else if (firstPass && typeof firstPass === 'object' && !Array.isArray(firstPass)) {
      parsed = firstPass as Record<string, unknown>;
    } else {
      throw new Error('Invalid JSON object');
    }
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY không phải JSON hợp lệ.');
  }

  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKey = rawPrivateKey
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY thiếu project_id, client_email hoặc private_key.');
  }

  return {
    projectId,
    clientEmail,
    privateKey,
  };
}

export function createServiceAccountJwt(
  serviceAccount: ServiceAccountCredentials,
  nowMs: number = Date.now()
): string {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;

  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString(
    'base64url'
  );
  const payloadB64 = Buffer.from(
    JSON.stringify({
      iss: serviceAccount.clientEmail,
      scope: GOOGLE_OAUTH_SCOPES,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      iat,
      exp,
    }),
    'utf8'
  ).toString('base64url');

  const signingInput = `${headerB64}.${payloadB64}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signatureB64 = signer.sign(serviceAccount.privateKey).toString('base64url');

  return `${signingInput}.${signatureB64}`;
}

export function buildStudentFirestoreCommitBody(params: {
  projectId: string;
  databaseId: string;
  studentCodeUpper: string;
  uid: string;
  email: string;
  fullName: string;
  className: string;
}): Record<string, unknown> {
  const { projectId, databaseId, studentCodeUpper, uid, email, fullName, className } = params;
  return {
    writes: [
      {
        update: {
          name: `projects/${projectId}/databases/${databaseId}/documents/users/${studentCodeUpper}`,
          fields: {
            uid: { stringValue: uid },
            email: { stringValue: email },
            fullName: { stringValue: fullName },
            className: { stringValue: className },
            role: { stringValue: 'student' },
            promotedBy: { nullValue: null },
          },
        },
        updateTransforms: [
          {
            fieldPath: 'updatedAt',
            setToServerValue: 'REQUEST_TIME',
          },
        ],
      },
    ],
  };
}

export function normalizeAndValidateImportStudent(
  input: RawImportStudentInput
): { ok: true; data: NormalizedImportStudent } | { ok: false; error: ImportAccountErrorItem } {
  const rawCode =
    typeof input?.studentCode === 'string' ? input.studentCode : String(input?.studentCode ?? '');
  const studentCodeUpper = rawCode.trim().toUpperCase();
  const prefixLower = studentCodeUpper.toLowerCase();
  const fullName = String(input?.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const className = String(input?.className ?? '')
    .trim()
    .toUpperCase();

  if (!studentCodeUpper || !STUDENT_CODE_REGEX.test(studentCodeUpper)) {
    return {
      ok: false,
      error: {
        studentCode: studentCodeUpper || '(trống)',
        reason: 'Mã sinh viên không hợp lệ.',
      },
    };
  }

  if (prefixLower.length < 6) {
    return {
      ok: false,
      error: {
        studentCode: studentCodeUpper,
        reason: 'Mã sinh viên dưới 6 ký tự (không đủ độ dài mật khẩu).',
      },
    };
  }

  if (!fullName || fullName.length > 120) {
    return {
      ok: false,
      error: {
        studentCode: studentCodeUpper,
        reason: 'Họ và tên không hợp lệ.',
      },
    };
  }

  if (!className || className.length > 50) {
    return {
      ok: false,
      error: {
        studentCode: studentCodeUpper,
        reason: 'Lớp không hợp lệ.',
      },
    };
  }

  return {
    ok: true,
    data: {
      studentCodeUpper,
      prefixLower,
      email: `${prefixLower}@actvn.edu.vn`,
      defaultPassword: prefixLower,
      fullName,
      className,
    },
  };
}

function sendJson(res: VercelLikeResponse, statusCode: number, body: Record<string, unknown>) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusRes = res.status(statusCode);
    if (typeof statusRes.json === 'function') {
      statusRes.json(body);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function parseJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  return new Promise((resolve) => {
    let raw = '';
    let aborted = false;
    req.on('data', (chunk: Buffer | string) => {
      if (aborted) return;
      raw += chunk.toString();
      if (raw.length > MAX_BODY_BYTES) {
        aborted = true;
        req.destroy();
        resolve({});
      }
    });
    req.on('end', () => {
      if (aborted || !raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {}
        );
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

async function getGoogleAccessToken(serviceAccount: ServiceAccountCredentials): Promise<string> {
  const cacheKey = `${serviceAccount.projectId}:${serviceAccount.clientEmail}`;
  const now = Date.now();
  if (cachedToken && cachedToken.cacheKey === cacheKey && now < cachedToken.expiresAtMs - 120_000) {
    return cachedToken.accessToken;
  }

  let assertion: string;
  try {
    assertion = createServiceAccountJwt(serviceAccount, now);
  } catch {
    throw new Error('Khóa private_key trong FIREBASE_SERVICE_ACCOUNT_KEY không hợp lệ.');
  }

  const formBody = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${response.status}`;
    throw new Error(`Không thể xác thực Service Account (${detail}).`);
  }

  const expiresInSec = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
  cachedToken = {
    cacheKey,
    accessToken: data.access_token,
    expiresAtMs: now + expiresInSec * 1000,
  };

  return data.access_token;
}

interface IdentityToolkitUser {
  localId?: string;
  email?: string;
  emailVerified?: boolean;
  disabled?: boolean;
}

async function verifyCallerIdToken(params: {
  projectId: string;
  accessToken: string;
  idToken: string;
}): Promise<{ ok: true; callerCode: string; callerEmail: string } | { ok: false; status: number; error: string }> {
  const { projectId, accessToken, idToken } = params;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/accounts:lookup`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ idToken }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    users?: IdentityToolkitUser[];
    error?: { message?: string };
  };

  if (!response.ok || !Array.isArray(data.users) || data.users.length === 0) {
    return { ok: false, status: 401, error: 'Token không hợp lệ hoặc đã hết hạn.' };
  }

  const user = data.users[0];
  if (user.disabled) {
    return { ok: false, status: 403, error: 'Tài khoản đã bị vô hiệu hóa.' };
  }

  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (user.emailVerified !== true || !ACTVN_EMAIL_REGEX.test(email)) {
    return { ok: false, status: 403, error: 'Không có quyền truy cập.' };
  }

  const callerCode = email.split('@')[0]?.toUpperCase() || '';
  if (!STUDENT_CODE_REGEX.test(callerCode)) {
    return { ok: false, status: 403, error: 'Không có quyền truy cập.' };
  }

  return { ok: true, callerCode, callerEmail: email };
}

async function getFirestoreUserDocRole(params: {
  projectId: string;
  accessToken: string;
  studentCodeUpper: string;
}): Promise<{ exists: boolean; role: string | null }> {
  const { projectId, accessToken, studentCodeUpper } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/users/${encodeURIComponent(
    studentCodeUpper
  )}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 404) {
    return { exists: false, role: null };
  }

  const data = (await response.json().catch(() => ({}))) as {
    fields?: { role?: { stringValue?: string } };
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new Error(data.error?.message || `Lỗi đọc Firestore (HTTP ${response.status}).`);
  }

  return {
    exists: true,
    role: data.fields?.role?.stringValue || null,
  };
}

async function findAuthUserByEmail(params: {
  projectId: string;
  accessToken: string;
  email: string;
}): Promise<IdentityToolkitUser | null> {
  const { projectId, accessToken, email } = params;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/accounts:lookup`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: [email] }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    users?: IdentityToolkitUser[];
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new Error(data.error?.message || `Lỗi tra cứu Auth (HTTP ${response.status}).`);
  }

  if (!Array.isArray(data.users) || data.users.length === 0) {
    return null;
  }

  return data.users[0];
}

async function markAuthUserEmailVerified(params: {
  projectId: string;
  accessToken: string;
  uid: string;
}): Promise<void> {
  const { projectId, accessToken, uid } = params;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/accounts:update`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      localId: uid,
      emailVerified: true,
    }),
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message || `Lỗi cập nhật Auth (HTTP ${response.status}).`);
  }
}

async function createAuthUser(params: {
  projectId: string;
  accessToken: string;
  email: string;
  password: string;
  displayName: string;
}): Promise<string> {
  const { projectId, accessToken, email, password, displayName } = params;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/accounts`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      password,
      displayName,
      emailVerified: true,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    localId?: string;
    error?: { message?: string };
  };

  if (!response.ok || !data.localId) {
    throw new Error(data.error?.message || `Lỗi tạo tài khoản Auth (HTTP ${response.status}).`);
  }

  return data.localId;
}

async function upsertStudentFirestoreDoc(params: {
  projectId: string;
  accessToken: string;
  studentCodeUpper: string;
  uid: string;
  email: string;
  fullName: string;
  className: string;
}): Promise<void> {
  const { projectId, accessToken, studentCodeUpper, uid, email, fullName, className } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents:commit`;

  const body = buildStudentFirestoreCommitBody({
    projectId,
    databaseId: FIRESTORE_DATABASE_ID,
    studentCodeUpper,
    uid,
    email,
    fullName,
    className,
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message || `Lỗi ghi Firestore (HTTP ${response.status}).`);
  }
}

type StudentProcessOutcome =
  | { kind: 'created' }
  | { kind: 'updated' }
  | { kind: 'skipped' }
  | { kind: 'failed'; error: ImportAccountErrorItem };

async function processSingleStudent(params: {
  rawItem: RawImportStudentInput;
  projectId: string;
  accessToken: string;
}): Promise<StudentProcessOutcome> {
  const { rawItem, projectId, accessToken } = params;
  const validated = normalizeAndValidateImportStudent(rawItem);
  if (!validated.ok) {
    return {
      kind: 'failed',
      error: (validated as { ok: false; error: ImportAccountErrorItem }).error,
    };
  }

  const { studentCodeUpper, email, defaultPassword, fullName, className } = validated.data;

  try {
    const existingDoc = await getFirestoreUserDocRole({
      projectId,
      accessToken,
      studentCodeUpper,
    });

    // Bảo vệ tuyệt đối tài khoản Admin: không sửa Auth, không hạ quyền role
    if (existingDoc.exists && existingDoc.role === 'admin') {
      return { kind: 'skipped' };
    }

    const existingAuthUser = await findAuthUserByEmail({
      projectId,
      accessToken,
      email,
    });

    let uid = '';
    let isNewlyCreated = false;

    if (existingAuthUser && existingAuthUser.localId) {
      uid = existingAuthUser.localId;
      if (existingAuthUser.emailVerified !== true) {
        await markAuthUserEmailVerified({ projectId, accessToken, uid });
      }
    } else {
      uid = await createAuthUser({
        projectId,
        accessToken,
        email,
        password: defaultPassword,
        displayName: fullName,
      });
      isNewlyCreated = true;
    }

    await upsertStudentFirestoreDoc({
      projectId,
      accessToken,
      studentCodeUpper,
      uid,
      email,
      fullName,
      className,
    });

    return isNewlyCreated ? { kind: 'created' } : { kind: 'updated' };
  } catch (itemErr: unknown) {
    return {
      kind: 'failed',
      error: {
        studentCode: studentCodeUpper,
        reason: itemErr instanceof Error ? itemErr.message : 'Lỗi xử lý tài khoản.',
      },
    };
  }
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  try {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Chỉ hỗ trợ POST.' });
      return;
    }

    // 1. Đọc Authorization: Bearer <idToken>
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const idToken = extractBearerToken(authHeader);
    if (!idToken) {
      sendJson(res, 401, { error: 'Thiếu token xác thực.' });
      return;
    }

    // 2. Parse Service Account và lấy OAuth2 Access Token qua node:crypto + fetch thuần
    let serviceAccount: ServiceAccountCredentials;
    let accessToken: string;
    try {
      serviceAccount = parseServiceAccountJson(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
      accessToken = await getGoogleAccessToken(serviceAccount);
    } catch (err: unknown) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Lỗi cấu hình Service Account.',
      });
      return;
    }

    // 3. Xác thực ID Token của người gọi
    const callerCheck = await verifyCallerIdToken({
      projectId: serviceAccount.projectId,
      accessToken,
      idToken,
    });
    if (!callerCheck.ok) {
      const errCheck = callerCheck as { ok: false; status: number; error: string };
      sendJson(res, errCheck.status, { error: errCheck.error });
      return;
    }

    // 4. Kiểm tra quyền Admin trên đúng Firestore Database ID
    try {
      const callerDoc = await getFirestoreUserDocRole({
        projectId: serviceAccount.projectId,
        accessToken,
        studentCodeUpper: callerCheck.callerCode,
      });
      if (!callerDoc.exists || callerDoc.role !== 'admin') {
        sendJson(res, 403, { error: 'Yêu cầu quyền Quản trị viên.' });
        return;
      }
    } catch (err: unknown) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Không thể kiểm tra quyền quản trị.',
      });
      return;
    }

    // 5. Đọc và kiểm tra danh sách sinh viên trong body
    const body = await parseJsonBody(req);
    if (!Array.isArray(body.students) || body.students.length === 0) {
      sendJson(res, 400, { error: 'Danh sách sinh viên trống.' });
      return;
    }
    if (body.students.length > MAX_BATCH_SIZE) {
      sendJson(res, 400, { error: `Mỗi lô tối đa ${MAX_BATCH_SIZE} sinh viên.` });
      return;
    }

    // 6. Xử lý từng sinh viên độc lập với mức song song an toàn (5 worker)
    const rawStudents = body.students as RawImportStudentInput[];
    const outcomes: StudentProcessOutcome[] = new Array(rawStudents.length);
    let cursor = 0;

    const workerCount = Math.min(WORKER_CONCURRENCY, rawStudents.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          const currentIndex = cursor++;
          if (currentIndex >= rawStudents.length) break;
          outcomes[currentIndex] = await processSingleStudent({
            rawItem: rawStudents[currentIndex],
            projectId: serviceAccount.projectId,
            accessToken,
          });
        }
      })
    );

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const errors: ImportAccountErrorItem[] = [];

    for (const outcome of outcomes) {
      if (!outcome) continue;
      if (outcome.kind === 'created') created++;
      else if (outcome.kind === 'updated') updated++;
      else if (outcome.kind === 'skipped') skipped++;
      else {
        failed++;
        errors.push(outcome.error);
      }
    }

    sendJson(res, 200, {
      created,
      updated,
      skipped,
      failed,
      errors,
    });
  } catch (err: unknown) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi nạp tài khoản.',
    });
  }
}

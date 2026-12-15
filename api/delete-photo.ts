import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  destroySingleCloudinaryImage,
  generateCloudinaryDestroySignature,
  normalizeCloudinaryPublicId,
  resolveCloudinaryServerCredentials,
} from './_lib/cloudinaryPurge.js';

export { generateCloudinaryDestroySignature };

export const DEFAULT_PROJECT_ID = 'gen-lang-client-0405067557';
export const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-actvnqunlskinimr-4a0743d9-29fa-4f1f-a015-7b79c3c85831';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/identitytoolkit',
].join(' ');
const MAX_BATCH_PUBLIC_IDS = 20;
const MAX_BODY_BYTES = 32 * 1024;
const ACTVN_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@actvn\.edu\.vn$/i;
const STUDENT_CODE_REGEX = /^[A-Z0-9_-]{2,32}$/;

export interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
  method?: string;
  headers: IncomingMessage['headers'];
}

export interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (payload: unknown) => void;
}

interface ServiceAccountCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

interface CachedAccessToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedServiceToken: CachedAccessToken | null = null;

/**
 * Kiểm tra publicId hợp lệ theo cấu trúc thư mục actvn_events/...
 * Dùng cho quyền tự xóa ảnh điểm danh của sinh viên (và giữ tương thích ngược với test).
 */
export function isValidActvnCloudinaryPublicId(publicId: unknown): publicId is string {
  if (typeof publicId !== 'string') return false;
  const trimmed = publicId.trim();
  if (!trimmed.startsWith('actvn_events/')) return false;
  if (trimmed.length < 15 || trimmed.length > 500) return false;
  if (trimmed.includes('..') || trimmed.includes('//') || trimmed.includes('\\')) return false;
  return /^actvn_events\/[a-zA-Z0-9_\-/]+$/.test(trimmed);
}

/**
 * Kiểm tra publicId có thuộc quyền sở hữu của đúng sinh viên `studentCode` hay không.
 * Cấu trúc bắt buộc cho sinh viên: actvn_events/{eventId}/{STUDENT_CODE}_{checkin|checkout}_{timestamp}_{randomHex}
 */
export function isStudentOwnedPublicId(publicId: unknown, studentCode: unknown): boolean {
  if (!isValidActvnCloudinaryPublicId(publicId)) return false;
  if (typeof studentCode !== 'string') return false;
  const normalizedCode = studentCode.trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(normalizedCode)) return false;

  const escapedCode = normalizedCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownershipRegex = new RegExp(
    `^actvn_events\\/[^/]+\\/${escapedCode}_(checkin|checkout)_[a-zA-Z0-9_-]+$`
  );
  return ownershipRegex.test(publicId.trim());
}

/**
 * Tách chuỗi token từ header Authorization: Bearer <firebase_id_token>
 */
export function extractValidBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.trim().match(/^Bearer\s+([^\s]+)$/);
  if (!match || !match[1] || match[1].trim().length < 10) return null;
  return match[1].trim();
}

/**
 * Chuẩn hóa danh sách publicId / publicIds từ body request (hỗ trợ xóa 1 ảnh hoặc xóa gộp nhiều ảnh).
 * Chấp nhận cả public_id dạng `actvn_events/<eventId>/...`, ảnh cũ ngoài `actvn_events/`,
 * Dynamic Folder Mode không có tiền tố thư mục, hoặc URL Cloudinary hợp lệ.
 */
export function parseRequestedPublicIds(
  body: Record<string, unknown>
): { ok: true; publicIds: string[] } | { ok: false; error: string } {
  const rawList: unknown[] = [];

  if (Array.isArray(body.publicIds)) {
    rawList.push(...body.publicIds);
  }
  if (typeof body.publicId === 'string' && body.publicId.trim()) {
    rawList.push(body.publicId);
  }

  if (rawList.length === 0) {
    return {
      ok: false,
      error: 'Thiếu danh sách mã ảnh (publicId hoặc publicIds) cần xóa.',
    };
  }

  if (rawList.length > MAX_BATCH_PUBLIC_IDS) {
    return {
      ok: false,
      error: `Mỗi yêu cầu chỉ hỗ trợ xóa tối đa ${MAX_BATCH_PUBLIC_IDS} ảnh.`,
    };
  }

  const unique = new Set<string>();
  for (const item of rawList) {
    const normalized = normalizeCloudinaryPublicId(item);
    if (!normalized) {
      return {
        ok: false,
        error: 'Mã ảnh (publicId) không hợp lệ hoặc chứa ký tự không được phép.',
      };
    }
    unique.add(normalized);
  }

  const publicIds = Array.from(unique);
  if (publicIds.length === 0) {
    return {
      ok: false,
      error: 'Không có mã ảnh hợp lệ để xóa.',
    };
  }

  return { ok: true, publicIds };
}

function tryParseServiceAccount(raw: string | undefined): ServiceAccountCredentials | null {
  if (!raw || !raw.trim()) return null;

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

  try {
    const firstPass = JSON.parse(candidate) as unknown;
    const parsed =
      typeof firstPass === 'string'
        ? (JSON.parse(firstPass) as Record<string, unknown>)
        : firstPass && typeof firstPass === 'object' && !Array.isArray(firstPass)
        ? (firstPass as Record<string, unknown>)
        : null;
    if (!parsed) return null;

    const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
    const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
    const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
    const privateKey = rawPrivateKey
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\r\n/g, '\n')
      .trim();

    if (!projectId || !clientEmail || !privateKey) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

function createServiceAccountJwt(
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

async function getGoogleAccessToken(serviceAccount: ServiceAccountCredentials): Promise<string> {
  const cacheKey = `${serviceAccount.projectId}:${serviceAccount.clientEmail}`;
  const now = Date.now();
  if (
    cachedServiceToken &&
    cachedServiceToken.cacheKey === cacheKey &&
    now < cachedServiceToken.expiresAtMs - 120_000
  ) {
    return cachedServiceToken.accessToken;
  }

  const assertion = createServiceAccountJwt(serviceAccount, now);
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

  const expiresInSec =
    typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
  cachedServiceToken = {
    cacheKey,
    accessToken: data.access_token,
    expiresAtMs: now + expiresInSec * 1000,
  };
  return data.access_token;
}

function resolveFirebaseServerConfig(serviceAccount: ServiceAccountCredentials | null) {
  const apiKey = (
    process.env.VITE_FIREBASE_API_KEY ||
    process.env.FIREBASE_API_KEY ||
    ''
  ).trim();
  const projectId = (
    serviceAccount?.projectId ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.FIREBASE_PROJECT_ID ||
    DEFAULT_PROJECT_ID
  ).trim();
  const firestoreDatabaseId = (
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    DEFAULT_FIRESTORE_DATABASE_ID
  ).trim();

  return { apiKey, projectId, firestoreDatabaseId };
}

export interface VerifiedActvnCaller {
  uid: string;
  email: string;
  studentCode: string;
}

function parseIdentityToolkitLookupAccount(data: {
  users?: Array<{
    localId?: string;
    email?: string;
    emailVerified?: boolean;
    disabled?: boolean;
  }>;
}): { ok: true; caller: VerifiedActvnCaller } | { ok: false; status: number; error: string } {
  if (!Array.isArray(data.users) || data.users.length === 0) {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
    };
  }

  const account = data.users[0];
  if (account.disabled) {
    return {
      ok: false,
      status: 403,
      error: 'Tài khoản đã bị vô hiệu hóa.',
    };
  }

  const email = (account.email || '').trim().toLowerCase();
  if (account.emailVerified !== true || !ACTVN_EMAIL_REGEX.test(email)) {
    return {
      ok: false,
      status: 403,
      error: 'Yêu cầu tài khoản @actvn.edu.vn đã xác thực email.',
    };
  }

  const studentCode = email.split('@')[0]?.trim().toUpperCase() || '';
  if (!STUDENT_CODE_REGEX.test(studentCode)) {
    return {
      ok: false,
      status: 403,
      error: 'Mã định danh sinh viên từ email không hợp lệ.',
    };
  }

  return {
    ok: true,
    caller: {
      uid: account.localId || '',
      email,
      studentCode,
    },
  };
}

/**
 * Xác thực Firebase ID Token qua Google Identity Toolkit REST API.
 * Ưu tiên dùng Service Account OAuth2 (tương thích Vercel production không cần JSON config),
 * dự phòng bằng Firebase API Key từ biến môi trường nếu có.
 */
export async function verifyActvnIdToken(
  idToken: string,
  firebaseApiKey: string,
  serviceAuth?: { projectId: string; accessToken: string }
): Promise<{ ok: true; caller: VerifiedActvnCaller } | { ok: false; status: number; error: string }> {
  try {
    let response: Response;

    if (serviceAuth?.projectId && serviceAuth?.accessToken) {
      const lookupUrl = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        serviceAuth.projectId
      )}/accounts:lookup`;
      response = await fetch(lookupUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceAuth.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ idToken }),
      });
    } else if (firebaseApiKey) {
      const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseApiKey
      )}`;
      response = await fetch(lookupUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
    } else {
      return {
        ok: false,
        status: 500,
        error: 'Thiếu cấu hình xác thực Firebase trên máy chủ (FIREBASE_SERVICE_ACCOUNT_KEY hoặc FIREBASE_API_KEY).',
      };
    }

    const data = (await response.json().catch(() => ({}))) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        disabled?: boolean;
      }>;
    };

    if (!response.ok) {
      return {
        ok: false,
        status: 401,
        error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
      };
    }

    return parseIdentityToolkitLookupAccount(data);
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'Không thể kết nối tới dịch vụ xác thực Firebase.',
    };
  }
}

/**
 * Kiểm tra quyền Admin bằng cách đọc trực tiếp document users/${callerStudentCode} (READ-ONLY).
 */
async function checkIsCallerAdminInFirestore(params: {
  projectId: string;
  firestoreDatabaseId: string;
  studentCode: string;
  bearerToken: string;
}): Promise<boolean> {
  const { projectId, firestoreDatabaseId, studentCode, bearerToken } = params;
  if (!projectId || !studentCode || !bearerToken) return false;

  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/users/${encodeURIComponent(
      studentCode
    )}`;

    const response = await fetch(docUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    });

    if (!response.ok) return false;

    const docData = (await response.json().catch(() => ({}))) as {
      fields?: {
        role?: { stringValue?: string };
      };
    };

    return docData?.fields?.role?.stringValue === 'admin';
  } catch {
    return false;
  }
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

/**
 * Vercel Serverless Function: POST /api/delete-photo
 * - Tương thích Node.js 26.x ESM (không import JSON trực tiếp).
 * - Hỗ trợ xóa 1 ảnh (`{ publicId }`) hoặc xóa gộp nhiều ảnh (`{ publicIds: string[] }`).
 * - Xác thực Firebase ID Token thật và phân quyền Admin / chính chủ sinh viên.
 * - Chỉ trả HTTP 200 `{ ok: true }` khi MỌI ảnh đều được Cloudinary xác nhận 'ok' hoặc 'not found'.
 */
export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  try {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Chỉ hỗ trợ phương thức POST.' });
      return;
    }

    // 1. Tách Authorization: Bearer <firebase_id_token>
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const bearerToken = extractValidBearerToken(authHeader);
    if (!bearerToken) {
      sendJson(res, 401, {
        ok: false,
        error: 'Thiếu hoặc sai định dạng token xác thực.',
      });
      return;
    }

    // 2. Đọc và chuẩn hóa danh sách publicId / publicIds (chặn path traversal & dữ liệu rỗng)
    const body = await parseJsonBody(req);
    const parsedIds = parseRequestedPublicIds(body);
    if (!parsedIds.ok) {
      const errIds = parsedIds as { ok: false; error: string };
      sendJson(res, 400, {
        ok: false,
        error: errIds.error,
      });
      return;
    }
    const { publicIds } = parsedIds;

    // 3. Xác thực thật idToken (ưu tiên Service Account trên Vercel, dự phòng bằng Firebase API Key)
    const serviceAccount = tryParseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    const fbConfig = resolveFirebaseServerConfig(serviceAccount);
    let serviceAccessToken: string | null = null;
    if (serviceAccount) {
      serviceAccessToken = await getGoogleAccessToken(serviceAccount);
    }

    const verification = await verifyActvnIdToken(
      bearerToken,
      fbConfig.apiKey,
      serviceAccount && serviceAccessToken
        ? { projectId: serviceAccount.projectId, accessToken: serviceAccessToken }
        : undefined
    );
    if (!verification.ok) {
      const errResult = verification as { ok: false; status: number; error: string };
      sendJson(res, errResult.status, {
        ok: false,
        error: errResult.error,
      });
      return;
    }

    const { studentCode: callerStudentCode } = verification.caller;

    // 4. Kiểm tra phân quyền:
    // - Sinh viên chỉ được tự xóa đúng 1 ảnh thuộc sở hữu của chính mình khi nộp lại ảnh
    // - Quản trị viên (users/{callerCode}.role === 'admin') được xóa mọi ảnh hợp lệ (kể cả ảnh cũ & Dynamic Folder)
    const isSingleOwnPhoto =
      publicIds.length === 1 && isStudentOwnedPublicId(publicIds[0], callerStudentCode);

    if (!isSingleOwnPhoto) {
      const isAdmin = await checkIsCallerAdminInFirestore({
        projectId: fbConfig.projectId,
        firestoreDatabaseId: fbConfig.firestoreDatabaseId,
        studentCode: callerStudentCode,
        bearerToken: serviceAccessToken || bearerToken,
      });

      if (!isAdmin) {
        sendJson(res, 403, {
          ok: false,
          error: 'Bạn không có quyền xóa ảnh này.',
        });
        return;
      }
    }

    // 5. Đọc cấu hình Cloudinary trên server và xóa đồng thời toàn bộ danh sách ảnh
    let creds;
    try {
      creds = resolveCloudinaryServerCredentials();
    } catch (credErr: unknown) {
      sendJson(res, 500, {
        ok: false,
        error:
          credErr instanceof Error
            ? credErr.message
            : 'Chưa cấu hình đầy đủ biến môi trường Cloudinary trên máy chủ.',
      });
      return;
    }

    const results = await Promise.all(
      publicIds.map((id) => destroySingleCloudinaryImage(id, creds))
    );

    const failures = results.filter((r) => !r.ok);
    if (failures.length > 0) {
      const detail = failures
        .map((f) => f.error || f.result)
        .slice(0, 3)
        .join('; ');
      sendJson(res, 502, {
        ok: false,
        publicId: publicIds[0],
        publicIds,
        results,
        error: `Không thể xóa ảnh trên máy chủ lưu trữ (${detail}).`,
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      publicId: publicIds[0],
      publicIds,
      result: results[0]?.result || 'ok',
      results,
    });
  } catch (err: unknown) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xóa ảnh.',
    });
  }
}

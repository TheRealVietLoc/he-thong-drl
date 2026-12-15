import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  chunkArray,
  extractCloudinaryPublicIdFromUrl,
  normalizeCloudinaryPublicId,
  purgeEventImagesOnCloudinary,
} from '../_lib/cloudinaryPurge.js';

export const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-actvnqunlskinimr-4a0743d9-29fa-4f1f-a015-7b79c3c85831';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/identitytoolkit',
].join(' ');

const EVENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const STUDENT_CODE_REGEX = /^[A-Z0-9_-]{2,32}$/;
const ACTVN_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@actvn\.edu\.vn$/i;
const MAX_DELETE_EVENT_IDS = 50;
const MAX_BODY_BYTES = 64 * 1024;
const FIRESTORE_BATCH_SIZE = 400;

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

interface FirestoreValue {
  stringValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreValue[] };
  [key: string]: unknown;
}

interface FirestoreRestDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

interface CachedAccessToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

function resolveFirestoreDatabaseId(): string {
  return (
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    DEFAULT_FIRESTORE_DATABASE_ID
  ).trim();
}

export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.trim().match(/^Bearer\s+([^\s]+)$/);
  if (!match || !match[1] || match[1].trim().length < 10) return null;
  return match[1].trim();
}

export function normalizeDeleteEventIds(
  body: Record<string, unknown>
): { ok: true; eventIds: string[] } | { ok: false; error: string } {
  const rawList: unknown[] = Array.isArray(body.eventIds)
    ? body.eventIds
    : typeof body.eventId === 'string'
    ? [body.eventId]
    : [];

  if (rawList.length === 0) {
    return { ok: false, error: 'Thiếu danh sách eventIds cần xóa.' };
  }

  const unique = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'eventId không hợp lệ.' };
    }
    const clean = item.trim();
    if (!EVENT_ID_REGEX.test(clean)) {
      return { ok: false, error: `eventId không hợp lệ: ${clean.slice(0, 40)}` };
    }
    unique.add(clean);
  }

  const eventIds = Array.from(unique);
  if (eventIds.length === 0 || eventIds.length > MAX_DELETE_EVENT_IDS) {
    return { ok: false, error: `Số lượng sự kiện xóa phải từ 1 đến ${MAX_DELETE_EVENT_IDS}.` };
  }

  return { ok: true, eventIds };
}

function readStringField(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): string | null {
  const val = fields?.[key];
  if (!val || typeof val.stringValue !== 'string') return null;
  const trimmed = val.stringValue.trim();
  return trimmed || null;
}

function readStringArrayField(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): string[] {
  const values = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const item of values) {
    if (typeof item?.stringValue === 'string' && item.stringValue.trim()) {
      out.push(item.stringValue.trim());
    }
  }
  return out;
}

function collectPublicIdsFromDocs(
  participationDocs: FirestoreRestDocument[],
  appealDocs: FirestoreRestDocument[]
): string[] {
  const unique = new Set<string>();
  const addCandidate = (value: string | null) => {
    const normalized = normalizeCloudinaryPublicId(value);
    if (normalized) {
      unique.add(normalized);
    }
  };

  for (const doc of participationDocs) {
    const f = doc.fields;
    addCandidate(readStringField(f, 'checkInPhotoPublicId'));
    addCandidate(readStringField(f, 'checkInPhotoPath'));
    addCandidate(extractCloudinaryPublicIdFromUrl(readStringField(f, 'checkInPhotoUrl')));
    addCandidate(readStringField(f, 'checkOutPhotoPublicId'));
    addCandidate(readStringField(f, 'checkOutPhotoPath'));
    addCandidate(extractCloudinaryPublicIdFromUrl(readStringField(f, 'checkOutPhotoUrl')));
  }

  for (const doc of appealDocs) {
    const f = doc.fields;
    for (const id of readStringArrayField(f, 'evidencePhotoPublicIds')) {
      addCandidate(id);
    }
    for (const path of readStringArrayField(f, 'evidencePhotoPaths')) {
      addCandidate(path);
    }
    for (const url of readStringArrayField(f, 'evidencePhotoUrls')) {
      addCandidate(extractCloudinaryPublicIdFromUrl(url));
    }
  }

  return Array.from(unique);
}

function parseServiceAccountJson(raw: string | undefined): ServiceAccountCredentials {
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

  return { projectId, clientEmail, privateKey };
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
  if (cachedToken && cachedToken.cacheKey === cacheKey && now < cachedToken.expiresAtMs - 120_000) {
    return cachedToken.accessToken;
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
  cachedToken = {
    cacheKey,
    accessToken: data.access_token,
    expiresAtMs: now + expiresInSec * 1000,
  };
  return data.access_token;
}

async function verifyCallerIdToken(params: {
  projectId: string;
  accessToken: string;
  idToken: string;
}): Promise<{ ok: true; callerCode: string } | { ok: false; status: number; error: string }> {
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
    users?: Array<{
      email?: string;
      emailVerified?: boolean;
      disabled?: boolean;
    }>;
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

  return { ok: true, callerCode };
}

/**
 * Chỉ đọc (READ-ONLY) users/{studentCode} để kiểm tra role === 'admin'.
 * Tuyệt đối không sửa hoặc xóa document nào trong users.
 */
async function checkIsAdminUser(params: {
  projectId: string;
  databaseId: string;
  accessToken: string;
  studentCodeUpper: string;
}): Promise<boolean> {
  const { projectId, databaseId, accessToken, studentCodeUpper } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(
    studentCodeUpper
  )}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`Không thể kiểm tra quyền quản trị (HTTP ${response.status}).`);
  }

  const data = (await response.json().catch(() => ({}))) as {
    fields?: { role?: { stringValue?: string } };
  };
  return data.fields?.role?.stringValue === 'admin';
}

async function queryCollectionByEventId(params: {
  projectId: string;
  databaseId: string;
  accessToken: string;
  collectionId: 'participations' | 'appeals';
  eventId: string;
}): Promise<FirestoreRestDocument[]> {
  const { projectId, databaseId, accessToken, collectionId, eventId } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:runQuery`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'eventId' },
            op: 'EQUAL',
            value: { stringValue: eventId },
          },
        },
      },
    }),
  });

  const data = (await response.json().catch(() => ([]))) as
    | Array<{ document?: FirestoreRestDocument; error?: { message?: string } }>
    | { error?: { message?: string } };

  if (!response.ok) {
    const errMsg = !Array.isArray(data)
      ? data?.error?.message
      : data.find((r) => r?.error?.message)?.error?.message;
    throw new Error(errMsg || `Lỗi đọc ${collectionId} (HTTP ${response.status}).`);
  }

  if (!Array.isArray(data)) return [];
  const docs: FirestoreRestDocument[] = [];
  for (const row of data) {
    if (row?.document?.name) {
      docs.push(row.document);
    }
  }
  return docs;
}

async function commitDeleteBatch(params: {
  projectId: string;
  databaseId: string;
  accessToken: string;
  docNames: string[];
}): Promise<void> {
  const { projectId, databaseId, accessToken, docNames } = params;
  if (docNames.length === 0) return;

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit`;

  const chunks = chunkArray(docNames, FIRESTORE_BATCH_SIZE);
  for (const chunk of chunks) {
    const writes = chunk.map((name) => ({ delete: name }));
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });

    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(data.error?.message || `Lỗi xóa batch Firestore (HTTP ${response.status}).`);
    }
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
 * Vercel Serverless Function: POST /api/admin/delete-event
 * Xác thực Firebase ID Token + quyền Admin trong users/{studentCode},
 * sau đó dọn sạch 2 lớp trên Cloudinary cho từng sự kiện (Lớp 1: public_id từ Firestore
 * + Lớp 2: quét sạch thư mục con `actvn_events/${eventId}`), rồi xóa toàn bộ
 * participations, appeals, events trên Firestore (<=400/batch).
 * Tuyệt đối KHÔNG đụng chạm collection users hoặc Firebase Authentication.
 */
export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  try {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Chỉ hỗ trợ phương thức POST.' });
      return;
    }

    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const idToken = extractBearerToken(authHeader);
    if (!idToken) {
      sendJson(res, 401, { ok: false, error: 'Thiếu token xác thực.' });
      return;
    }

    const serviceAccount = parseServiceAccountJson(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    const databaseId = resolveFirestoreDatabaseId();
    const accessToken = await getGoogleAccessToken(serviceAccount);

    const callerCheck = await verifyCallerIdToken({
      projectId: serviceAccount.projectId,
      accessToken,
      idToken,
    });
    if (!callerCheck.ok) {
      const errCheck = callerCheck as { ok: false; status: number; error: string };
      sendJson(res, errCheck.status, { ok: false, error: errCheck.error });
      return;
    }

    const isAdmin = await checkIsAdminUser({
      projectId: serviceAccount.projectId,
      databaseId,
      accessToken,
      studentCodeUpper: callerCheck.callerCode,
    });
    if (!isAdmin) {
      sendJson(res, 403, { ok: false, error: 'Yêu cầu quyền Quản trị viên.' });
      return;
    }

    const body = await parseJsonBody(req);
    const parsedIds = normalizeDeleteEventIds(body);
    if (!parsedIds.ok) {
      const errIds = parsedIds as { ok: false; error: string };
      sendJson(res, 400, { ok: false, error: errIds.error });
      return;
    }

    const { eventIds } = parsedIds;
    const allParticipationDocs: FirestoreRestDocument[] = [];
    const allAppealDocs: FirestoreRestDocument[] = [];
    let deletedImages = 0;

    // 1. Với từng sự kiện (hoặc từng buổi trong nhóm): thu thập public_id và dọn sạch 2 lớp trên Cloudinary
    for (const eventId of eventIds) {
      const [pDocs, aDocs] = await Promise.all([
        queryCollectionByEventId({
          projectId: serviceAccount.projectId,
          databaseId,
          accessToken,
          collectionId: 'participations',
          eventId,
        }),
        queryCollectionByEventId({
          projectId: serviceAccount.projectId,
          databaseId,
          accessToken,
          collectionId: 'appeals',
          eventId,
        }),
      ]);
      allParticipationDocs.push(...pDocs);
      allAppealDocs.push(...aDocs);

      const eventPublicIds = collectPublicIdsFromDocs(pDocs, aDocs);
      const purgeSummary = await purgeEventImagesOnCloudinary(eventId, eventPublicIds);
      deletedImages += purgeSummary.totalDeleted;
    }

    // 2. Xóa toàn bộ participations, appeals và events trên Firestore theo đợt tối đa 400/batch
    // Tuyệt đối không xóa hay sửa collection users hoặc Firebase Authentication
    const docNamesToDelete = Array.from(
      new Set<string>([
        ...allParticipationDocs.map((d) => d.name),
        ...allAppealDocs.map((d) => d.name),
        ...eventIds.map(
          (id) =>
            `projects/${serviceAccount.projectId}/databases/${databaseId}/documents/events/${id}`
        ),
      ])
    );

    await commitDeleteBatch({
      projectId: serviceAccount.projectId,
      databaseId,
      accessToken,
      docNames: docNamesToDelete,
    });

    sendJson(res, 200, {
      ok: true,
      deletedEvents: eventIds.length,
      deletedParticipations: allParticipationDocs.length,
      deletedAppeals: allAppealDocs.length,
      deletedImages,
    });
  } catch (err: unknown) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xóa sự kiện.',
    });
  }
}

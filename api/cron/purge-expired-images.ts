import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  chunkArray,
  CLOUDINARY_BATCH_SIZE,
  extractCloudinaryPublicIdFromUrl,
  normalizeCloudinaryPublicId,
  purgeEventImagesOnCloudinary,
} from '../_lib/cloudinaryPurge.js';

export { CLOUDINARY_BATCH_SIZE, extractCloudinaryPublicIdFromUrl };

export const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-actvnqunlskinimr-4a0743d9-29fa-4f1f-a015-7b79c3c85831';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_SCOPES = 'https://www.googleapis.com/auth/cloud-platform';
export const FIRESTORE_BATCH_SIZE = 400;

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

export interface FirestoreValue {
  stringValue?: string;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
  [key: string]: unknown;
}

export interface FirestoreRestDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

interface CachedAccessToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

export function resolveFirestoreDatabaseId(): string {
  return (
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    DEFAULT_FIRESTORE_DATABASE_ID
  ).trim();
}

export function verifyCronAuthorizationHeader(
  authHeader: unknown,
  expectedSecret: string | undefined
): boolean {
  const cleanSecret = typeof expectedSecret === 'string' ? expectedSecret.trim() : '';
  if (!cleanSecret) return false;
  if (typeof authHeader !== 'string') return false;

  const match = authHeader.trim().match(/^Bearer\s+(.+)$/);
  if (!match || !match[1]) return false;

  const providedBuf = Buffer.from(match[1].trim(), 'utf8');
  const expectedBuf = Buffer.from(cleanSecret, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function chunkItems<T>(items: T[], size: number): T[][] {
  return chunkArray(items, size);
}

export function readFirestoreStringField(
  fields: Record<string, FirestoreValue> | undefined,
  key: string
): string | null {
  const val = fields?.[key];
  if (!val || typeof val.stringValue !== 'string') return null;
  const trimmed = val.stringValue.trim();
  return trimmed || null;
}

export function readFirestoreStringArrayField(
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

export function isEventEligibleForImagePurge(doc: FirestoreRestDocument): boolean {
  if (!doc || typeof doc.name !== 'string' || !doc.fields) return false;
  const purgedField = doc.fields.imagesPurgedAt;
  if (!purgedField) return true;
  if ('nullValue' in purgedField) return true;
  return !purgedField.timestampValue;
}

export function hasParticipationImageData(
  fields: Record<string, FirestoreValue> | undefined
): boolean {
  if (!fields) return false;
  const keys = [
    'checkInPhotoUrl',
    'checkInPhotoPublicId',
    'checkInPhotoPath',
    'checkOutPhotoUrl',
    'checkOutPhotoPublicId',
    'checkOutPhotoPath',
  ];
  return keys.some((k) => readFirestoreStringField(fields, k) !== null);
}

export function hasAppealImageData(fields: Record<string, FirestoreValue> | undefined): boolean {
  if (!fields) return false;
  const keys = ['evidencePhotoUrls', 'evidencePhotoPublicIds', 'evidencePhotoPaths'];
  return keys.some((k) => readFirestoreStringArrayField(fields, k).length > 0);
}

/**
 * Thu thập toàn bộ public_id hợp lệ từ participations & appeals (bao gồm cả dữ liệu cũ ngoài
 * actvn_events/, Dynamic Folder Mode không có tiền tố thư mục, và dự phòng tách từ URL Cloudinary).
 */
export function collectPublicIdsFromDocs(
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
    addCandidate(readFirestoreStringField(f, 'checkInPhotoPublicId'));
    addCandidate(readFirestoreStringField(f, 'checkInPhotoPath'));
    addCandidate(extractCloudinaryPublicIdFromUrl(readFirestoreStringField(f, 'checkInPhotoUrl')));
    addCandidate(readFirestoreStringField(f, 'checkOutPhotoPublicId'));
    addCandidate(readFirestoreStringField(f, 'checkOutPhotoPath'));
    addCandidate(extractCloudinaryPublicIdFromUrl(readFirestoreStringField(f, 'checkOutPhotoUrl')));
  }

  for (const doc of appealDocs) {
    const f = doc.fields;
    for (const id of readFirestoreStringArrayField(f, 'evidencePhotoPublicIds')) {
      addCandidate(id);
    }
    for (const path of readFirestoreStringArrayField(f, 'evidencePhotoPaths')) {
      addCandidate(path);
    }
    for (const url of readFirestoreStringArrayField(f, 'evidencePhotoUrls')) {
      addCandidate(extractCloudinaryPublicIdFromUrl(url));
    }
  }

  return Array.from(unique);
}

export function buildParticipationImageClearWrite(docName: string): Record<string, unknown> {
  return {
    update: {
      name: docName,
      fields: {
        checkInPhotoUrl: { nullValue: null },
        checkInPhotoPublicId: { nullValue: null },
        checkInPhotoPath: { nullValue: null },
        checkOutPhotoUrl: { nullValue: null },
        checkOutPhotoPublicId: { nullValue: null },
        checkOutPhotoPath: { nullValue: null },
      },
    },
    updateMask: {
      fieldPaths: [
        'checkInPhotoUrl',
        'checkInPhotoPublicId',
        'checkInPhotoPath',
        'checkOutPhotoUrl',
        'checkOutPhotoPublicId',
        'checkOutPhotoPath',
      ],
    },
  };
}

export function buildAppealImageClearWrite(docName: string): Record<string, unknown> {
  return {
    update: {
      name: docName,
      fields: {
        evidencePhotoUrls: { arrayValue: { values: [] } },
        evidencePhotoPublicIds: { arrayValue: { values: [] } },
        evidencePhotoPaths: { arrayValue: { values: [] } },
      },
    },
    updateMask: {
      fieldPaths: ['evidencePhotoUrls', 'evidencePhotoPublicIds', 'evidencePhotoPaths'],
    },
  };
}

export function buildEventMarkPurgedWrite(eventDocName: string): Record<string, unknown> {
  return {
    transform: {
      document: eventDocName,
      fieldTransforms: [
        {
          fieldPath: 'imagesPurgedAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
    },
  };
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

async function runFirestoreQuery(params: {
  projectId: string;
  databaseId: string;
  accessToken: string;
  structuredQuery: Record<string, unknown>;
}): Promise<FirestoreRestDocument[]> {
  const { projectId, databaseId, accessToken, structuredQuery } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:runQuery`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  const data = (await response.json().catch(() => ([]))) as
    | Array<{ document?: FirestoreRestDocument; error?: { message?: string } }>
    | { error?: { message?: string } };

  if (!response.ok) {
    const errMsg = !Array.isArray(data)
      ? data?.error?.message
      : data.find((r) => r?.error?.message)?.error?.message;
    throw new Error(errMsg || `Lỗi truy vấn Firestore (HTTP ${response.status}).`);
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

async function commitFirestoreWritesInBatches(params: {
  projectId: string;
  databaseId: string;
  accessToken: string;
  writes: Record<string, unknown>[];
}): Promise<void> {
  const { projectId, databaseId, accessToken, writes } = params;
  if (writes.length === 0) return;

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit`;

  const batches = chunkItems(writes, FIRESTORE_BATCH_SIZE);
  for (const batch of batches) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: batch }),
    });

    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(data.error?.message || `Lỗi ghi batch Firestore (HTTP ${response.status}).`);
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

/**
 * Vercel Cron Job: GET /api/cron/purge-expired-images
 * Chạy lúc 00:00 giờ Việt Nam (17:00 UTC) hằng ngày để tự động dọn ảnh 2 lớp trên Cloudinary
 * (Lớp 1: public_id từ Firestore + Lớp 2: quét sạch thư mục con `actvn_events/${eventId}`),
 * xóa trắng đường dẫn ảnh trên participations & appeals và đánh dấu `imagesPurgedAt`.
 * - Tuyệt đối KHÔNG xóa sự kiện, KHÔNG làm mất điểm/trạng thái tham gia.
 * - Tuyệt đối KHÔNG đụng chạm collection users hoặc Firebase Authentication.
 */
export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed.' });
      return;
    }

    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    if (!verifyCronAuthorizationHeader(authHeader, process.env.CRON_SECRET)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const serviceAccount = parseServiceAccountJson(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    const databaseId = resolveFirestoreDatabaseId();
    const accessToken = await getGoogleAccessToken(serviceAccount);
    const nowIso = new Date().toISOString();

    // Truy vấn toàn bộ sự kiện có imagesExpireAt <= hiện tại (Single-Field Index mặc định)
    const expiredCandidates = await runFirestoreQuery({
      projectId: serviceAccount.projectId,
      databaseId,
      accessToken,
      structuredQuery: {
        from: [{ collectionId: 'events' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'imagesExpireAt' },
            op: 'LESS_THAN_OR_EQUAL',
            value: { timestampValue: nowIso },
          },
        },
      },
    });

    const eventsToPurge = expiredCandidates.filter(isEventEligibleForImagePurge);

    if (eventsToPurge.length === 0) {
      sendJson(res, 200, {
        ok: true,
        purgedEvents: 0,
        deletedImages: 0,
        errors: [],
      });
      return;
    }

    let purgedEvents = 0;
    let deletedImages = 0;
    const errors: Array<{ eventId: string; error: string }> = [];

    // Xử lý tuần tự từng sự kiện để đảm bảo xóa 2 lớp trên Cloudinary xong rồi mới dọn Firestore & đánh dấu imagesPurgedAt
    for (const eventDoc of eventsToPurge) {
      const eventId = eventDoc.name.split('/').pop() || eventDoc.name;
      try {
        const [participationDocs, appealDocs] = await Promise.all([
          runFirestoreQuery({
            projectId: serviceAccount.projectId,
            databaseId,
            accessToken,
            structuredQuery: {
              from: [{ collectionId: 'participations' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'eventId' },
                  op: 'EQUAL',
                  value: { stringValue: eventId },
                },
              },
            },
          }),
          runFirestoreQuery({
            projectId: serviceAccount.projectId,
            databaseId,
            accessToken,
            structuredQuery: {
              from: [{ collectionId: 'appeals' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'eventId' },
                  op: 'EQUAL',
                  value: { stringValue: eventId },
                },
              },
            },
          }),
        ]);

        // Dọn sạch 2 lớp trên Cloudinary (Lớp 1: public_id từ Firestore + Lớp 2: quét sạch thư mục `actvn_events/${eventId}`)
        const publicIds = collectPublicIdsFromDocs(participationDocs, appealDocs);
        const purgeSummary = await purgeEventImagesOnCloudinary(eventId, publicIds);
        deletedImages += purgeSummary.totalDeleted;

        // Chỉ xóa trắng trường ảnh trên participations & appeals (giữ nguyên toàn bộ điểm & trạng thái)
        const firestoreWrites: Record<string, unknown>[] = [];
        for (const pDoc of participationDocs) {
          if (hasParticipationImageData(pDoc.fields)) {
            firestoreWrites.push(buildParticipationImageClearWrite(pDoc.name));
          }
        }
        for (const aDoc of appealDocs) {
          if (hasAppealImageData(aDoc.fields)) {
            firestoreWrites.push(buildAppealImageClearWrite(aDoc.name));
          }
        }

        await commitFirestoreWritesInBatches({
          projectId: serviceAccount.projectId,
          databaseId,
          accessToken,
          writes: firestoreWrites,
        });

        // Chỉ đánh dấu imagesPurgedAt sau khi đã dọn Cloudinary 2 lớp + dọn trường ảnh Firestore thành công
        await commitFirestoreWritesInBatches({
          projectId: serviceAccount.projectId,
          databaseId,
          accessToken,
          writes: [buildEventMarkPurgedWrite(eventDoc.name)],
        });

        purgedEvents++;
      } catch (eventErr: unknown) {
        errors.push({
          eventId,
          error: eventErr instanceof Error ? eventErr.message : 'Lỗi không xác định khi dọn ảnh.',
        });
      }
    }

    sendJson(res, 200, {
      ok: errors.length === 0,
      purgedEvents,
      deletedImages,
      errors,
    });
  } catch (err: unknown) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi chạy Cron dọn ảnh.',
    });
  }
}

import crypto from 'node:crypto';

export const CLOUDINARY_BATCH_SIZE = 100;
const MAX_PARTIAL_LOOPS = 20;
const SAFE_EVENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i;
const VERSION_SEGMENT_REGEX = /^v\d+$/;
const TRANSFORM_SEGMENT_REGEX = /^[a-z]{1,3}_[^/]+$/;

export interface CloudinaryServerCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export interface CloudinarySingleDeleteResult {
  publicId: string;
  ok: boolean;
  result: string;
  error?: string;
}

export interface PurgeEventImagesSummary {
  eventId: string;
  deletedByPublicIds: number;
  deletedByPrefix: number;
  deletedByAssetFolder: number;
  totalDeleted: number;
  folderDeleted: boolean;
}

/**
 * Kiểm tra định dạng public_id Cloudinary an toàn (hỗ trợ cả Fixed Folder Mode `actvn_events/...`,
 * dữ liệu cũ ở thư mục gốc/ngoài `actvn_events`, và Dynamic Folder Mode không có tiền tố thư mục).
 * Chặn tuyệt đối path traversal (`..`), backslash, URL đầy đủ và ký tự nguy hiểm.
 */
export function isValidCloudinaryPublicId(publicId: unknown): publicId is string {
  if (typeof publicId !== 'string') return false;
  const trimmed = publicId.trim();
  if (trimmed.length < 1 || trimmed.length > 500) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) return false;
  if (trimmed.includes('..') || trimmed.includes('//') || trimmed.includes('\\')) return false;
  if (/^https?:\/\//i.test(trimmed)) return false;
  if (/\s|[?#]/.test(trimmed)) return false;
  return /^[a-zA-Z0-9_\-/.]+$/.test(trimmed);
}

/**
 * Chuẩn hóa public_id trước khi gửi lên Cloudinary:
 * - Bỏ dấu `/` đầu/cuối nếu có
 * - Bỏ đoạn version `v123456/` nếu lỡ bị ghép nhầm
 * - Bỏ phần mở rộng file ảnh (`.jpg`, `.png`, `.webp`, ...) nếu lỡ lưu kèm đuôi
 */
export function normalizeCloudinaryPublicId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    return extractCloudinaryPublicIdFromUrl(value);
  }

  value = value.replace(/^\/+/, '').replace(/\/+$/, '');
  value = value.replace(/^v\d+\//, '');
  value = value.replace(IMAGE_EXT_REGEX, '');

  return isValidCloudinaryPublicId(value) ? value : null;
}

/**
 * Tách chính xác public_id từ URL Cloudinary (giữ nguyên toàn bộ đường dẫn thư mục sau
 * `/image/upload/(transformations/)?(v\d+/)?` và bỏ phần mở rộng file).
 * Tương thích cả sự kiện mới (`actvn_events/<eventId>/...`), dữ liệu cũ (`actvn_events/...`),
 * và Dynamic Folder Mode (public_id không có tiền tố thư mục).
 */
export function extractCloudinaryPublicIdFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.includes('..') || trimmed.includes('\\') || /%2e%2e/i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname.toLowerCase().endsWith('cloudinary.com')) return null;

    const uploadMarker = '/image/upload/';
    const markerIdx = parsed.pathname.indexOf(uploadMarker);
    if (markerIdx === -1) return null;

    const afterUpload = decodeURIComponent(parsed.pathname.slice(markerIdx + uploadMarker.length));
    const segments = afterUpload.split('/').filter(Boolean);
    if (segments.length === 0) return null;

    let idx = 0;
    while (idx < segments.length - 1) {
      const seg = segments[idx];
      if (VERSION_SEGMENT_REGEX.test(seg)) {
        idx++;
        break;
      }
      if (seg.includes(',') || TRANSFORM_SEGMENT_REGEX.test(seg)) {
        idx++;
        continue;
      }
      break;
    }

    const remaining = segments.slice(idx).join('/');
    if (!remaining) return null;

    const withoutExt = remaining.replace(IMAGE_EXT_REGEX, '');
    return isValidCloudinaryPublicId(withoutExt) ? withoutExt : null;
  } catch {
    return null;
  }
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0 || items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function resolveCloudinaryServerCredentials(): CloudinaryServerCredentials {
  const cloudName = (
    process.env.VITE_CLOUDINARY_CLOUD_NAME ||
    process.env.CLOUDINARY_CLOUD_NAME ||
    ''
  ).trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(
      'Chưa cấu hình đầy đủ biến môi trường Cloudinary trên máy chủ (VITE_CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).'
    );
  }

  return { cloudName, apiKey, apiSecret };
}

/**
 * Tạo chữ ký SHA-1 chuẩn Cloudinary Upload Destroy API:
 * sha1("public_id=${publicId}&timestamp=${timestamp}${apiSecret}")
 */
export function generateCloudinaryDestroySignature(
  publicId: string,
  timestamp: number,
  apiSecret: string
): string {
  const payload = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  return crypto.createHash('sha1').update(payload).digest('hex');
}

/**
 * Xóa 1 ảnh trên Cloudinary bằng Upload Destroy API (chữ ký SHA-1).
 * Chỉ coi là thành công khi Cloudinary trả về result === 'ok' hoặc 'not found'.
 */
export async function destroySingleCloudinaryImage(
  publicId: string,
  creds: CloudinaryServerCredentials
): Promise<CloudinarySingleDeleteResult> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = generateCloudinaryDestroySignature(publicId, timestamp, creds.apiSecret);

  const formParams = new URLSearchParams();
  formParams.append('public_id', publicId);
  formParams.append('timestamp', String(timestamp));
  formParams.append('api_key', creds.apiKey);
  formParams.append('signature', signature);

  const destroyUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    creds.cloudName
  )}/image/destroy`;

  const response = await fetch(destroyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formParams.toString(),
  });

  const data = (await response.json().catch(() => ({}))) as {
    result?: string;
    error?: { message?: string };
  };

  if (response.ok && (data.result === 'ok' || data.result === 'not found')) {
    return {
      publicId,
      ok: true,
      result: data.result,
    };
  }

  return {
    publicId,
    ok: false,
    result: data.result || `http_${response.status}`,
    error: data.error?.message || `Cloudinary trả về trạng thái "${data.result || response.status}".`,
  };
}

/**
 * Xóa danh sách public_id trên Cloudinary theo đợt tối đa 100 ảnh/lần (tương đương
 * `cloudinary.api.delete_resources(chunk, { resource_type: 'image' })`), có cơ chế
 * kiểm tra kết quả từng ảnh chặt chẽ và dự phòng bằng Upload Destroy API nếu cần.
 * Không bao giờ nuốt lỗi thật.
 */
export async function deleteCloudinaryResourcesByPublicIds(
  publicIds: string[],
  creds: CloudinaryServerCredentials
): Promise<number> {
  const normalized = Array.from(
    new Set(
      publicIds
        .map((id) => normalizeCloudinaryPublicId(id))
        .filter((id): id is string => Boolean(id))
    )
  );
  if (normalized.length === 0) return 0;

  const basicAuth = Buffer.from(`${creds.apiKey}:${creds.apiSecret}`, 'utf8').toString('base64');
  const chunks = chunkArray(normalized, CLOUDINARY_BATCH_SIZE);
  let deletedCount = 0;

  for (const chunk of chunks) {
    const formParams = new URLSearchParams();
    for (const id of chunk) {
      formParams.append('public_ids[]', id);
    }

    const adminUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
      creds.cloudName
    )}/resources/image/upload`;

    let adminSucceeded = false;
    try {
      const response = await fetch(adminUrl, {
        method: 'DELETE',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formParams.toString(),
      });

      const data = (await response.json().catch(() => ({}))) as {
        deleted?: Record<string, string>;
        error?: { message?: string };
      };

      if (response.ok && data.deleted && typeof data.deleted === 'object') {
        const failedIds: string[] = [];
        for (const id of chunk) {
          const status = data.deleted[id];
          if (status === 'deleted') {
            deletedCount++;
          } else if (status === 'not_found') {
            // Ảnh đã xóa từ trước -> hợp lệ
          } else if (status) {
            failedIds.push(`${id} (${status})`);
          }
        }
        if (failedIds.length > 0) {
          throw new Error(`Cloudinary không xóa được ảnh: ${failedIds.join(', ')}`);
        }
        adminSucceeded = true;
      } else if (response.status === 401 || response.status === 403) {
        throw new Error(
          data.error?.message || `Xác thực Cloudinary Admin API thất bại (HTTP ${response.status}).`
        );
      }
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        (err.message.includes('Xác thực Cloudinary') || err.message.includes('không xóa được ảnh'))
      ) {
        throw err;
      }
      // Dự phòng xuống Upload Destroy API bên dưới nếu Admin API từ chối body trên DELETE
    }

    if (!adminSucceeded) {
      const results = await Promise.all(
        chunk.map((id) => destroySingleCloudinaryImage(id, creds))
      );
      const failures = results.filter((r) => !r.ok);
      if (failures.length > 0) {
        throw new Error(
          failures
            .map((f) => `${f.publicId}: ${f.error || f.result}`)
            .slice(0, 3)
            .join('; ')
        );
      }
      deletedCount += results.filter((r) => r.result === 'ok').length;
    }
  }

  return deletedCount;
}

/**
 * Dọn sạch 2 lớp toàn bộ ảnh của một sự kiện trên Cloudinary:
 * - Lớp 1: Xóa theo danh sách public_id thu thập từ Firestore (xử lý cả dữ liệu cũ + Dynamic Folder)
 *          theo từng đợt tối đa 100 ảnh/lần.
 * - Lớp 2: Quét sạch toàn bộ thư mục con `actvn_events/${eventId}`:
 *          (a) delete_resources_by_prefix(`actvn_events/${eventId}/`) — lặp nếu `partial: true`
 *          (b) delete_resources_by_asset_folder(`actvn_events/${eventId}`) — hỗ trợ Dynamic Folder Mode (bọc try/catch riêng)
 *          (c) delete_folder(`actvn_events/${eventId}`) — xóa thư mục rỗng (bọc try/catch riêng)
 */
export async function purgeEventImagesOnCloudinary(
  eventId: string,
  collectedPublicIds: string[]
): Promise<PurgeEventImagesSummary> {
  const cleanEventId = typeof eventId === 'string' ? eventId.trim() : '';
  if (!SAFE_EVENT_ID_REGEX.test(cleanEventId)) {
    throw new Error(`eventId không hợp lệ khi dọn ảnh: ${cleanEventId.slice(0, 40)}`);
  }

  const creds = resolveCloudinaryServerCredentials();
  const basicAuth = Buffer.from(`${creds.apiKey}:${creds.apiSecret}`, 'utf8').toString('base64');
  const baseUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}`;
  const folderPath = `actvn_events/${cleanEventId}`;
  const folderPrefix = `${folderPath}/`;

  // LỚP 1: Xóa toàn bộ public_id thu thập từ Firestore (hỗ trợ cả dữ liệu cũ)
  const deletedByPublicIds = await deleteCloudinaryResourcesByPublicIds(collectedPublicIds, creds);

  // LỚP 2a: Quét sạch toàn bộ ảnh theo prefix `actvn_events/${eventId}/` (lặp khi partial: true)
  let deletedByPrefix = 0;
  for (let loop = 0; loop < MAX_PARTIAL_LOOPS; loop++) {
    const prefixUrl = `${baseUrl}/resources/image/upload?prefix=${encodeURIComponent(
      folderPrefix
    )}`;
    const response = await fetch(prefixUrl, {
      method: 'DELETE',
      headers: { Authorization: `Basic ${basicAuth}` },
    });

    const data = (await response.json().catch(() => ({}))) as {
      deleted?: Record<string, string>;
      partial?: boolean;
      error?: { message?: string };
    };

    if (!response.ok) {
      if (response.status === 404) break;
      throw new Error(
        data.error?.message ||
          `Lỗi xóa theo tiền tố thư mục ${folderPrefix} (HTTP ${response.status}).`
      );
    }

    if (data.deleted && typeof data.deleted === 'object') {
      for (const status of Object.values(data.deleted)) {
        if (status === 'deleted') deletedByPrefix++;
      }
    }

    if (data.partial !== true) break;
  }

  // LỚP 2b: Quét sạch theo asset_folder `actvn_events/${eventId}` cho Dynamic Folder Mode
  // Bọc try/catch riêng để bỏ qua nếu thư mục không tồn tại hoặc tài khoản dùng Fixed Folder Mode
  let deletedByAssetFolder = 0;
  try {
    for (let loop = 0; loop < MAX_PARTIAL_LOOPS; loop++) {
      const assetFolderUrl = `${baseUrl}/resources/by_asset_folder?asset_folder=${encodeURIComponent(
        folderPath
      )}`;
      const response = await fetch(assetFolderUrl, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${basicAuth}` },
      });

      if (!response.ok) {
        // 400/404 thường gặp khi Fixed Folder Mode hoặc thư mục không tồn tại -> bỏ qua an toàn
        break;
      }

      const data = (await response.json().catch(() => ({}))) as {
        deleted?: Record<string, string>;
        partial?: boolean;
      };

      if (data.deleted && typeof data.deleted === 'object') {
        for (const status of Object.values(data.deleted)) {
          if (status === 'deleted') deletedByAssetFolder++;
        }
      }

      if (data.partial !== true) break;
    }
  } catch {
    // Bỏ qua lỗi Dynamic Folder Mode nếu không áp dụng
  }

  // LỚP 2c: Xóa thư mục rỗng `actvn_events/${eventId}` (bọc try/catch bỏ qua nếu không tìm thấy)
  let folderDeleted = false;
  try {
    const deleteFolderUrl = `${baseUrl}/folders/${encodeURIComponent(
      'actvn_events'
    )}/${encodeURIComponent(cleanEventId)}`;
    const response = await fetch(deleteFolderUrl, {
      method: 'DELETE',
      headers: { Authorization: `Basic ${basicAuth}` },
    });
    if (response.ok) {
      folderDeleted = true;
    }
  } catch {
    // Bỏ qua nếu thư mục đã không tồn tại
  }

  return {
    eventId: cleanEventId,
    deletedByPublicIds,
    deletedByPrefix,
    deletedByAssetFolder,
    totalDeleted: deletedByPublicIds + deletedByPrefix + deletedByAssetFolder,
    folderDeleted,
  };
}

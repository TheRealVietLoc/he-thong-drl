/**
 * Các helper thuần cho vòng đời ảnh Cloudinary (tách public_id từ URL, chuẩn hóa, gom danh sách cần xóa).
 * Tương thích đồng thời:
 * - Ảnh sự kiện mới lưu theo thư mục `actvn_events/<eventId>/...`
 * - Ảnh dữ liệu cũ lưu trực tiếp trong `actvn_events/...` hoặc ngoài thư mục
 * - Ảnh ở Cloudinary Dynamic Folder Mode (public_id không có tiền tố thư mục)
 */

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i;
const VERSION_SEGMENT_REGEX = /^v\d+$/;
const TRANSFORM_SEGMENT_REGEX = /^[a-z]{1,3}_[^/]+$/;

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

export function isValidActvnPublicId(publicId: unknown): publicId is string {
  if (!isValidCloudinaryPublicId(publicId)) return false;
  const trimmed = publicId.trim();
  return trimmed.startsWith('actvn_events/') && trimmed.length >= 15;
}

/**
 * Chuẩn hóa public_id: loại bỏ dấu `/` dư, bỏ đoạn version `v123456/` và phần mở rộng file ảnh nếu có.
 * Nếu chuỗi truyền vào là URL Cloudinary đầy đủ thì tự tách ra public_id.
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
 * Tách chính xác Cloudinary `public_id` từ `secure_url` (giữ nguyên toàn bộ đường dẫn thư mục sau
 * `/image/upload/(transformations/)?(v\d+/)?` và bỏ phần mở rộng file).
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

/**
 * Xác định chính xác public_id của ảnh Check-in hoặc Check-out từ bản ghi participation,
 * tự động fallback tách từ PhotoUrl nếu bản ghi cũ thiếu PhotoPublicId / PhotoPath.
 */
export function resolveParticipationMilestonePublicId(
  part: {
    checkInPhotoPublicId?: string | null;
    checkInPhotoPath?: string | null;
    checkInPhotoUrl?: string | null;
    checkOutPhotoPublicId?: string | null;
    checkOutPhotoPath?: string | null;
    checkOutPhotoUrl?: string | null;
  },
  milestone: 'checkin' | 'checkout'
): string | null {
  const candidates =
    milestone === 'checkin'
      ? [part.checkInPhotoPublicId, part.checkInPhotoPath, part.checkInPhotoUrl]
      : [part.checkOutPhotoPublicId, part.checkOutPhotoPath, part.checkOutPhotoUrl];

  for (const candidate of candidates) {
    const normalized = normalizeCloudinaryPublicId(candidate);
    if (normalized) return normalized;
  }

  return null;
}

/**
 * Gom toàn bộ public_id hợp lệ của đơn phúc khảo từ evidencePhotoPublicIds, evidencePhotoPaths,
 * và fallback tách từ evidencePhotoUrls (lọc trùng & lọc giá trị không hợp lệ).
 */
export function collectAppealEvidencePublicIds(appeal: {
  evidencePhotoPublicIds?: string[];
  evidencePhotoPaths?: string[];
  evidencePhotoUrls?: string[];
}): string[] {
  const unique = new Set<string>();

  const candidates = [
    ...(Array.isArray(appeal.evidencePhotoPublicIds) ? appeal.evidencePhotoPublicIds : []),
    ...(Array.isArray(appeal.evidencePhotoPaths) ? appeal.evidencePhotoPaths : []),
  ];

  for (const rawId of candidates) {
    const normalized = normalizeCloudinaryPublicId(rawId);
    if (normalized) {
      unique.add(normalized);
    }
  }

  if (Array.isArray(appeal.evidencePhotoUrls)) {
    for (const url of appeal.evidencePhotoUrls) {
      const extracted = extractCloudinaryPublicIdFromUrl(url);
      if (extracted) {
        unique.add(extracted);
      }
    }
  }

  return Array.from(unique);
}

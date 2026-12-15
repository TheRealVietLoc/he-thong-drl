import {
  AttendanceLevel,
  EventDoc,
  EventStatus,
  ExcelParsedRow,
  ExcelParseResult,
  MilestoneReviewStatus,
  ParticipationDoc,
  ParticipationStatus,
} from '../types/models';
import { getServerNow } from './serverClock';

export const STUDENT_CODE_REGEX = /^[A-Z0-9_-]{2,32}$/;
export const ACTVN_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@actvn\.edu\.vn$/i;

/**
 * Làm sạch sai số dấu phẩy động, tuyệt đối KHÔNG làm tròn thành số nguyên
 * để bảo toàn các mức điểm thập phân như 0.5, 1.25, 1.5, 2.5...
 */
export function cleanDecimalPoints(val: unknown): number {
  const num = Number(val);
  if (Number.isNaN(num) || !Number.isFinite(num)) return 0;
  return Number(num.toFixed(4));
}

/**
 * Định dạng hiển thị số điểm (giữ nguyên phần thập phân nếu có, ví dụ 1.5 -> "1.5", 10.00 -> "10")
 */
export function formatPoints(val: unknown): string {
  return String(cleanDecimalPoints(val));
}

/**
 * Kiểm tra email phải kết thúc bằng @actvn.edu.vn và tách phần trước dấu @ chuyển thành IN HOA làm studentCode
 */
export function validateAndExtractActvnEmail(email: string | null | undefined): {
  isValid: boolean;
  studentCode: string | null;
  normalizedEmail: string | null;
  errorMessage: string | null;
} {
  if (!email || typeof email !== 'string' || !email.trim()) {
    return {
      isValid: false,
      studentCode: null,
      normalizedEmail: null,
      errorMessage: 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)',
    };
  }

  const trimmed = email.trim();
  if (!ACTVN_EMAIL_REGEX.test(trimmed)) {
    return {
      isValid: false,
      studentCode: null,
      normalizedEmail: null,
      errorMessage: 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)',
    };
  }

  const localPart = trimmed.split('@')[0]?.trim().toUpperCase() || '';
  if (!STUDENT_CODE_REGEX.test(localPart)) {
    return {
      isValid: false,
      studentCode: null,
      normalizedEmail: null,
      errorMessage: `Mã định danh "${localPart}" từ email không đúng định dạng quy định.`,
    };
  }

  return {
    isValid: true,
    studentCode: localPart,
    normalizedEmail: trimmed.toLowerCase(),
    errorMessage: null,
  };
}

/**
 * Dịch toàn bộ mã lỗi phổ biến của Firebase Auth sang thông báo tiếng Việt dễ hiểu
 */
export function translateFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  const combined = `${code} ${rawMessage}`.toLowerCase();

  if (
    combined.includes('auth/invalid-credential') ||
    combined.includes('auth/wrong-password') ||
    combined.includes('auth/invalid-login-credentials')
  ) {
    return 'Email hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.';
  }
  if (combined.includes('auth/user-not-found')) {
    return 'Tài khoản chưa được cấp trên hệ thống.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'Email này đã được đăng ký trước đó. Nếu bạn chưa từng tạo tài khoản, hãy bấm "Quên mật khẩu?" để lấy lại tài khoản qua hộp thư trường.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Mật khẩu quá yếu. Vui lòng đặt mật khẩu có ít nhất 6 ký tự.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Địa chỉ email không đúng định dạng. Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn).';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Bạn đã gửi quá nhiều yêu cầu liên tiếp. Vui lòng đợi vài phút rồi thử lại.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'Tài khoản này đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên hệ thống.';
  }
  if (combined.includes('auth/requires-recent-login')) {
    return 'Phiên đăng nhập đã cũ. Vui lòng nhập lại mật khẩu hiện tại để xác thực trước khi đổi mật khẩu.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Lỗi kết nối mạng. Vui lòng kiểm tra đường truyền Internet và thử lại.';
  }
  if (combined.includes('auth/operation-not-allowed')) {
    return 'Phương thức đăng nhập Email/Mật khẩu chưa được bật trong mục Authentication trên Firebase Console.';
  }

  return rawMessage || 'Đã xảy ra lỗi xác thực. Vui lòng thử lại.';
}

/**
 * Lưu và đọc tạm thông tin đăng ký { fullName, className } trong localStorage theo khóa gắn với email
 */
export function getPendingRegistrationKey(email: string): string {
  return `actvn_pending_reg_${email.trim().toLowerCase()}`;
}

export function savePendingRegistrationProfile(
  email: string,
  fullName: string,
  className: string
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const key = getPendingRegistrationKey(email);
    window.localStorage.setItem(
      key,
      JSON.stringify({
        fullName: fullName.trim().replace(/\s+/g, ' '),
        className: className.trim().toUpperCase(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPendingRegistrationProfile(
  email: string
): { fullName: string; className: string } | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const key = getPendingRegistrationKey(email);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fullName?: string; className?: string };
    if (parsed && parsed.fullName && parsed.className) {
      return {
        fullName: String(parsed.fullName).trim(),
        className: String(parsed.className).trim().toUpperCase(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPendingRegistrationProfile(email: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(getPendingRegistrationKey(email));
  } catch {
    // Ignore errors
  }
}

/**
 * Chuẩn hóa Mã sinh viên: cắt khoảng trắng thừa, viết IN HOA
 */
export function normalizeStudentCode(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

/**
 * Kiểm tra định dạng Mã sinh viên hợp lệ
 */
export function isValidStudentCodeFormat(code: string): boolean {
  return STUDENT_CODE_REGEX.test(code);
}

/**
 * Tính mốc thời gian hết hạn ảnh minh chứng = finalizedAt + 7 ngày cố định
 */
export function computeImagesExpireAt(finalizedAtDate: Date): Date {
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  return new Date(finalizedAtDate.getTime() + SEVEN_DAYS_MS);
}

/**
 * Kiểm tra quyền thay đổi vai trò Admin (chặn tuyệt đối Admin tự gỡ quyền của chính mình)
 */
export function canAdminToggleRole(
  actorStudentCode: string,
  targetStudentCode: string
): { allowed: boolean; reason: string | null } {
  const actor = normalizeStudentCode(actorStudentCode);
  const target = normalizeStudentCode(targetStudentCode);
  if (!actor || !target) {
    return { allowed: false, reason: 'Thiếu mã định danh tài khoản.' };
  }
  if (actor === target) {
    return {
      allowed: false,
      reason:
        'Bạn không thể tự thu hồi hoặc thay đổi quyền Admin của chính mình để tránh mất quyền quản trị hệ thống.',
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Tính toán mức độ tham gia (full / half / none) và số điểm thực nhận (earnedPoints, giữ nguyên số thập phân)
 * dựa trên trạng thái duyệt của 2 mốc Check-in và Check-out.
 */
export function computeAttendanceAndPoints(
  checkInStatus: MilestoneReviewStatus | null | undefined,
  checkOutStatus: MilestoneReviewStatus | null | undefined,
  eventPoints: number
): {
  attendanceLevel: AttendanceLevel;
  earnedPoints: number;
  overallStatus: ParticipationStatus;
  resultLabel: 'Tham gia đủ' | 'Tham gia một nửa' | 'Chưa tham gia';
  hasPendingMilestone: boolean;
} {
  const ci = checkInStatus || 'none';
  const co = checkOutStatus || 'none';
  const basePts = cleanDecimalPoints(eventPoints);
  const hasPendingMilestone = ci === 'pending_review' || co === 'pending_review';

  if (ci === 'approved' && co === 'approved') {
    return {
      attendanceLevel: 'full',
      earnedPoints: basePts,
      overallStatus: 'approved',
      resultLabel: 'Tham gia đủ',
      hasPendingMilestone: false,
    };
  }

  if (ci === 'approved' || co === 'approved') {
    return {
      attendanceLevel: 'half',
      earnedPoints: cleanDecimalPoints(basePts / 2),
      overallStatus: 'approved',
      resultLabel: 'Tham gia một nửa',
      hasPendingMilestone,
    };
  }

  if (hasPendingMilestone) {
    return {
      attendanceLevel: 'none',
      earnedPoints: 0,
      overallStatus: 'pending_review',
      resultLabel: 'Chưa tham gia',
      hasPendingMilestone: true,
    };
  }

  if (ci === 'rejected' || co === 'rejected') {
    return {
      attendanceLevel: 'none',
      earnedPoints: 0,
      overallStatus: 'rejected',
      resultLabel: 'Chưa tham gia',
      hasPendingMilestone: false,
    };
  }

  return {
    attendanceLevel: 'none',
    earnedPoints: 0,
    overallStatus: 'registered',
    resultLabel: 'Chưa tham gia',
    hasPendingMilestone: false,
  };
}

/**
 * Trả về mức điểm rèn luyện tối đa (100%) áp dụng cho riêng bản ghi tham gia của sinh viên
 * (ưu tiên customMaxPoints nếu Admin đã cấu hình riêng, ngược lại dùng điểm mặc định của sự kiện).
 */
export function getEffectiveEventPointsForParticipation(
  p: ParticipationDoc | null | undefined,
  eventPoints: number
): number {
  if (
    p &&
    typeof p.customMaxPoints === 'number' &&
    Number.isFinite(p.customMaxPoints) &&
    p.customMaxPoints >= 0
  ) {
    return cleanDecimalPoints(p.customMaxPoints);
  }
  return cleanDecimalPoints(eventPoints);
}

/**
 * Trả về thông tin kết quả tham gia & điểm rèn luyện (số thập phân chính xác) của 1 bản ghi ParticipationDoc
 */
export function getParticipationResultSummary(
  p: ParticipationDoc | null | undefined,
  eventPoints: number
): {
  attendanceLevel: AttendanceLevel;
  resultLabel: 'Tham gia đủ' | 'Tham gia một nửa' | 'Chưa tham gia';
  earnedPoints: number;
  maxPoints: number;
  hasCustomMaxPoints: boolean;
} {
  const defaultPts = cleanDecimalPoints(eventPoints);
  const maxPoints = getEffectiveEventPointsForParticipation(p, defaultPts);
  const hasCustomMaxPoints = Boolean(
    p &&
      typeof p.customMaxPoints === 'number' &&
      Number.isFinite(p.customMaxPoints) &&
      p.customMaxPoints >= 0 &&
      cleanDecimalPoints(p.customMaxPoints) !== defaultPts
  );

  if (!p) {
    return {
      attendanceLevel: 'none',
      resultLabel: 'Chưa tham gia',
      earnedPoints: 0,
      maxPoints,
      hasCustomMaxPoints: false,
    };
  }

  if (p.attendanceLevel === 'full') {
    const pts =
      typeof p.earnedPoints === 'number' ? cleanDecimalPoints(p.earnedPoints) : maxPoints;
    return {
      attendanceLevel: 'full',
      resultLabel: 'Tham gia đủ',
      earnedPoints: pts,
      maxPoints,
      hasCustomMaxPoints,
    };
  }

  if (p.attendanceLevel === 'half') {
    const pts =
      typeof p.earnedPoints === 'number'
        ? cleanDecimalPoints(p.earnedPoints)
        : cleanDecimalPoints(maxPoints / 2);
    return {
      attendanceLevel: 'half',
      resultLabel: 'Tham gia một nửa',
      earnedPoints: pts,
      maxPoints,
      hasCustomMaxPoints,
    };
  }

  // Kiểm tra theo checkInStatus / checkOutStatus nếu có
  if (p.checkInStatus === 'approved' && p.checkOutStatus === 'approved') {
    return {
      attendanceLevel: 'full',
      resultLabel: 'Tham gia đủ',
      earnedPoints: maxPoints,
      maxPoints,
      hasCustomMaxPoints,
    };
  }
  if (p.checkInStatus === 'approved' || p.checkOutStatus === 'approved') {
    return {
      attendanceLevel: 'half',
      resultLabel: 'Tham gia một nửa',
      earnedPoints: cleanDecimalPoints(maxPoints / 2),
      maxPoints,
      hasCustomMaxPoints,
    };
  }

  // Tương thích ngược với các bản ghi cũ (Excel import hoặc manual cũ có status == 'approved')
  if (p.status === 'approved' && p.attendanceLevel !== 'none') {
    const pts =
      typeof p.earnedPoints === 'number' ? cleanDecimalPoints(p.earnedPoints) : maxPoints;
    return {
      attendanceLevel: 'full',
      resultLabel: 'Tham gia đủ',
      earnedPoints: pts,
      maxPoints,
      hasCustomMaxPoints,
    };
  }

  return {
    attendanceLevel: 'none',
    resultLabel: 'Chưa tham gia',
    earnedPoints: 0,
    maxPoints,
    hasCustomMaxPoints,
  };
}

/**
 * Tính tổng điểm rèn luyện trong học kỳ đang chọn (bảo toàn tuyệt đối số thập phân như 0.5, 1.5, 2.5...)
 */
export function calculateApprovedPointsForSemester(
  participations: ParticipationDoc[],
  eventsById: Record<string, EventDoc>,
  semesterId: string
): number {
  const rawSum = participations.reduce((sum, p) => {
    if (p.semesterId !== semesterId) {
      return sum;
    }
    const evt = eventsById[p.eventId];
    const basePts = evt ? cleanDecimalPoints(evt.points) : 0;
    const summary = getParticipationResultSummary(p, basePts);
    if (summary.earnedPoints > 0) {
      return sum + summary.earnedPoints;
    }
    return sum;
  }, 0);

  return cleanDecimalPoints(rawSum);
}

/**
 * Chuyển đổi Timestamp của Firestore hoặc Date hoặc chuỗi sang đối tượng Date
 */
export function toDateObject(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate();
  }
  if (
    typeof val === 'object' &&
    val !== null &&
    'seconds' in val &&
    typeof (val as { seconds: number }).seconds === 'number'
  ) {
    return new Date((val as { seconds: number }).seconds * 1000);
  }
  if (typeof val === 'string' || typeof val === 'number') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/**
 * Định dạng ngày giờ tiếng Việt (DD/MM/YYYY HH:mm hoặc DD/MM/YYYY)
 */
export function formatDateVN(val: unknown, includeTime = false): string {
  const d = toDateObject(val);
  if (!d) return '—';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  if (!includeTime) {
    return `${day}/${month}/${year}`;
  }
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

/**
 * Định dạng ngày giờ có giây cho Watermark: dd/MM/yyyy HH:mm:ss
 */
export function formatWatermarkTimestamp(val: unknown): string {
  const d = toDateObject(val) || new Date();
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
}

/**
 * Tạo chuỗi Watermark chuẩn: Họ và tên | MSSV | dd/MM/yyyy HH:mm:ss | CHECK-IN (hoặc CHECK-OUT)
 */
export function buildWatermarkText(
  fullName: string,
  studentCode: string,
  milestone: 'CHECK-IN' | 'CHECK-OUT',
  capturedAt: Date = new Date()
): string {
  const cleanName = fullName.trim() || studentCode;
  const cleanCode = normalizeStudentCode(studentCode);
  return `${cleanName} | ${cleanCode} | ${formatWatermarkTimestamp(capturedAt)} | ${milestone}`;
}

export function toDatetimeLocalInputString(val: unknown): string {
  const d = toDateObject(val);
  if (!d) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

/**
 * Gợi ý hạn đóng đăng ký mặc định khi tạo sự kiện mới: 22:00 ngày hôm trước ngày diễn ra sự kiện
 */
export function computeDefaultRegistrationEndAt(eventDateVal: unknown): Date {
  const evtDate = toDateObject(eventDateVal) || new Date(Date.now() + 24 * 60 * 60 * 1000);
  const prevDay = new Date(evtDate.getTime());
  prevDay.setDate(prevDay.getDate() - 1);
  prevDay.setHours(22, 0, 0, 0);
  return prevDay;
}

/**
 * Tính trạng thái hiệu lực của sự kiện theo giờ máy chủ:
 * Nếu status === 'upcoming' nhưng serverNow >= eventDate thì tự động chuyển sang 'ongoing'
 */
export function getEffectiveEventStatus(
  evt: Pick<EventDoc, 'status' | 'eventDate'>,
  serverNow: Date = getServerNow()
): EventStatus {
  if (evt.status === 'upcoming') {
    const evtDate = toDateObject(evt.eventDate);
    if (evtDate && serverNow.getTime() >= evtDate.getTime()) {
      return 'ongoing';
    }
  }
  return evt.status;
}

export interface AttendanceWindowState {
  isOpen: boolean;
  phase: 'not_configured' | 'upcoming' | 'open' | 'expired';
  badge: 'Sắp mở' | 'Đang mở' | 'Đã đóng';
  label: string;
  detail: string;
}

/**
 * Đánh giá khung thời gian mở cổng linh hoạt (hỗ trợ Công tắc Bật/Tắt + Thời gian mở + Thời gian đóng hoặc thời lượng phút)
 */
export function evaluateFlexibleWindow(params: {
  isToggleOpen: boolean | undefined;
  startAt?: unknown;
  endAt?: unknown;
  durationMinutes?: number | null;
  defaultOpenWhenUndefined?: boolean;
  now?: Date;
}): AttendanceWindowState {
  const now = params.now || getServerNow();
  const nowMs = now.getTime();
  const isEnabled =
    params.isToggleOpen !== undefined
      ? Boolean(params.isToggleOpen)
      : Boolean(params.defaultOpenWhenUndefined);

  const startDate = toDateObject(params.startAt);
  let endDate = toDateObject(params.endAt);
  if (!endDate && startDate && Number(params.durationMinutes || 0) > 0) {
    endDate = new Date(startDate.getTime() + Number(params.durationMinutes) * 60 * 1000);
  }

  if (!isEnabled) {
    return {
      isOpen: false,
      phase: 'not_configured',
      badge: 'Đã đóng',
      label: 'Đã đóng',
      detail:
        startDate && endDate
          ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
          : '',
    };
  }

  if (startDate && nowMs < startDate.getTime()) {
    return {
      isOpen: false,
      phase: 'upcoming',
      badge: 'Sắp mở',
      label: 'Chưa tới giờ mở',
      detail: endDate
        ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
        : formatDateVN(startDate, true),
    };
  }

  if (endDate && nowMs > endDate.getTime()) {
    return {
      isOpen: false,
      phase: 'expired',
      badge: 'Đã đóng',
      label: 'Đã đóng',
      detail: formatDateVN(endDate, true),
    };
  }

  if (endDate) {
    const remainingMin = Math.max(1, Math.ceil((endDate.getTime() - nowMs) / 60000));
    const remainingText =
      remainingMin >= 60
        ? `còn ${Math.floor(remainingMin / 60)}h ${remainingMin % 60}p`
        : `còn ${remainingMin} phút`;
    return {
      isOpen: true,
      phase: 'open',
      badge: 'Đang mở',
      label: `Đang mở (${remainingText})`,
      detail: startDate
        ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
        : formatDateVN(endDate, true),
    };
  }

  return {
    isOpen: true,
    phase: 'open',
    badge: 'Đang mở',
    label: 'Đang mở',
    detail: startDate ? formatDateVN(startDate, true) : '',
  };
}

function evaluateMilestoneGateWindow(params: {
  eventStatus: EventStatus;
  isToggleOpen: boolean;
  startAt?: unknown;
  endAt?: unknown;
  durationMinutes?: number | null;
  serverNow?: Date;
}): AttendanceWindowState {
  const now = params.serverNow || getServerNow();
  const nowMs = now.getTime();

  if (params.eventStatus === 'finalized') {
    return {
      isOpen: false,
      phase: 'expired',
      badge: 'Đã đóng',
      label: 'Đã đóng',
      detail: '',
    };
  }

  const startDate = toDateObject(params.startAt);
  let endDate = toDateObject(params.endAt);
  if (!endDate && startDate && Number(params.durationMinutes || 0) > 0) {
    endDate = new Date(startDate.getTime() + Number(params.durationMinutes) * 60 * 1000);
  }

  const inScheduledWindow =
    startDate !== null &&
    nowMs >= startDate.getTime() &&
    (endDate === null || nowMs <= endDate.getTime());

  const isOpen = Boolean(params.isToggleOpen) || inScheduledWindow;

  if (isOpen) {
    if (endDate && nowMs <= endDate.getTime()) {
      const remainingMin = Math.max(1, Math.ceil((endDate.getTime() - nowMs) / 60000));
      const remainingText =
        remainingMin >= 60
          ? `còn ${Math.floor(remainingMin / 60)}h ${remainingMin % 60}p`
          : `còn ${remainingMin} phút`;
      return {
        isOpen: true,
        phase: 'open',
        badge: 'Đang mở',
        label: `Đang mở (${remainingText})`,
        detail: startDate
          ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
          : formatDateVN(endDate, true),
      };
    }

    return {
      isOpen: true,
      phase: 'open',
      badge: 'Đang mở',
      label: 'Đang mở',
      detail:
        startDate && endDate
          ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
          : startDate
          ? formatDateVN(startDate, true)
          : '',
    };
  }

  if (startDate && nowMs < startDate.getTime()) {
    return {
      isOpen: false,
      phase: 'upcoming',
      badge: 'Sắp mở',
      label: 'Chưa tới giờ mở',
      detail: endDate
        ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
        : formatDateVN(startDate, true),
    };
  }

  if (endDate && nowMs > endDate.getTime()) {
    return {
      isOpen: false,
      phase: 'expired',
      badge: 'Đã đóng',
      label: 'Đã đóng',
      detail: startDate
        ? `${formatDateVN(startDate, true)} → ${formatDateVN(endDate, true)}`
        : formatDateVN(endDate, true),
    };
  }

  return {
    isOpen: false,
    phase: 'not_configured',
    badge: 'Đã đóng',
    label: 'Đã đóng',
    detail: '',
  };
}

/**
 * Đánh giá trạng thái cổng Check-in theo giờ máy chủ (Mức 2)
 */
export function evaluateCheckInWindow(
  evt: EventDoc,
  serverNow: Date = getServerNow()
): AttendanceWindowState {
  return evaluateMilestoneGateWindow({
    eventStatus: getEffectiveEventStatus(evt, serverNow),
    isToggleOpen: Boolean(evt.isCheckInOpen),
    startAt: evt.checkInStartAt,
    endAt: evt.checkInEndAt,
    durationMinutes: evt.checkInDurationMinutes,
    serverNow,
  });
}

/**
 * Đánh giá trạng thái cổng Check-out theo giờ máy chủ (Mức 2)
 */
export function evaluateCheckOutWindow(
  evt: EventDoc,
  serverNow: Date = getServerNow()
): AttendanceWindowState {
  return evaluateMilestoneGateWindow({
    eventStatus: getEffectiveEventStatus(evt, serverNow),
    isToggleOpen: Boolean(evt.isCheckOutOpen),
    startAt: evt.checkOutStartAt,
    endAt: evt.checkOutEndAt,
    durationMinutes: evt.checkOutDurationMinutes,
    serverNow,
  });
}

/**
 * Tính toán giá trị cập nhật lịch hẹn khi Admin bấm nút Tắt thủ công cổng Check-in / Check-out
 */
export function resolveManualGateCloseUpdate(params: {
  startAt: unknown;
  endAt?: unknown;
  serverNow?: Date;
}): {
  mode: 'end_now' | 'clear_schedule';
  nextStartAt: Date | null;
  nextEndAt: Date | null;
} {
  const now = params.serverNow || getServerNow();
  const startDate = toDateObject(params.startAt);
  if (startDate && now.getTime() >= startDate.getTime()) {
    return {
      mode: 'end_now',
      nextStartAt: startDate,
      nextEndAt: now,
    };
  }
  return {
    mode: 'clear_schedule',
    nextStartAt: null,
    nextEndAt: null,
  };
}

/**
 * Đánh giá trạng thái cổng Đăng ký của 1 sự kiện
 */
export function evaluateEventRegistrationWindow(
  evt: EventDoc,
  now: Date = getServerNow()
): AttendanceWindowState {
  const effectiveStatus = getEffectiveEventStatus(evt, now);
  if (effectiveStatus === 'finalized' || effectiveStatus === 'reviewing') {
    return {
      isOpen: false,
      phase: 'expired',
      badge: 'Đã đóng',
      label: 'Đã đóng đăng ký',
      detail: '',
    };
  }
  return evaluateFlexibleWindow({
    isToggleOpen: evt.isRegistrationOpen,
    startAt: evt.registrationStartAt,
    endAt: evt.registrationEndAt,
    defaultOpenWhenUndefined: effectiveStatus === 'upcoming' || effectiveStatus === 'ongoing',
    now,
  });
}

export function evaluateAttendanceWindow(
  startAt: unknown,
  durationMinutes: number | null | undefined,
  fallbackIsOpen: boolean,
  now: Date = getServerNow(),
  endAt?: unknown
): AttendanceWindowState {
  return evaluateFlexibleWindow({
    isToggleOpen: fallbackIsOpen,
    startAt,
    endAt,
    durationMinutes,
    defaultOpenWhenUndefined: fallbackIsOpen,
    now,
  });
}

/**
 * Tạo dữ liệu bảng Xuất Excel danh sách tham gia (9 cột chuẩn theo PHẦN 4.3)
 */
export interface ExportParticipationExcelRow {
  STT: number;
  'Mã sinh viên': string;
  'Họ và tên': string;
  Lớp: string;
  'Thời gian đăng ký': string;
  'Thời gian Check-in': string;
  'Thời gian Check-out': string;
  'Kết quả tham gia': 'Tham gia đủ' | 'Tham gia một nửa' | 'Chưa tham gia';
  'Điểm rèn luyện': number;
}

export function buildExportParticipationExcelRows(
  event: EventDoc,
  eventParticipations: ParticipationDoc[]
): ExportParticipationExcelRow[] {
  const sorted = [...eventParticipations].sort((a, b) =>
    a.studentCode.localeCompare(b.studentCode)
  );

  return sorted.map((p, idx) => {
    const summary = getParticipationResultSummary(p, event.points);
    const regTime = p.registeredAt ? formatDateVN(p.registeredAt, true) : '—';
    const ciTime = p.checkInAt ? formatDateVN(p.checkInAt, true) : '—';
    const coTime = p.checkOutAt ? formatDateVN(p.checkOutAt, true) : '—';

    return {
      STT: idx + 1,
      'Mã sinh viên': p.studentCode,
      'Họ và tên': p.fullName,
      Lớp: p.className,
      'Thời gian đăng ký': regTime,
      'Thời gian Check-in': ciTime,
      'Thời gian Check-out': coTime,
      'Kết quả tham gia': summary.resultLabel,
      'Điểm rèn luyện': summary.earnedPoints,
    };
  });
}

/**
 * Chuẩn hóa chuỗi tiêu đề cột để so khớp linh hoạt
 */
function normalizeHeaderCell(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  return String(cell)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Phân tích mảng 2 chiều đọc từ sheet Excel theo đúng quy tắc thực tế:
 * - Tự động quét qua dòng tiêu đề tên sự kiện phía trên và các dòng trống, định vị đúng dòng tiêu đề cột có chứa "Mã sinh viên".
 * - Đọc chính xác 6 cột: STT, Mã sinh viên, Họ và tên, Lớp, Có mặt, Ghi chú.
 * - Chuẩn hóa Mã sinh viên (cắt khoảng trắng thừa, viết IN HOA).
 * - Chỉ lấy trạng thái approved cho các dòng có cột Có mặt là "X" (không phân biệt hoa/thường); lưu kèm nội dung cột Ghi chú.
 * - Phát hiện dòng lỗi (thiếu mã SV, sai định dạng, thiếu họ tên/lớp) và dòng trùng lặp trong file.
 */
const EXCEL_HALF_ATTENDANCE_MARKS = new Set(['-', '–', '—']);

/**
 * Phân loại giá trị ô trong cột "Có mặt" khi Import Excel:
 * - 'X' / 'x' -> Tham gia đủ ('full')
 * - '-' / '–' / '—' -> Tham gia nửa buổi ('half')
 * - '' (trống) -> Đăng ký nhưng không tham gia ('none')
 * - Giá trị khác -> Không hợp lệ (isRecognized: false)
 */
export function classifyExcelAttendanceCell(cellValue: unknown): {
  rawNormalized: string;
  attendanceLevel: AttendanceLevel;
  isAttended: boolean;
  isRecognized: boolean;
} {
  const rawNormalized = String(cellValue ?? '').trim();
  if (!rawNormalized) {
    return {
      rawNormalized: '',
      attendanceLevel: 'none',
      isAttended: false,
      isRecognized: true,
    };
  }
  if (rawNormalized.toUpperCase() === 'X') {
    return {
      rawNormalized,
      attendanceLevel: 'full',
      isAttended: true,
      isRecognized: true,
    };
  }
  if (EXCEL_HALF_ATTENDANCE_MARKS.has(rawNormalized)) {
    return {
      rawNormalized,
      attendanceLevel: 'half',
      isAttended: true,
      isRecognized: true,
    };
  }
  return {
    rawNormalized,
    attendanceLevel: 'none',
    isAttended: false,
    isRecognized: false,
  };
}

/**
 * Tính chính xác trạng thái và điểm rèn luyện cho 1 dòng Import Excel:
 * - 'full' ('X'/'x'): status='approved', earnedPoints=maxPoints, checkInStatus='approved', checkOutStatus='approved'
 * - 'half' ('-'/'–'/'—'): status='approved', earnedPoints=maxPoints / 2 (không làm tròn),
 *   giữ nguyên logic đọc cột Ghi chú để gán đúng checkInStatus / checkOutStatus
 * - 'none' (trống): status='registered', earnedPoints=0, checkInStatus='none', checkOutStatus='none'
 */
export function resolveExcelImportParticipationFields(params: {
  attendanceLevel: AttendanceLevel;
  maxPoints: number;
  note?: string;
}): {
  status: 'approved' | 'registered';
  attendanceLevel: AttendanceLevel;
  earnedPoints: number;
  checkInStatus: MilestoneReviewStatus;
  checkOutStatus: MilestoneReviewStatus;
} {
  const safeMaxPoints = cleanDecimalPoints(Math.max(0, Number(params.maxPoints) || 0));

  if (params.attendanceLevel === 'full') {
    return {
      status: 'approved',
      attendanceLevel: 'full',
      earnedPoints: safeMaxPoints,
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
    };
  }

  if (params.attendanceLevel === 'half') {
    const cleanNote = (params.note || '').trim();
    const isMissingCheckIn =
      /thiếu\s*check[\s-]?in|chưa\s*check[\s-]?in|không\s*check[\s-]?in/i.test(cleanNote);
    return {
      status: 'approved',
      attendanceLevel: 'half',
      earnedPoints: cleanDecimalPoints(safeMaxPoints / 2),
      checkInStatus: isMissingCheckIn ? 'none' : 'approved',
      checkOutStatus: isMissingCheckIn ? 'approved' : 'none',
    };
  }

  return {
    status: 'registered',
    attendanceLevel: 'none',
    earnedPoints: 0,
    checkInStatus: 'none',
    checkOutStatus: 'none',
  };
}

export function parseAttendanceSheetRows(sheetRows: unknown[][]): ExcelParseResult {
  if (!Array.isArray(sheetRows) || sheetRows.length === 0) {
    return {
      headerRowIndex: null,
      detectedEventTitle: null,
      rows: [],
      validAttendedCount: 0,
      skippedAbsentCount: 0,
      errorCount: 0,
      duplicateCount: 0,
      fatalError: 'File Excel trống hoặc không có dữ liệu.',
    };
  }

  let headerRowIdx = -1;
  let detectedTitle: string | null = null;

  for (let r = 0; r < sheetRows.length; r++) {
    const row = sheetRows[r];
    if (!Array.isArray(row)) continue;

    const normalizedCells = row.map(normalizeHeaderCell);
    const hasStudentCodeCol = normalizedCells.some(
      (c) => c === 'mã sinh viên' || c.includes('mã sinh viên') || c === 'masv' || c === 'mã sv'
    );

    if (hasStudentCodeCol) {
      headerRowIdx = r;
      break;
    }

    if (!detectedTitle) {
      const nonEmptyCell = row
        .map((c) => (c !== null && c !== undefined ? String(c).trim() : ''))
        .find((c) => c.length > 0);
      if (nonEmptyCell) {
        detectedTitle = nonEmptyCell;
      }
    }
  }

  if (headerRowIdx === -1) {
    return {
      headerRowIndex: null,
      detectedEventTitle: detectedTitle,
      rows: [],
      validAttendedCount: 0,
      skippedAbsentCount: 0,
      errorCount: 0,
      duplicateCount: 0,
      fatalError:
        'Không tìm thấy dòng tiêu đề cột chứa "Mã sinh viên". Vui lòng kiểm tra file Excel có đủ 6 cột: STT, Mã sinh viên, Họ và tên, Lớp, Có mặt, Ghi chú.',
    };
  }

  const headerRow = sheetRows[headerRowIdx].map(normalizeHeaderCell);

  const findColIdx = (predicates: ((h: string) => boolean)[], fallbackIdx: number): number => {
    for (const pred of predicates) {
      const idx = headerRow.findIndex(pred);
      if (idx !== -1) return idx;
    }
    return fallbackIdx;
  };

  const colStt = findColIdx([(h) => h === 'stt' || h.includes('số thứ tự')], 0);
  const colStudentCode = findColIdx(
    [(h) => h === 'mã sinh viên' || h.includes('mã sinh viên') || h === 'mã sv'],
    1
  );
  const colFullName = findColIdx(
    [(h) => h === 'họ và tên' || h.includes('họ và tên') || h === 'họ tên'],
    2
  );
  const colClassName = findColIdx([(h) => h === 'lớp' || h.includes('lớp')], 3);
  const colAttended = findColIdx([(h) => h === 'có mặt' || h.includes('có mặt')], 4);
  const colNote = findColIdx([(h) => h === 'ghi chú' || h.includes('ghi chú')], 5);

  const parsedRows: ExcelParsedRow[] = [];
  const seenCodes = new Set<string>();

  let validAttendedCount = 0;
  let skippedAbsentCount = 0;
  let errorCount = 0;
  let duplicateCount = 0;

  for (let r = headerRowIdx + 1; r < sheetRows.length; r++) {
    const row = sheetRows[r];
    if (!Array.isArray(row)) continue;

    const rawStt = row[colStt] !== undefined && row[colStt] !== null ? String(row[colStt]).trim() : '';
    const rawCode =
      row[colStudentCode] !== undefined && row[colStudentCode] !== null
        ? String(row[colStudentCode]).trim()
        : '';
    const fullName =
      row[colFullName] !== undefined && row[colFullName] !== null
        ? String(row[colFullName]).trim().replace(/\s+/g, ' ')
        : '';
    const className =
      row[colClassName] !== undefined && row[colClassName] !== null
        ? String(row[colClassName]).trim().toUpperCase()
        : '';
    const rawAttended =
      row[colAttended] !== undefined && row[colAttended] !== null
        ? String(row[colAttended]).trim()
        : '';
    const note =
      row[colNote] !== undefined && row[colNote] !== null ? String(row[colNote]).trim() : '';

    if (!rawStt && !rawCode && !fullName && !className && !rawAttended && !note) {
      continue;
    }

    const normalizedCode = normalizeStudentCode(rawCode);
    const attendanceCell = classifyExcelAttendanceCell(row[colAttended]);
    const isAttended = attendanceCell.isAttended;
    const attendanceLevel = attendanceCell.attendanceLevel;

    const errors: string[] = [];
    let isDuplicate = false;

    if (!normalizedCode) {
      errors.push('Thiếu Mã sinh viên');
    } else if (!isValidStudentCodeFormat(normalizedCode)) {
      errors.push('Mã sinh viên sai định dạng (chỉ gồm chữ cái, số, dấu gạch ngang)');
    } else if (seenCodes.has(normalizedCode)) {
      isDuplicate = true;
      errors.push(`Trùng lặp Mã sinh viên "${normalizedCode}" trong cùng file`);
    } else {
      seenCodes.add(normalizedCode);
    }

    if (!fullName) {
      errors.push('Thiếu Họ và tên');
    }

    if (!className) {
      errors.push('Thiếu Lớp');
    }

    if (!attendanceCell.isRecognized) {
      errors.push(
        `Cột "Có mặt" có giá trị lạ "${rawAttended}" (chỉ chấp nhận "X", "-" hoặc để trống)`
      );
    }

    const isValid = errors.length === 0;
    if (isDuplicate) {
      duplicateCount++;
    }
    if (!isValid) {
      errorCount++;
    } else if (isAttended) {
      validAttendedCount++;
    } else {
      skippedAbsentCount++;
    }

    parsedRows.push({
      rowIndex: r + 1,
      stt: rawStt || String(parsedRows.length + 1),
      rawStudentCode: rawCode,
      studentCode: normalizedCode,
      fullName,
      className,
      rawAttended,
      isAttended,
      attendanceLevel,
      note,
      isValid,
      isDuplicate,
      errorReason: errors.length > 0 ? errors.join('; ') : null,
    });
  }

  return {
    headerRowIndex: headerRowIdx + 1,
    detectedEventTitle: detectedTitle,
    rows: parsedRows,
    validAttendedCount,
    skippedAbsentCount,
    errorCount,
    duplicateCount,
    fatalError: null,
  };
}

/**
 * Chuyển đổi URL ảnh Cloudinary sang URL ảnh thu nhỏ tối ưu băng thông cho bảng Admin:
 * thay '/upload/' thành '/upload/w_240,c_limit,q_auto,f_auto/'
 */
export function getOptimizedCloudinaryThumbnailUrl(
  url: string | null | undefined
): string {
  if (!url) return '';
  if (url.includes('/upload/w_240,c_limit,q_auto,f_auto/')) return url;
  if (url.includes('/upload/')) {
    return url.replace('/upload/', '/upload/w_240,c_limit,q_auto,f_auto/');
  }
  return url;
}

export interface BrowserPushNotificationCandidate {
  key: string;
  eventId: string;
  title: string;
  body: string;
  category: 'registration_open' | 'checkin_open' | 'checkout_open' | 'milestone_review';
}

const PUSHED_NOTIFICATIONS_STORAGE_PREFIX = 'actvn_pushed_notifications_v1_';
const PUSH_PREF_STORAGE_PREFIX = 'actvn_push_enabled_v1_';

export function loadPushedNotificationKeys(studentCode: string): Set<string> {
  if (typeof window === 'undefined' || !studentCode) return new Set();
  try {
    const raw = window.localStorage.getItem(
      `${PUSHED_NOTIFICATIONS_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`
    );
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Ignore storage parse errors
  }
  return new Set();
}

export function savePushedNotificationKeys(studentCode: string, keys: Set<string>): void {
  if (typeof window === 'undefined' || !studentCode) return;
  try {
    const arr = Array.from(keys).slice(-300);
    window.localStorage.setItem(
      `${PUSHED_NOTIFICATIONS_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`,
      JSON.stringify(arr)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadBrowserNotificationEnabledPref(studentCode: string): boolean {
  if (typeof window === 'undefined' || !studentCode) return true;
  try {
    const raw = window.localStorage.getItem(
      `${PUSH_PREF_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`
    );
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveBrowserNotificationEnabledPref(studentCode: string, enabled: boolean): void {
  if (typeof window === 'undefined' || !studentCode) return;
  try {
    window.localStorage.setItem(
      `${PUSH_PREF_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`,
      enabled ? 'true' : 'false'
    );
  } catch {
    // Ignore storage errors
  }
}

export interface StudentWebNotificationItem {
  key: string;
  eventId: string;
  title: string;
  body: string;
  category:
    | 'registration_open'
    | 'checkin_open'
    | 'checkout_open'
    | 'milestone_review'
    | 'default_password'
    | 'appeal_result';
  createdAt: number;
  isRead: boolean;
}

export const DEFAULT_PASSWORD_REMINDER_KEY = 'default_password_reminder';
const WEB_NOTIFICATIONS_STORAGE_PREFIX = 'actvn_web_notifications_v1_';
const DEFAULT_PASSWORD_FLAG_PREFIX = 'actvn_default_pw_flag_v1_';

export function isUsingDefaultPassword(email: string, password: string): boolean {
  if (!email || !password) return false;
  const localPart = email.trim().toLowerCase().split('@')[0] || '';
  return Boolean(localPart) && password === localPart;
}

export function getDefaultPasswordFlagStorageKey(studentCode: string): string {
  return `${DEFAULT_PASSWORD_FLAG_PREFIX}${normalizeStudentCode(studentCode)}`;
}

export function loadDefaultPasswordFlag(studentCode: string): boolean {
  if (typeof window === 'undefined' || !studentCode) return false;
  try {
    return window.localStorage.getItem(getDefaultPasswordFlagStorageKey(studentCode)) === '1';
  } catch {
    return false;
  }
}

export function saveDefaultPasswordFlag(studentCode: string, isDefault: boolean): void {
  if (typeof window === 'undefined' || !studentCode) return;
  try {
    const key = getDefaultPasswordFlagStorageKey(studentCode);
    if (isDefault) {
      window.localStorage.setItem(key, '1');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function removeDefaultPasswordReminderNotification(
  studentCode: string,
  items: StudentWebNotificationItem[]
): StudentWebNotificationItem[] {
  const filtered = items.filter((item) => item.key !== DEFAULT_PASSWORD_REMINDER_KEY);
  saveStudentWebNotifications(studentCode, filtered);
  return filtered;
}

export interface StudentAccountImportRow {
  studentCode: string;
  fullName: string;
  className: string;
}

export interface StudentAccountExcelParseResult {
  students: StudentAccountImportRow[];
  invalidCount: number;
  duplicateCount: number;
  fatalError: string | null;
}

/**
 * Tách mảng thành các lô nhỏ để gửi tuần tự lên API tránh timeout
 */
export function chunkList<T>(items: T[], chunkSize: number = 25): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Đọc danh sách tài khoản sinh viên từ Excel theo cấu trúc bảng hiện có,
 * chỉ trích xuất đúng 3 cột: Mã sinh viên, Họ và tên, Lớp.
 */
export function parseStudentAccountsSheetRows(
  sheetRows: unknown[][]
): StudentAccountExcelParseResult {
  if (!Array.isArray(sheetRows) || sheetRows.length === 0) {
    return {
      students: [],
      invalidCount: 0,
      duplicateCount: 0,
      fatalError: 'File Excel trống.',
    };
  }

  let headerRowIdx = -1;
  for (let r = 0; r < sheetRows.length; r++) {
    const row = sheetRows[r];
    if (!Array.isArray(row)) continue;
    const normalizedCells = row.map(normalizeHeaderCell);
    const hasStudentCodeCol = normalizedCells.some(
      (c) =>
        c === 'mã sinh viên' ||
        c.includes('mã sinh viên') ||
        c === 'masv' ||
        c === 'mã sv' ||
        c === 'mssv'
    );
    if (hasStudentCodeCol) {
      headerRowIdx = r;
      break;
    }
  }

  if (headerRowIdx === -1) {
    return {
      students: [],
      invalidCount: 0,
      duplicateCount: 0,
      fatalError: 'Không tìm thấy cột "Mã sinh viên".',
    };
  }

  const headerCells = (sheetRows[headerRowIdx] || []).map(normalizeHeaderCell);
  const colCode = headerCells.findIndex(
    (c) =>
      c === 'mã sinh viên' ||
      c.includes('mã sinh viên') ||
      c === 'masv' ||
      c === 'mã sv' ||
      c === 'mssv'
  );
  const colName = headerCells.findIndex(
    (c) =>
      c === 'họ và tên' ||
      c.includes('họ và tên') ||
      c === 'họ tên' ||
      c.includes('họ tên')
  );
  const colClass = headerCells.findIndex((c) => c === 'lớp' || c.includes('lớp'));

  if (colCode === -1 || colName === -1 || colClass === -1) {
    return {
      students: [],
      invalidCount: 0,
      duplicateCount: 0,
      fatalError: 'Thiếu cột Mã sinh viên, Họ và tên hoặc Lớp.',
    };
  }

  const students: StudentAccountImportRow[] = [];
  const seenCodes = new Set<string>();
  let invalidCount = 0;
  let duplicateCount = 0;

  for (let r = headerRowIdx + 1; r < sheetRows.length; r++) {
    const row = sheetRows[r];
    if (!Array.isArray(row)) continue;

    const rawCode = String(row[colCode] ?? '').trim();
    const rawName = String(row[colName] ?? '').trim().replace(/\s+/g, ' ');
    const rawClass = String(row[colClass] ?? '').trim().toUpperCase();

    if (!rawCode && !rawName && !rawClass) continue;

    const studentCode = normalizeStudentCode(rawCode);
    if (!studentCode || !STUDENT_CODE_REGEX.test(studentCode) || studentCode.length < 6 || !rawName || !rawClass) {
      invalidCount++;
      continue;
    }

    if (seenCodes.has(studentCode)) {
      duplicateCount++;
      continue;
    }

    seenCodes.add(studentCode);
    students.push({
      studentCode,
      fullName: rawName.slice(0, 120),
      className: rawClass.slice(0, 50),
    });
  }

  return {
    students,
    invalidCount,
    duplicateCount,
    fatalError: null,
  };
}

export function loadStudentWebNotifications(studentCode: string): StudentWebNotificationItem[] {
  if (typeof window === 'undefined' || !studentCode) return [];
  try {
    const raw = window.localStorage.getItem(
      `${WEB_NOTIFICATIONS_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StudentWebNotificationItem =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.key === 'string' &&
              typeof item.title === 'string' &&
              typeof item.body === 'string'
          )
      )
      .map((item) => ({
        key: item.key,
        eventId: String(item.eventId || ''),
        title: item.title,
        body: item.body,
        category: item.category || 'registration_open',
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        isRead: Boolean(item.isRead),
      }));
  } catch {
    return [];
  }
}

export function saveStudentWebNotifications(
  studentCode: string,
  items: StudentWebNotificationItem[]
): void {
  if (typeof window === 'undefined' || !studentCode) return;
  try {
    const trimmed = items.slice(0, 200);
    window.localStorage.setItem(
      `${WEB_NOTIFICATIONS_STORAGE_PREFIX}${normalizeStudentCode(studentCode)}`,
      JSON.stringify(trimmed)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function markAllStudentWebNotificationsRead(
  studentCode: string,
  items: StudentWebNotificationItem[]
): StudentWebNotificationItem[] {
  const updated = items.map((item) => (item.isRead ? item : { ...item, isRead: true }));
  saveStudentWebNotifications(studentCode, updated);
  return updated;
}

export function markStudentWebNotificationRead(
  studentCode: string,
  items: StudentWebNotificationItem[],
  targetKey: string
): StudentWebNotificationItem[] {
  const updated = items.map((item) =>
    item.key === targetKey ? { ...item, isRead: true } : item
  );
  saveStudentWebNotifications(studentCode, updated);
  return updated;
}

/**
 * Thu thập danh sách thông báo nội bộ trên Web cho sinh viên:
 * 1. Mọi sự kiện sắp diễn ra / đang diễn ra trong học kỳ hiện tại khi mở cổng đăng ký.
 * 2. Sự kiện sinh viên đã đăng ký vừa mở cổng Check-in hoặc Check-out.
 * 3. Kết quả Admin duyệt hoặc từ chối ảnh Check-in / Check-out của sinh viên.
 */
export function collectBrowserNotificationCandidates(params: {
  events: EventDoc[];
  myParticipations: ParticipationDoc[];
  currentSemesterId: string;
  alreadyNotifiedKeys: Set<string>;
  now?: Date;
}): BrowserPushNotificationCandidate[] {
  const { events, myParticipations, currentSemesterId, alreadyNotifiedKeys } = params;
  const now = params.now || getServerNow();
  const candidates: BrowserPushNotificationCandidate[] = [];

  const eventsById: Record<string, EventDoc> = {};
  events.forEach((evt) => {
    eventsById[evt.id] = evt;
  });

  const myPartByEventId: Record<string, ParticipationDoc> = {};
  myParticipations.forEach((p) => {
    myPartByEventId[p.eventId] = p;
  });

  // 1 & 2. Quét các sự kiện trong học kỳ hiện tại
  for (const evt of events) {
    if (currentSemesterId && evt.semesterId !== currentSemesterId) {
      continue;
    }

    const effectiveStatus = getEffectiveEventStatus(evt, now);
    const myPart = myPartByEventId[evt.id];

    // (A) Sự kiện sắp diễn ra hoặc mới mở cổng đăng ký
    if (effectiveStatus === 'upcoming' || effectiveStatus === 'ongoing') {
      const regWin = evaluateEventRegistrationWindow(evt, now);
      if (regWin.isOpen) {
        const regKey = `reg_open:${evt.id}`;
        if (!alreadyNotifiedKeys.has(regKey)) {
          const isRegistered = Boolean(myPart);
          candidates.push({
            key: regKey,
            eventId: evt.id,
            title: isRegistered
              ? `Sự kiện đã đăng ký: ${evt.title}`
              : `Mở đăng ký: ${evt.title}`,
            body: `${formatDateVN(evt.eventDate, true)} · +${formatPoints(
              getEffectiveEventPointsForParticipation(myPart, evt.points)
            )} điểm`,
            category: 'registration_open',
          });
        }
      }
    }

    // (B) Sự kiện sinh viên đã đăng ký mở cổng Check-in hoặc Check-out
    if (myPart && effectiveStatus !== 'finalized') {
      const ciWin = evaluateCheckInWindow(evt, now);

      if (
        ciWin.isOpen &&
        myPart.checkInStatus !== 'approved' &&
        myPart.checkInStatus !== 'pending_review'
      ) {
        const ciKey = `checkin_open:${evt.id}:${toDateObject(evt.checkInStartAt)?.getTime() || 'manual'}`;
        if (!alreadyNotifiedKeys.has(ciKey) && !alreadyNotifiedKeys.has(`checkin_open:${evt.id}`)) {
          candidates.push({
            key: ciKey,
            eventId: evt.id,
            title: `Đang mở Check-in: ${evt.title}`,
            body: ciWin.detail ? `${ciWin.label} · ${ciWin.detail}` : ciWin.label,
            category: 'checkin_open',
          });
        }
      }

      const coWin = evaluateCheckOutWindow(evt, now);

      if (
        coWin.isOpen &&
        myPart.checkOutStatus !== 'approved' &&
        myPart.checkOutStatus !== 'pending_review'
      ) {
        const coKey = `checkout_open:${evt.id}:${toDateObject(evt.checkOutStartAt)?.getTime() || 'manual'}`;
        if (!alreadyNotifiedKeys.has(coKey) && !alreadyNotifiedKeys.has(`checkout_open:${evt.id}`)) {
          candidates.push({
            key: coKey,
            eventId: evt.id,
            title: `Đang mở Check-out: ${evt.title}`,
            body: coWin.detail ? `${coWin.label} · ${coWin.detail}` : coWin.label,
            category: 'checkout_open',
          });
        }
      }
    }
  }

  // 3. Quét kết quả duyệt hoặc từ chối ảnh Check-in / Check-out của sinh viên
  for (const myPart of myParticipations) {
    const evt = eventsById[myPart.eventId];
    if (!evt) continue;

    if (myPart.checkInStatus === 'approved' || myPart.checkInStatus === 'rejected') {
      const ciReviewKey = `checkin_review:${myPart.eventId}:${myPart.checkInStatus}:${myPart.checkInPhotoPublicId || myPart.checkInPhotoUrl || 'photo'}`;
      if (!alreadyNotifiedKeys.has(ciReviewKey)) {
        candidates.push({
          key: ciReviewKey,
          eventId: myPart.eventId,
          title:
            myPart.checkInStatus === 'approved'
              ? `Đã duyệt ảnh Check-in: ${evt.title}`
              : `Từ chối ảnh Check-in: ${evt.title}`,
          body:
            myPart.checkInStatus === 'approved'
              ? `Mốc Check-in đã được duyệt.`
              : `Ảnh Check-in bị từ chối, vui lòng chụp lại.`,
          category: 'milestone_review',
        });
      }
    }

    if (myPart.checkOutStatus === 'approved' || myPart.checkOutStatus === 'rejected') {
      const coReviewKey = `checkout_review:${myPart.eventId}:${myPart.checkOutStatus}:${myPart.checkOutPhotoPublicId || myPart.checkOutPhotoUrl || 'photo'}`;
      if (!alreadyNotifiedKeys.has(coReviewKey)) {
        candidates.push({
          key: coReviewKey,
          eventId: myPart.eventId,
          title:
            myPart.checkOutStatus === 'approved'
              ? `Đã duyệt ảnh Check-out: ${evt.title}`
              : `Từ chối ảnh Check-out: ${evt.title}`,
          body:
            myPart.checkOutStatus === 'approved'
              ? `Mốc Check-out đã được duyệt.`
              : `Ảnh Check-out bị từ chối, vui lòng chụp lại.`,
          category: 'milestone_review',
        });
      }
    }
  }

  return candidates;
}

/**
 * Đồng bộ danh sách thông báo nội bộ trên Web (chống trùng theo key và lưu trạng thái isRead vào localStorage)
 */
export function syncStudentWebNotifications(params: {
  studentCode: string;
  events: EventDoc[];
  myParticipations: ParticipationDoc[];
  currentSemesterId: string;
  existingItems?: StudentWebNotificationItem[];
  isDefaultPassword?: boolean;
  extraCandidates?: Array<{
    key: string;
    eventId: string;
    title: string;
    body: string;
    category: StudentWebNotificationItem['category'];
  }>;
  now?: Date;
}): {
  items: StudentWebNotificationItem[];
  hasNewItems: boolean;
} {
  const { studentCode, events, myParticipations, currentSemesterId } = params;
  const now = params.now || getServerNow();
  const isDefaultPw =
    typeof params.isDefaultPassword === 'boolean'
      ? params.isDefaultPassword
      : loadDefaultPasswordFlag(studentCode);

  let baseItems = params.existingItems ?? loadStudentWebNotifications(studentCode);
  let mutated = false;

  // Nếu đã đổi mật khẩu (cờ tắt), gỡ bỏ thông báo nhắc mật khẩu mặc định
  if (!isDefaultPw) {
    const withoutReminder = baseItems.filter(
      (item) => item.key !== DEFAULT_PASSWORD_REMINDER_KEY
    );
    if (withoutReminder.length !== baseItems.length) {
      baseItems = withoutReminder;
      mutated = true;
    }
  }

  const existingKeys = new Set(baseItems.map((i) => i.key));

  const baseCandidates = collectBrowserNotificationCandidates({
    events,
    myParticipations,
    currentSemesterId,
    alreadyNotifiedKeys: existingKeys,
    now,
  });

  const extraFiltered = (params.extraCandidates || []).filter(
    (c) => !existingKeys.has(c.key)
  );
  const newCandidates: Array<{
    key: string;
    eventId: string;
    title: string;
    body: string;
    category: StudentWebNotificationItem['category'];
  }> = [...extraFiltered, ...baseCandidates];

  const nowMs = now.getTime();
  const prepended: StudentWebNotificationItem[] = [];

  if (isDefaultPw && !existingKeys.has(DEFAULT_PASSWORD_REMINDER_KEY)) {
    prepended.push({
      key: DEFAULT_PASSWORD_REMINDER_KEY,
      eventId: '',
      title: 'Đổi mật khẩu mặc định',
      body: 'Bạn đang dùng mật khẩu mặc định. Hãy đổi mật khẩu tại mục Cá nhân.',
      category: 'default_password',
      createdAt: nowMs + newCandidates.length + 1,
      isRead: false,
    });
  }

  newCandidates.forEach((c, idx) => {
    prepended.push({
      key: c.key,
      eventId: c.eventId,
      title: c.title,
      body: c.body,
      category: c.category,
      createdAt: nowMs + (newCandidates.length - idx),
      isRead: false,
    });
  });

  if (prepended.length === 0) {
    if (mutated) {
      saveStudentWebNotifications(studentCode, baseItems);
    }
    return { items: baseItems, hasNewItems: false };
  }

  const merged = [...prepended, ...baseItems].slice(0, 200);
  saveStudentWebNotifications(studentCode, merged);
  return { items: merged, hasNewItems: true };
}

/**
 * Chuẩn hóa thông báo lỗi hiển thị cho người dùng:
 * - Mọi lỗi kỹ thuật hệ thống, Firestore, JSON, biến môi trường, SDK hoặc mạng đều trả về đúng chuỗi "LỖI !"
 * - Giữ nguyên các câu nhắc kiểm tra dữ liệu nhập liệu hợp lệ bằng tiếng Việt
 */
export function formatUserFacingErrorMessage(
  error: unknown,
  fallbackMessage: string = 'LỖI !'
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const trimmed = raw.trim();
  if (!trimmed) return fallbackMessage;
  if (trimmed === 'LỖI !') return 'LỖI !';

  // Phát hiện chuỗi JSON hoặc thông số biến kỹ thuật / Firestore / SDK / môi trường
  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    /operationType|authInfo|Missing or insufficient permissions|FirebaseError|firestore\/|storage\/|VITE_|Cloudinary|secure_url|public_id|TypeError|ReferenceError|SyntaxError|NetworkError|Failed to fetch|Load failed|permission-denied|unauthenticated|internal/i.test(
      trimmed
    )
  ) {
    return 'LỖI !';
  }

  return trimmed;
}

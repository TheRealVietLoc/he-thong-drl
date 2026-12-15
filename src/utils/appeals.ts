import {
  AppealCategory,
  AppealDoc,
  AppealStatus,
  AttendanceLevel,
  EventDoc,
  MilestoneReviewStatus,
  ParticipationDoc,
} from '../types/models';
import { cleanDecimalPoints, formatPoints, toDateObject } from './logic';

export const APPEAL_WINDOW_HOURS = 48;
export const APPEAL_WINDOW_MS = APPEAL_WINDOW_HOURS * 60 * 60 * 1000;
export const MAX_APPEAL_EVIDENCE_PHOTOS = 2;
export const MAX_APPEAL_REASON_LENGTH = 1000;

export const APPEAL_CATEGORY_OPTIONS: Array<{ value: AppealCategory; label: string }> = [
  { value: 'missing_checkin_checkout', label: 'Thiếu check-in / check-out' },
  { value: 'wrong_attendance_level', label: 'Sai mức tham gia (nửa buổi / đủ buổi)' },
  { value: 'photo_rejected', label: 'Ảnh điểm danh bị từ chối nhầm' },
  { value: 'wrong_points', label: 'Sai điểm rèn luyện' },
  { value: 'other', label: 'Khác' },
];

export const APPEAL_CATEGORY_LABELS: Record<AppealCategory, string> = {
  missing_checkin_checkout: 'Thiếu check-in / check-out',
  wrong_attendance_level: 'Sai mức tham gia (nửa buổi / đủ buổi)',
  photo_rejected: 'Ảnh điểm danh bị từ chối nhầm',
  wrong_points: 'Sai điểm rèn luyện',
  other: 'Khác',
};

export const APPEAL_STATUS_LABELS: Record<AppealStatus, string> = {
  pending: 'Chờ xử lý',
  approved: 'Đã chấp nhận',
  rejected: 'Đã từ chối',
};

export function buildAppealDocId(
  eventId: string,
  studentCode: string,
  attemptNumber: 1 | 2
): string {
  return `${eventId}_${studentCode.trim().toUpperCase()}_${attemptNumber}`;
}

export function getAppealDeadline(
  event: Pick<EventDoc, 'status' | 'finalizedAt'> | null | undefined
): Date | null {
  if (!event || event.status !== 'finalized') return null;
  const finalizedDate = toDateObject(event.finalizedAt);
  if (!finalizedDate) return null;
  return new Date(finalizedDate.getTime() + APPEAL_WINDOW_MS);
}

export function isEventWithinAppealWindow(
  event: Pick<EventDoc, 'status' | 'finalizedAt'> | null | undefined,
  now: Date
): boolean {
  const deadline = getAppealDeadline(event);
  if (!deadline) return false;
  return now.getTime() <= deadline.getTime();
}

export function formatShortDeadlineVN(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

export type StudentEventAppealActionState =
  | 'hidden'
  | 'can_submit_1'
  | 'pending'
  | 'approved'
  | 'can_submit_2'
  | 'rejected_final';

export interface StudentEventAppealEvaluation {
  actionState: StudentEventAppealActionState;
  nextAttemptNumber: 1 | 2 | null;
  isWithinWindow: boolean;
  deadline: Date | null;
  latestAppeal: AppealDoc | null;
  attempt1Appeal: AppealDoc | null;
  attempt2Appeal: AppealDoc | null;
}

/**
 * Đánh giá trạng thái phúc khảo của 1 sinh viên trên 1 buổi sự kiện:
 * - BẮT BUỘC đã có bản ghi participations (chưa đăng ký => 'hidden')
 * - Chỉ mở khi event.status === 'finalized' và có finalizedAt
 * - Tối đa 2 lần gửi trong vòng 48 giờ kể từ finalizedAt
 */
export function evaluateStudentEventAppealState(params: {
  event: Pick<EventDoc, 'id' | 'status' | 'finalizedAt'> | null | undefined;
  participation: ParticipationDoc | null | undefined;
  eventAppeals: AppealDoc[];
  now: Date;
}): StudentEventAppealEvaluation {
  const { event, participation, eventAppeals, now } = params;
  const deadline = getAppealDeadline(event);
  const isWithinWindow = isEventWithinAppealWindow(event, now);

  if (!event || !participation) {
    return {
      actionState: 'hidden',
      nextAttemptNumber: null,
      isWithinWindow: false,
      deadline: null,
      latestAppeal: null,
      attempt1Appeal: null,
      attempt2Appeal: null,
    };
  }

  const attempt1 = eventAppeals.find((a) => a.attemptNumber === 1) || null;
  const attempt2 = eventAppeals.find((a) => a.attemptNumber === 2) || null;
  const latest = attempt2 || attempt1;

  if (latest) {
    if (latest.status === 'pending') {
      return {
        actionState: 'pending',
        nextAttemptNumber: null,
        isWithinWindow,
        deadline,
        latestAppeal: latest,
        attempt1Appeal: attempt1,
        attempt2Appeal: attempt2,
      };
    }

    if (latest.status === 'approved') {
      return {
        actionState: 'approved',
        nextAttemptNumber: null,
        isWithinWindow,
        deadline,
        latestAppeal: latest,
        attempt1Appeal: attempt1,
        attempt2Appeal: attempt2,
      };
    }

    // latest.status === 'rejected'
    if (latest.attemptNumber === 1 && !attempt2 && isWithinWindow) {
      return {
        actionState: 'can_submit_2',
        nextAttemptNumber: 2,
        isWithinWindow,
        deadline,
        latestAppeal: latest,
        attempt1Appeal: attempt1,
        attempt2Appeal: attempt2,
      };
    }

    return {
      actionState: 'rejected_final',
      nextAttemptNumber: null,
      isWithinWindow,
      deadline,
      latestAppeal: latest,
      attempt1Appeal: attempt1,
      attempt2Appeal: attempt2,
    };
  }

  // Chưa gửi đơn lần nào
  if (isWithinWindow) {
    return {
      actionState: 'can_submit_1',
      nextAttemptNumber: 1,
      isWithinWindow: true,
      deadline,
      latestAppeal: null,
      attempt1Appeal: null,
      attempt2Appeal: null,
    };
  }

  return {
    actionState: 'hidden',
    nextAttemptNumber: null,
    isWithinWindow: false,
    deadline,
    latestAppeal: null,
    attempt1Appeal: null,
    attempt2Appeal: null,
  };
}

export type HalfMissingMilestone = 'checkout' | 'checkin';

export interface ApprovedAppealParticipationPatch {
  status: 'approved';
  attendanceLevel: 'full' | 'half';
  earnedPoints: number;
  checkInStatus: MilestoneReviewStatus;
  checkOutStatus: MilestoneReviewStatus;
  note: '';
  reviewedBy: string;
}

/**
 * Tạo payload cập nhật participations khi Admin Chấp nhận phúc khảo.
 * TUYỆT ĐỐI không ghi chữ "Phúc khảo" vào note (note luôn là '') để xuất Excel 6 cột giống người tham gia bình thường.
 */
export function buildApproveAppealParticipationPatch(params: {
  attendanceLevel: 'full' | 'half';
  missingMilestone?: HalfMissingMilestone;
  earnedPoints: number;
  adminStudentCode: string;
}): ApprovedAppealParticipationPatch {
  const safePoints = cleanDecimalPoints(Math.max(0, Math.min(1000, params.earnedPoints)));
  if (params.attendanceLevel === 'full') {
    return {
      status: 'approved',
      attendanceLevel: 'full',
      earnedPoints: safePoints,
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
      note: '',
      reviewedBy: params.adminStudentCode.trim().toUpperCase(),
    };
  }

  const missing = params.missingMilestone === 'checkin' ? 'checkin' : 'checkout';
  return {
    status: 'approved',
    attendanceLevel: 'half',
    earnedPoints: safePoints,
    checkInStatus: missing === 'checkin' ? 'none' : 'approved',
    checkOutStatus: missing === 'checkout' ? 'none' : 'approved',
    note: '',
    reviewedBy: params.adminStudentCode.trim().toUpperCase(),
  };
}

export function getShortAttendanceLevelLabel(
  level: AttendanceLevel | null | undefined,
  earnedPoints: number
): 'Đủ buổi' | 'Nửa buổi' | 'Vắng' {
  if (level === 'full') return 'Đủ buổi';
  if (level === 'half') return 'Nửa buổi';
  if (earnedPoints > 0) return 'Đủ buổi';
  return 'Vắng';
}

export interface AppealNotificationCandidate {
  key: string;
  eventId: string;
  title: string;
  body: string;
  category: 'appeal_result';
}

/**
 * Sinh thông báo kết quả phúc khảo cho sinh viên (chỉ khi status === 'approved' hoặc 'rejected')
 */
export function collectAppealNotificationCandidates(params: {
  appeals: AppealDoc[];
  eventsById: Record<string, EventDoc>;
  alreadyNotifiedKeys: Set<string>;
  now: Date;
}): AppealNotificationCandidate[] {
  const { appeals, eventsById, alreadyNotifiedKeys, now } = params;
  const results: AppealNotificationCandidate[] = [];

  for (const appeal of appeals) {
    if (appeal.status !== 'approved' && appeal.status !== 'rejected') continue;

    const notifKey = `appeal_result:${appeal.id}:${appeal.status}`;
    if (alreadyNotifiedKeys.has(notifKey)) continue;

    const evt = eventsById[appeal.eventId];
    const displayTitle = evt?.title || appeal.eventTitle;
    const responseText = (appeal.adminResponse || '').trim();

    if (appeal.status === 'approved') {
      const pts =
        typeof appeal.resolvedEarnedPoints === 'number'
          ? cleanDecimalPoints(appeal.resolvedEarnedPoints)
          : 0;
      results.push({
        key: notifKey,
        eventId: appeal.eventId,
        title: `Phúc khảo được chấp nhận: ${displayTitle} (+${formatPoints(pts)} điểm)`,
        body: responseText || 'Điểm và trạng thái tham gia đã được cập nhật.',
        category: 'appeal_result',
      });
    } else {
      const canResubmitAttempt2 =
        appeal.attemptNumber === 1 && isEventWithinAppealWindow(evt, now);
      const bodyParts: string[] = [];
      if (responseText) {
        bodyParts.push(responseText);
      }
      if (canResubmitAttempt2) {
        bodyParts.push('Có thể gửi lại Lần 2 trong hạn 48 giờ.');
      }
      results.push({
        key: notifKey,
        eventId: appeal.eventId,
        title: `Phúc khảo bị từ chối: ${displayTitle}`,
        body: bodyParts.join(' · ') || 'Đơn phúc khảo không được chấp nhận.',
        category: 'appeal_result',
      });
    }
  }

  return results;
}

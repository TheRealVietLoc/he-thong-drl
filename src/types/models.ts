import type { Timestamp } from '../lib/vpsDb';

export type UserRole = 'student' | 'admin';

export type EventStatus = 'upcoming' | 'ongoing' | 'reviewing' | 'finalized';

export type ParticipationSource = 'excel_import' | 'manual' | 'web_checkin';

export type ParticipationStatus = 'registered' | 'pending_review' | 'approved' | 'rejected';

export type MilestoneReviewStatus = 'none' | 'pending_review' | 'approved' | 'rejected';

export type AttendanceLevel = 'none' | 'half' | 'full';

/**
 * 1. semesters/{semesterId}
 */
export interface SemesterDoc {
  id: string;
  name: string;
  isCurrent: boolean;
  createdAt: Timestamp | Date | null;
}

/**
 * 2. users/{studentCode} (Document ID là studentCode viết hoa)
 */
export interface UserDoc {
  studentCode: string;
  uid: string | null;
  email: string;
  fullName: string;
  className: string;
  role: UserRole;
  promotedBy: string | null;
  updatedAt: Timestamp | Date | null;
}

/**
 * 3. events/{eventId}
 */
export interface EventDoc {
  id: string;
  title: string;
  semesterId: string;
  eventDate: Timestamp | Date;
  points: number;
  description: string;
  status: EventStatus;
  // Cài đặt cổng Đăng ký
  isRegistrationOpen?: boolean;
  registrationStartAt?: Timestamp | Date | null;
  registrationEndAt?: Timestamp | Date | null;
  // Cài đặt cổng Check-in & Check-out
  isCheckInOpen: boolean;
  isCheckOutOpen: boolean;
  checkInStartAt?: Timestamp | Date | null;
  checkInEndAt?: Timestamp | Date | null;
  checkInDurationMinutes?: number | null;
  checkOutStartAt?: Timestamp | Date | null;
  checkOutEndAt?: Timestamp | Date | null;
  checkOutDurationMinutes?: number | null;
  finalizedAt: Timestamp | Date | null;
  imagesExpireAt: Timestamp | Date | null;
  imagesPurgedAt: Timestamp | Date | null;
  createdAt: Timestamp | Date | null;
  // Sự kiện nhiều buổi (tùy chọn — null/undefined đối với sự kiện 1 buổi)
  groupId?: string | null;
  groupTitle?: string | null;
  sessionLabel?: string | null;
  sessionOrder?: number | null;
}

/**
 * 4. participations/{eventId}_{studentCode}
 */
export interface ParticipationDoc {
  id: string; // `${eventId}_${studentCode}`
  eventId: string;
  semesterId: string;
  studentCode: string;
  fullName: string;
  className: string;
  note: string;
  source: ParticipationSource;
  status: ParticipationStatus;
  registeredAt?: Timestamp | Date | null;
  // Mốc Check-in
  checkInPhotoPath: string | null;
  checkInPhotoUrl?: string | null;
  checkInPhotoPublicId?: string | null;
  checkInAt: Timestamp | Date | null;
  checkInStatus?: MilestoneReviewStatus | null;
  // Mốc Check-out
  checkOutPhotoPath: string | null;
  checkOutPhotoUrl?: string | null;
  checkOutPhotoPublicId?: string | null;
  checkOutAt: Timestamp | Date | null;
  checkOutStatus?: MilestoneReviewStatus | null;
  // Kết quả tham gia & điểm rèn luyện (hỗ trợ số thập phân 0.5, 1.5, 2.5...)
  attendanceLevel?: AttendanceLevel | null;
  customMaxPoints?: number | null;
  earnedPoints?: number | null;
  reviewedBy: string | null;
  reviewedAt: Timestamp | Date | null;
}

export type AppealCategory =
  | 'missing_checkin_checkout'
  | 'wrong_attendance_level'
  | 'photo_rejected'
  | 'wrong_points'
  | 'other';

export type AppealStatus = 'pending' | 'approved' | 'rejected';

/**
 * 5. appeals/{eventId}_{studentCode}_{attemptNumber}
 */
export interface AppealDoc {
  id: string; // `${eventId}_${studentCode}_${attemptNumber}`
  eventId: string;
  semesterId: string;
  eventTitle: string;
  studentCode: string;
  fullName: string;
  className: string;
  attemptNumber: 1 | 2;
  category: AppealCategory;
  reason: string;
  evidencePhotoUrls: string[];
  evidencePhotoPublicIds: string[];
  evidencePhotoPaths: string[];
  status: AppealStatus;
  adminResponse: string | null;
  resolvedAttendanceLevel: AttendanceLevel | null;
  resolvedEarnedPoints: number | null;
  reviewedBy: string | null;
  reviewedAt: Timestamp | Date | null;
  createdAt: Timestamp | Date | null;
}

/**
 * Dữ liệu dòng đọc từ file Excel khi Import (Preview trước khi lưu)
 */
export interface ExcelParsedRow {
  rowIndex: number; // Số dòng thực tế trên file Excel (1-indexed)
  stt: string;
  rawStudentCode: string;
  studentCode: string;
  fullName: string;
  className: string;
  rawAttended: string;
  isAttended: boolean; // Có mặt đủ ('X'/'x') hoặc nửa buổi ('-'/'–'/'—')
  attendanceLevel: AttendanceLevel; // 'full' | 'half' | 'none'
  note: string;
  isValid: boolean;
  isDuplicate: boolean;
  errorReason: string | null;
}

export interface ExcelParseResult {
  headerRowIndex: number | null;
  detectedEventTitle: string | null;
  rows: ExcelParsedRow[];
  validAttendedCount: number;
  skippedAbsentCount: number;
  errorCount: number;
  duplicateCount: number;
  fatalError: string | null;
}

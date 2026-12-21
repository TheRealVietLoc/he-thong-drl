import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  vpsDb as db,
} from '../lib/vpsDb';
import { auth, handleFirestoreError, OperationType } from '../firebase/config';
import {
  AppealCategory,
  AppealDoc,
  AppealStatus,
  AttendanceLevel,
  EventDoc,
  EventStatus,
  ExcelParsedRow,
  MilestoneReviewStatus,
  ParticipationDoc,
  SemesterDoc,
  UserDoc,
  UserRole,
} from '../types/models';
import {
  buildAppealDocId,
  buildApproveAppealParticipationPatch,
  HalfMissingMilestone,
  isEventWithinAppealWindow,
  MAX_APPEAL_EVIDENCE_PHOTOS,
  MAX_APPEAL_REASON_LENGTH,
} from '../utils/appeals';
import {
  canAdminToggleRole,
  chunkList,
  cleanDecimalPoints,
  clearPendingRegistrationProfile,
  computeAttendanceAndPoints,
  computeDefaultRegistrationEndAt,
  computeImagesExpireAt,
  evaluateCheckInWindow,
  evaluateCheckOutWindow,
  evaluateEventRegistrationWindow,
  getEffectiveEventPointsForParticipation,
  isUsingDefaultPassword,
  loadPendingRegistrationProfile,
  loadStudentWebNotifications,
  normalizeStudentCode,
  removeDefaultPasswordReminderNotification,
  resolveExcelImportParticipationFields,
  resolveManualGateCloseUpdate,
  saveDefaultPasswordFlag,
  savePendingRegistrationProfile,
  StudentAccountImportRow,
  translateFirebaseAuthError,
  validateAndExtractActvnEmail,
} from '../utils/logic';
import { getServerNow } from '../utils/serverClock';
import {
  collectAppealEvidencePublicIds,
  normalizeCloudinaryPublicId,
  resolveParticipationMilestonePublicId,
} from '../utils/cloudinaryLifecycle';
import {
  composeSessionEventTitle,
  generateEventGroupId,
  getSessionDisplayLabel,
} from '../utils/multiSessionEvents';
import {
  ADMIN_USERS_FIRESTORE_PAGE_SIZE,
  ADMIN_USERS_MAX_PAGES,
  collectAllCursorPages,
} from '../utils/userListPagination';

export interface OnboardingPendingInfo {
  uid: string;
  email: string;
  studentCode: string;
  suggestedFullName: string;
}

export interface UnverifiedGateInfo {
  uid: string;
  email: string;
  emailVerified: boolean;
  isInvalidDomain: boolean;
}

interface AppContextValue {
  authReady: boolean;
  isDemoMode: boolean;
  currentUser: UserDoc | null;
  unverifiedGateUser: UnverifiedGateInfo | null;
  onboardingPending: OnboardingPendingInfo | null;
  authError: string | null;
  clearAuthError: () => void;
  viewMode: 'student' | 'admin';
  setViewMode: (mode: 'student' | 'admin') => void;
  semesters: SemesterDoc[];
  selectedSemesterId: string;
  setSelectedSemesterId: (id: string) => void;
  events: EventDoc[];
  users: UserDoc[];
  usersLoading: boolean;
  refreshUsers: () => Promise<void>;
  participations: ParticipationDoc[];
  appeals: AppealDoc[];
  // Email/Password Auth Actions
  loginWithEmailPassword: (email: string, password: string) => Promise<void>;
  registerWithEmailPassword: (params: {
    email: string;
    password: string;
    fullName: string;
    className: string;
  }) => Promise<void>;
  checkEmailVerificationNow: () => Promise<boolean>;
  resendVerificationEmail: () => Promise<void>;
  sendPasswordResetLink: (email: string) => Promise<void>;
  changePasswordOnWeb: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  completeFirstTimeProfile: (fullName: string, className: string) => Promise<void>;
  // Admin Actions
  createSemester: (name: string, isCurrent: boolean) => Promise<void>;
  setCurrentSemester: (semesterId: string) => Promise<void>;
  createEvent: (payload: {
    title: string;
    semesterId: string;
    eventDate: Date;
    points: number;
    description: string;
    status: EventStatus;
    isRegistrationOpen?: boolean;
    registrationStartAt?: Date | null;
    registrationEndAt?: Date | null;
    checkInStartAt?: Date | null;
    checkInEndAt?: Date | null;
    checkInDurationMinutes?: number | null;
    checkOutStartAt?: Date | null;
    checkOutEndAt?: Date | null;
    checkOutDurationMinutes?: number | null;
  }) => Promise<void>;
  createMultiSessionEvent: (payload: {
    groupTitle: string;
    semesterId: string;
    points: number;
    description: string;
    isRegistrationOpen: boolean;
    registrationStartAt: Date | null;
    registrationEndAt: Date | null;
    sessions: Array<{
      sessionLabel: string;
      eventDate: Date;
    }>;
  }) => Promise<{ groupId: string; eventIds: string[] }>;
  updateEvent: (
    eventId: string,
    payload: {
      title: string;
      semesterId: string;
      eventDate: Date;
      points: number;
      description: string;
      status: EventStatus;
      isRegistrationOpen?: boolean;
      registrationStartAt?: Date | null;
      registrationEndAt?: Date | null;
      checkInStartAt?: Date | null;
      checkInEndAt?: Date | null;
      checkInDurationMinutes?: number | null;
      checkOutStartAt?: Date | null;
      checkOutEndAt?: Date | null;
      checkOutDurationMinutes?: number | null;
    }
  ) => Promise<void>;
  updateEventGroupShared: (
    groupId: string,
    payload: {
      groupTitle: string;
      semesterId: string;
      points: number;
      description: string;
      isRegistrationOpen: boolean;
      registrationStartAt: Date | null;
      registrationEndAt: Date | null;
    }
  ) => Promise<void>;
  updateEventSessionDetails: (
    eventId: string,
    payload: {
      sessionLabel: string;
      eventDate: Date;
      status: EventStatus;
    }
  ) => Promise<void>;
  updateEventAttendanceSettings: (
    eventId: string,
    settings: {
      checkInStartAt: Date | null;
      checkInDurationMinutes: number | null;
      checkOutStartAt: Date | null;
      checkOutDurationMinutes: number | null;
    }
  ) => Promise<void>;
  updateEventRegistrationSettings: (
    eventId: string,
    settings: {
      isRegistrationOpen: boolean;
      registrationStartAt: Date | null;
      registrationEndAt: Date | null;
    }
  ) => Promise<void>;
  updateEventMilestoneSettings: (
    eventId: string,
    milestone: 'checkin' | 'checkout',
    settings: {
      isOpen: boolean;
      startAt: Date | null;
      endAt: Date | null;
      manualClose?: boolean;
    }
  ) => Promise<void>;
  deleteEvent: (eventId: string) => Promise<void>;
  deleteEventGroup: (groupId: string) => Promise<void>;
  finalizeEvent: (eventId: string) => Promise<void>;
  fetchGroupParticipations: (eventIds: string[]) => Promise<ParticipationDoc[]>;
  importExcelParticipations: (
    eventId: string,
    validAttendedRows: ExcelParsedRow[]
  ) => Promise<{ savedCount: number; newUsersCount: number }>;
  importStudentAccountsFromExcel: (
    students: StudentAccountImportRow[],
    onProgress?: (processed: number, total: number) => void
  ) => Promise<{
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    errors: Array<{ studentCode: string; reason: string }>;
  }>;
  upsertManualParticipation: (params: {
    eventId: string;
    studentCode: string;
    fullName: string;
    className: string;
    note: string;
    attendanceLevel?: 'full' | 'half' | 'none';
    customMaxPoints?: number | null;
  }) => Promise<void>;
  removeParticipation: (eventId: string, studentCode: string) => Promise<void>;
  registerForEvent: (eventId: string) => Promise<void>;
  registerForEvents: (eventIds: string[]) => Promise<{ registeredCount: number }>;
  submitStudentMilestonePhoto: (params: {
    eventId: string;
    milestone: 'checkin' | 'checkout';
    blob: Blob;
    dataUrl: string;
  }) => Promise<void>;
  reviewStudentMilestonePhoto: (params: {
    eventId: string;
    studentCode: string;
    milestone: 'checkin' | 'checkout';
    decision: 'approved' | 'rejected';
  }) => Promise<void>;
  batchApproveEventPendingPhotos: (eventId: string) => Promise<{ approvedCount: number }>;
  performStudentCheckIn: (eventId: string) => Promise<void>;
  performStudentCheckOut: (eventId: string) => Promise<void>;
  toggleUserAdminRole: (targetStudentCode: string, nextRole: UserRole) => Promise<void>;
  // Phúc khảo (Appeals)
  submitStudentAppeal: (params: {
    eventId: string;
    attemptNumber: 1 | 2;
    category: AppealCategory;
    reason: string;
    evidenceFiles: Array<{ file: File; previewDataUrl: string }>;
  }) => Promise<AppealDoc>;
  approveAppeal: (params: {
    appealId: string;
    attendanceLevel: 'full' | 'half';
    missingMilestone?: HalfMissingMilestone;
    earnedPoints: number;
    adminResponse?: string;
  }) => Promise<void>;
  rejectAppeal: (params: {
    appealId: string;
    adminResponse: string;
  }) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function makeDemoWatermarkSvgDataUrl(
  fullName: string,
  studentCode: string,
  timeStr: string,
  mode: 'CHECK-IN' | 'CHECK-OUT',
  bgHex: string
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
    <rect width="640" height="480" fill="${bgHex}"/>
    <circle cx="320" cy="185" r="72" fill="#e2e8f0"/>
    <path d="M200 380 C200 295 440 295 440 380 Z" fill="#cbd5e1"/>
    <rect x="0" y="428" width="640" height="52" fill="#0f172a" fill-opacity="0.86"/>
    <rect x="0" y="428" width="640" height="3" fill="${mode === 'CHECK-IN' ? '#dc2626' : '#f97316'}"/>
    <text x="320" y="459" fill="#ffffff" font-family="monospace" font-size="14" font-weight="bold" text-anchor="middle">${fullName} | ${studentCode} | ${timeStr} | ${mode}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const INITIAL_DEMO_SEMESTERS: SemesterDoc[] = [
  {
    id: 'sem_2026_hk1',
    name: 'Học kỳ 1 - Năm học 2026-2027',
    isCurrent: true,
    createdAt: new Date('2026-08-15T08:00:00Z'),
  },
  {
    id: 'sem_2025_hk2',
    name: 'Học kỳ 2 - Năm học 2025-2026',
    isCurrent: false,
    createdAt: new Date('2026-01-10T08:00:00Z'),
  },
];

const INITIAL_DEMO_USERS: UserDoc[] = [
  {
    studentCode: 'CT110001',
    uid: 'demo_uid_admin_01',
    email: 'ct110001@actvn.edu.vn',
    fullName: 'Nguyễn Minh Quân',
    className: 'CT7A',
    role: 'admin',
    promotedBy: 'SYSTEM_CONSOLE',
    updatedAt: new Date('2026-09-01T08:00:00Z'),
  },
  {
    studentCode: 'CT110159',
    uid: 'demo_uid_student_159',
    email: 'ct110159@actvn.edu.vn',
    fullName: 'Trần Hoàng Bảo',
    className: 'CT7A',
    role: 'student',
    promotedBy: null,
    updatedAt: new Date('2026-09-05T09:30:00Z'),
  },
  {
    studentCode: 'AT190204',
    uid: 'demo_uid_student_204',
    email: 'at190204@actvn.edu.vn',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    role: 'student',
    promotedBy: null,
    updatedAt: new Date('2026-09-06T10:00:00Z'),
  },
  {
    studentCode: 'AT190315',
    uid: null,
    email: 'at190315@actvn.edu.vn',
    fullName: 'Phạm Quốc Khánh',
    className: 'AT19B',
    role: 'student',
    promotedBy: null,
    updatedAt: new Date('2026-09-10T14:20:00Z'),
  },
  {
    studentCode: 'DT060118',
    uid: 'demo_uid_student_118',
    email: 'dt060118@actvn.edu.vn',
    fullName: 'Vũ Ngọc Ánh',
    className: 'DT6A',
    role: 'student',
    promotedBy: null,
    updatedAt: new Date('2026-09-12T11:15:00Z'),
  },
  {
    studentCode: 'CT110220',
    uid: null,
    email: 'ct110220@actvn.edu.vn',
    fullName: 'Đỗ Tuấn Kiệt',
    className: 'CT7B',
    role: 'student',
    promotedBy: null,
    updatedAt: new Date('2026-09-15T16:00:00Z'),
  },
];

const INITIAL_DEMO_EVENTS: EventDoc[] = [
  {
    id: 'evt_ctf_2026',
    title: 'Hội thảo An toàn thông tin & Diễn tập KMA CTF 2026',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date('2026-10-18T08:00:00Z'),
    points: 15,
    description:
      'Hội thảo chuyên đề về bảo mật hệ thống mạng, phân tích mã độc và diễn tập thực chiến CTF dành cho sinh viên các khóa An toàn thông tin & Công nghệ thông tin tại Hội trường lớn Học viện Kỹ thuật mật mã.',
    status: 'finalized',
    isRegistrationOpen: false,
    registrationStartAt: new Date('2026-10-10T08:00:00Z'),
    registrationEndAt: new Date('2026-10-17T15:00:00Z'),
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: new Date('2026-10-20T10:00:00Z'),
    imagesExpireAt: new Date('2026-10-27T10:00:00Z'),
    imagesPurgedAt: null,
    createdAt: new Date('2026-10-01T08:00:00Z'),
  },
  {
    id: 'evt_blood_2026',
    title: 'Ngày hội Hiến máu tình nguyện "Giọt hồng Mật mã"',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date('2026-11-12T07:30:00Z'),
    points: 20,
    description:
      'Chương trình hiến máu nhân đạo thường niên phối hợp cùng Viện Huyết học - Truyền máu Trung ương tổ chức tại Sân nhà A - Học viện Kỹ thuật mật mã.',
    status: 'finalized',
    isRegistrationOpen: false,
    registrationStartAt: new Date('2026-11-01T08:00:00Z'),
    registrationEndAt: new Date('2026-11-11T15:00:00Z'),
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: new Date('2026-11-14T09:00:00Z'),
    imagesExpireAt: new Date('2026-11-21T09:00:00Z'),
    imagesPurgedAt: null,
    createdAt: new Date('2026-11-01T08:00:00Z'),
  },
  {
    id: 'evt_ai_sec_2026',
    title: 'Tọa đàm Nghiên cứu Khoa học & Ứng dụng Mật mã hậu lượng tử',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date('2026-12-06T08:00:00Z'),
    points: 3,
    description:
      'Định hướng đề tài nghiên cứu khoa học sinh viên năm học 2026-2027, trao đổi trực tiếp cùng các giảng viên và chuyên gia Ban Cơ yếu Chính phủ.',
    status: 'ongoing',
    isRegistrationOpen: true,
    registrationStartAt: new Date(Date.now() - 48 * 3600 * 1000),
    registrationEndAt: new Date(Date.now() + 24 * 3600 * 1000),
    isCheckInOpen: true,
    checkInStartAt: new Date(Date.now() - 3600 * 1000),
    checkInEndAt: new Date(Date.now() + 4 * 3600 * 1000),
    checkInDurationMinutes: 240,
    isCheckOutOpen: true,
    checkOutStartAt: new Date(Date.now() - 1800 * 1000),
    checkOutEndAt: new Date(Date.now() + 4 * 3600 * 1000),
    checkOutDurationMinutes: 240,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-11-15T08:00:00Z'),
  },
  {
    id: 'evt_career_2026',
    title: 'Ngày hội Việc làm & Kết nối Doanh nghiệp CNTT - ATTT 2026',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date('2026-12-20T08:00:00Z'),
    points: 5,
    description:
      'Cơ hội thực tập và tuyển dụng trực tiếp từ 30+ doanh nghiệp công nghệ và an toàn thông tin hàng đầu. Sinh viên mang theo thẻ sinh viên khi check-in.',
    status: 'upcoming',
    isRegistrationOpen: true,
    registrationStartAt: new Date(Date.now() - 24 * 3600 * 1000),
    registrationEndAt: new Date('2026-12-19T15:00:00Z'),
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-11-25T08:00:00Z'),
  },
  {
    id: 'evt_olympic_2025',
    title: 'Tổng kết Olympic Tin học & Toán học Sinh viên toàn quốc',
    semesterId: 'sem_2025_hk2',
    eventDate: new Date('2026-04-15T08:30:00Z'),
    points: 15,
    description:
      'Lễ tuyên dương và trao thưởng các đội tuyển Olympic sinh viên Học viện Kỹ thuật mật mã đạt giải cấp Quốc gia.',
    status: 'finalized',
    isRegistrationOpen: false,
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: new Date('2026-04-18T10:00:00Z'),
    imagesExpireAt: new Date('2026-04-25T10:00:00Z'),
    imagesPurgedAt: null,
    createdAt: new Date('2026-04-01T08:00:00Z'),
  },
  {
    id: 'evt_olympic_kma_s1',
    title: 'Tuần lễ Olympic Tin học KMA 2026 - Sáng ngày 1',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date(Date.now() + 2 * 24 * 3600 * 1000),
    points: 4,
    description: 'Chuỗi hội thảo chuyên đề và thi đấu Olympic Tin học KMA gồm nhiều buổi độc lập.',
    status: 'ongoing',
    isRegistrationOpen: true,
    registrationStartAt: new Date(Date.now() - 24 * 3600 * 1000),
    registrationEndAt: new Date(Date.now() + 72 * 3600 * 1000),
    isCheckInOpen: true,
    checkInStartAt: new Date(Date.now() - 3600 * 1000),
    checkInEndAt: new Date(Date.now() + 3 * 3600 * 1000),
    checkInDurationMinutes: 240,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-12-01T08:00:00Z'),
    groupId: 'grp_olympic_kma_2026',
    groupTitle: 'Tuần lễ Olympic Tin học KMA 2026',
    sessionLabel: 'Sáng ngày 1',
    sessionOrder: 1,
  },
  {
    id: 'evt_olympic_kma_s2',
    title: 'Tuần lễ Olympic Tin học KMA 2026 - Chiều ngày 1',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date(Date.now() + 2 * 24 * 3600 * 1000 + 6 * 3600 * 1000),
    points: 4,
    description: 'Chuỗi hội thảo chuyên đề và thi đấu Olympic Tin học KMA gồm nhiều buổi độc lập.',
    status: 'upcoming',
    isRegistrationOpen: true,
    registrationStartAt: new Date(Date.now() - 24 * 3600 * 1000),
    registrationEndAt: new Date(Date.now() + 72 * 3600 * 1000),
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-12-01T08:00:00Z'),
    groupId: 'grp_olympic_kma_2026',
    groupTitle: 'Tuần lễ Olympic Tin học KMA 2026',
    sessionLabel: 'Chiều ngày 1',
    sessionOrder: 2,
  },
  {
    id: 'evt_olympic_kma_s3',
    title: 'Tuần lễ Olympic Tin học KMA 2026 - Chiều ngày 2',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date(Date.now() + 3 * 24 * 3600 * 1000 + 6 * 3600 * 1000),
    points: 4,
    description: 'Chuỗi hội thảo chuyên đề và thi đấu Olympic Tin học KMA gồm nhiều buổi độc lập.',
    status: 'upcoming',
    isRegistrationOpen: true,
    registrationStartAt: new Date(Date.now() - 24 * 3600 * 1000),
    registrationEndAt: new Date(Date.now() + 72 * 3600 * 1000),
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-12-01T08:00:00Z'),
    groupId: 'grp_olympic_kma_2026',
    groupTitle: 'Tuần lễ Olympic Tin học KMA 2026',
    sessionLabel: 'Chiều ngày 2',
    sessionOrder: 3,
  },
  {
    id: 'evt_workshop_final_2026',
    title: 'Hội thảo Bảo mật Ứng dụng Web 2026',
    semesterId: 'sem_2026_hk1',
    eventDate: new Date(Date.now() - 24 * 3600 * 1000),
    points: 4,
    description: 'Hội thảo chuyên sâu về bảo mật web hiện đại và thực hành phòng thủ OWASP.',
    status: 'finalized',
    isRegistrationOpen: false,
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: new Date(Date.now() - 8 * 3600 * 1000),
    imagesExpireAt: new Date(Date.now() + 6 * 24 * 3600 * 1000),
    imagesPurgedAt: null,
    createdAt: new Date('2026-12-02T08:00:00Z'),
    groupId: null,
    groupTitle: null,
    sessionLabel: null,
    sessionOrder: null,
  },
];

const INITIAL_DEMO_PARTICIPATIONS: ParticipationDoc[] = [
  {
    id: 'evt_ctf_2026_CT110001',
    eventId: 'evt_ctf_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110001',
    fullName: 'Nguyễn Minh Quân',
    className: 'CT7A',
    note: 'Ban tổ chức kỹ thuật',
    source: 'excel_import',
    status: 'approved',
    registeredAt: new Date('2026-10-12T09:00:00Z'),
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 15,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-10-19T14:00:00Z'),
  },
  {
    id: 'evt_ctf_2026_CT110159',
    eventId: 'evt_ctf_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110159',
    fullName: 'Trần Hoàng Bảo',
    className: 'CT7A',
    note: 'Tham gia đầy đủ 2 phiên',
    source: 'excel_import',
    status: 'approved',
    registeredAt: new Date('2026-10-14T10:30:00Z'),
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 15,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-10-19T14:00:00Z'),
  },
  {
    id: 'evt_ctf_2026_AT190204',
    eventId: 'evt_ctf_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    note: 'Đội thi CTF vòng chung kết',
    source: 'excel_import',
    status: 'approved',
    registeredAt: new Date('2026-10-15T11:00:00Z'),
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 15,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-10-19T14:00:00Z'),
  },
  {
    id: 'evt_blood_2026_CT110001',
    eventId: 'evt_blood_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110001',
    fullName: 'Nguyễn Minh Quân',
    className: 'CT7A',
    note: 'Đội trưởng tình nguyện viên',
    source: 'manual',
    status: 'approved',
    registeredAt: new Date('2026-11-05T08:00:00Z'),
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 20,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-11-13T10:00:00Z'),
  },
  {
    id: 'evt_blood_2026_CT110159',
    eventId: 'evt_blood_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110159',
    fullName: 'Trần Hoàng Bảo',
    className: 'CT7A',
    note: 'Hiến máu 350ml',
    source: 'excel_import',
    status: 'approved',
    registeredAt: new Date('2026-11-06T09:15:00Z'),
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 20,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-11-13T10:00:00Z'),
  },
  {
    id: 'evt_ai_sec_2026_CT110159',
    eventId: 'evt_ai_sec_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110159',
    fullName: 'Trần Hoàng Bảo',
    className: 'CT7A',
    note: 'Đã nộp ảnh Check-in & Check-out',
    source: 'web_checkin',
    status: 'pending_review',
    registeredAt: new Date('2026-12-04T09:30:00Z'),
    checkInPhotoPath: 'actvn_events/evt_ai_sec_2026/checkin_CT110159',
    checkInPhotoPublicId: 'actvn_events/evt_ai_sec_2026/checkin_CT110159',
    checkInPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Trần Hoàng Bảo',
      'CT110159',
      '06/12/2026 08:05:12',
      'CHECK-IN',
      '#1e293b'
    ),
    checkInAt: new Date('2026-12-06T08:05:12Z'),
    checkInStatus: 'pending_review',
    checkOutPhotoPath: 'actvn_events/evt_ai_sec_2026/checkout_CT110159',
    checkOutPhotoPublicId: 'actvn_events/evt_ai_sec_2026/checkout_CT110159',
    checkOutPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Trần Hoàng Bảo',
      'CT110159',
      '06/12/2026 11:15:40',
      'CHECK-OUT',
      '#334155'
    ),
    checkOutAt: new Date('2026-12-06T11:15:40Z'),
    checkOutStatus: 'pending_review',
    attendanceLevel: 'none',
    earnedPoints: 0,
    reviewedBy: null,
    reviewedAt: null,
  },
  {
    id: 'evt_ai_sec_2026_AT190204',
    eventId: 'evt_ai_sec_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    note: 'Đã duyệt Check-in (Tham gia một nửa)',
    source: 'web_checkin',
    status: 'approved',
    registeredAt: new Date('2026-12-04T14:20:00Z'),
    checkInPhotoPath: 'actvn_events/evt_ai_sec_2026/checkin_AT190204',
    checkInPhotoPublicId: 'actvn_events/evt_ai_sec_2026/checkin_AT190204',
    checkInPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Lê Thu Hà',
      'AT190204',
      '06/12/2026 08:02:19',
      'CHECK-IN',
      '#1e3a8a'
    ),
    checkInAt: new Date('2026-12-06T08:02:19Z'),
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutPhotoPublicId: null,
    checkOutPhotoUrl: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'half',
    earnedPoints: 1.5,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-12-06T08:30:00Z'),
  },
  {
    id: 'evt_olympic_kma_s1_AT190204',
    eventId: 'evt_olympic_kma_s1',
    semesterId: 'sem_2026_hk1',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    note: 'Tham gia buổi sáng',
    source: 'manual',
    status: 'approved',
    registeredAt: new Date('2026-12-05T09:00:00Z'),
    checkInPhotoPath: null,
    checkInAt: new Date('2026-12-06T08:00:00Z'),
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: new Date('2026-12-06T11:30:00Z'),
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    earnedPoints: 4,
    reviewedBy: 'CT110001',
    reviewedAt: new Date('2026-12-06T12:00:00Z'),
  },
  {
    id: 'evt_olympic_kma_s2_DT060118',
    eventId: 'evt_olympic_kma_s2',
    semesterId: 'sem_2026_hk1',
    studentCode: 'DT060118',
    fullName: 'Vũ Ngọc Ánh',
    className: 'DT6A',
    note: 'Đã nộp ảnh Check-in trực tuyến',
    source: 'web_checkin',
    status: 'pending_review',
    registeredAt: new Date('2026-12-05T10:15:00Z'),
    checkInPhotoPath: 'actvn_events/evt_olympic_kma_s2/checkin_DT060118',
    checkInPhotoPublicId: 'actvn_events/evt_olympic_kma_s2/checkin_DT060118',
    checkInPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Vũ Ngọc Ánh',
      'DT060118',
      '06/12/2026 13:35:00',
      'CHECK-IN',
      '#1e293b'
    ),
    checkInAt: new Date('2026-12-06T13:35:00Z'),
    checkInStatus: 'pending_review',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'none',
    earnedPoints: 0,
    reviewedBy: null,
    reviewedAt: null,
  },
  {
    id: 'evt_workshop_final_2026_CT110159',
    eventId: 'evt_workshop_final_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'CT110159',
    fullName: 'Trần Hoàng Bảo',
    className: 'CT7A',
    note: '',
    source: 'web_checkin',
    status: 'approved',
    registeredAt: new Date(Date.now() - 48 * 3600 * 1000),
    checkInPhotoPath: 'actvn_events/evt_workshop_final_2026/checkin_CT110159',
    checkInPhotoPublicId: 'actvn_events/evt_workshop_final_2026/checkin_CT110159',
    checkInPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Trần Hoàng Bảo',
      'CT110159',
      '08/12/2026 08:10:00',
      'CHECK-IN',
      '#1e293b'
    ),
    checkInAt: new Date(Date.now() - 24 * 3600 * 1000),
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutPhotoPublicId: null,
    checkOutPhotoUrl: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'half',
    earnedPoints: 2,
    reviewedBy: 'CT110001',
    reviewedAt: new Date(Date.now() - 8 * 3600 * 1000),
  },
  {
    id: 'evt_workshop_final_2026_AT190204',
    eventId: 'evt_workshop_final_2026',
    semesterId: 'sem_2026_hk1',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    note: '',
    source: 'web_checkin',
    status: 'approved',
    registeredAt: new Date(Date.now() - 48 * 3600 * 1000),
    checkInPhotoPath: 'actvn_events/evt_workshop_final_2026/checkin_AT190204',
    checkInPhotoPublicId: 'actvn_events/evt_workshop_final_2026/checkin_AT190204',
    checkInPhotoUrl: makeDemoWatermarkSvgDataUrl(
      'Lê Thu Hà',
      'AT190204',
      '08/12/2026 08:12:00',
      'CHECK-IN',
      '#1e293b'
    ),
    checkInAt: new Date(Date.now() - 24 * 3600 * 1000),
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutPhotoPublicId: null,
    checkOutPhotoUrl: null,
    checkOutAt: null,
    checkOutStatus: 'rejected',
    attendanceLevel: 'half',
    earnedPoints: 2,
    reviewedBy: 'CT110001',
    reviewedAt: new Date(Date.now() - 8 * 3600 * 1000),
  },
];

const INITIAL_DEMO_APPEALS: AppealDoc[] = [
  {
    id: 'evt_workshop_final_2026_AT190204_1',
    eventId: 'evt_workshop_final_2026',
    semesterId: 'sem_2026_hk1',
    eventTitle: 'Hội thảo Bảo mật Ứng dụng Web 2026',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    attemptNumber: 1,
    category: 'photo_rejected',
    reason: 'Em đã chụp ảnh check-out cuối buổi tại hội trường nhưng ảnh hơi rung, em gửi bổ sung ảnh chụp rõ hơn.',
    evidencePhotoUrls: [
      makeDemoWatermarkSvgDataUrl(
        'Lê Thu Hà',
        'AT190204',
        '08/12/2026 11:25:00',
        'CHECK-OUT',
        '#334155'
      ),
    ],
    evidencePhotoPublicIds: ['actvn_events/evt_workshop_final_2026/appeal_AT190204_1_0'],
    evidencePhotoPaths: ['actvn_events/evt_workshop_final_2026/appeal_AT190204_1_0'],
    status: 'pending',
    adminResponse: null,
    resolvedAttendanceLevel: null,
    resolvedEarnedPoints: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date(Date.now() - 2 * 3600 * 1000),
  },
];

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const autostartMode = useMemo(() => {
    if (!import.meta.env.DEV || typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart');
  }, []);

  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => Boolean(autostartMode));
  const [authReady, setAuthReady] = useState<boolean>(() => Boolean(autostartMode));
  const [currentUser, setCurrentUser] = useState<UserDoc | null>(() => {
    if (autostartMode === '1' || autostartMode === 'admin') {
      return INITIAL_DEMO_USERS[0];
    }
    if (autostartMode === 'student') {
      return INITIAL_DEMO_USERS[1];
    }
    return null;
  });
  const [unverifiedGateUser, setUnverifiedGateUser] = useState<UnverifiedGateInfo | null>(() => {
    if (autostartMode === 'unverified') {
      return {
        uid: 'demo_uid_unverified',
        email: 'ct110999@actvn.edu.vn',
        emailVerified: false,
        isInvalidDomain: false,
      };
    }
    return null;
  });
  const [onboardingPending, setOnboardingPending] = useState<OnboardingPendingInfo | null>(() => {
    if (autostartMode === 'onboarding') {
      return {
        uid: 'demo_uid_new_student',
        email: 'ct110888@actvn.edu.vn',
        studentCode: 'CT110888',
        suggestedFullName: '',
      };
    }
    return null;
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [viewMode, setViewModeState] = useState<'student' | 'admin'>(() => {
    if (autostartMode === '1' || autostartMode === 'admin') return 'admin';
    return 'student';
  });
  const setViewMode = useCallback(
    (nextMode: 'student' | 'admin') => {
      if (nextMode === 'admin' && currentUser?.role !== 'admin') {
        setViewModeState('student');
        return;
      }
      setViewModeState(nextMode);
    },
    [currentUser?.role]
  );

  // Quay về từ trang cấp quyền Google Drive (mục Sao lưu dữ liệu) thì mở lại màn hình Quản trị
  useEffect(() => {
    if (currentUser?.role !== 'admin') return;
    if (new URLSearchParams(window.location.search).has('driveBackup')) {
      setViewModeState('admin');
    }
  }, [currentUser?.role]);

  const [semesters, setSemesters] = useState<SemesterDoc[]>(() =>
    autostartMode ? INITIAL_DEMO_SEMESTERS : []
  );
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>(() =>
    autostartMode ? 'sem_2026_hk1' : ''
  );
  const [events, setEvents] = useState<EventDoc[]>(() =>
    autostartMode ? INITIAL_DEMO_EVENTS : []
  );
  const [users, setUsers] = useState<UserDoc[]>(() =>
    autostartMode ? INITIAL_DEMO_USERS : []
  );
  const [usersLoading, setUsersLoading] = useState<boolean>(false);
  const usersFetchRunIdRef = useRef<number>(0);
  const [participations, setParticipations] = useState<ParticipationDoc[]>(() =>
    autostartMode ? INITIAL_DEMO_PARTICIPATIONS : []
  );
  const [appeals, setAppeals] = useState<AppealDoc[]>(() =>
    autostartMode ? INITIAL_DEMO_APPEALS : []
  );

  /**
   * Tải đầy đủ danh sách hồ sơ sinh viên cho màn hình Admin theo từng lô 1.000 bản ghi (orderBy(documentId) + startAfter),
   * loại bỏ tình trạng bị cắt mất sinh viên vượt mốc 1.000 (như khối mã DT...).
   */
  const fetchAllUsersForAdmin = useCallback(async () => {
    if (isDemoMode || !authReady || !currentUser || currentUser.role !== 'admin') {
      return;
    }
    const runId = ++usersFetchRunIdRef.current;
    setUsersLoading(true);
    try {
      const allUsers = await collectAllCursorPages<UserDoc, QueryDocumentSnapshot<DocumentData>>({
        pageSize: ADMIN_USERS_FIRESTORE_PAGE_SIZE,
        maxPages: ADMIN_USERS_MAX_PAGES,
        isCancelled: () => usersFetchRunIdRef.current !== runId,
        fetchPage: async (cursor, pageSize) => {
          const usersPageQuery = cursor
            ? query(
                collection(db, 'users'),
                orderBy(documentId()),
                startAfter(cursor),
                limit(pageSize)
              )
            : query(collection(db, 'users'), orderBy(documentId()), limit(pageSize));
          const snap = await getDocs(usersPageQuery);
          const pageItems: UserDoc[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              studentCode: d.id,
              uid: data.uid ?? null,
              email: String(data.email || ''),
              fullName: String(data.fullName || ''),
              className: String(data.className || ''),
              role: (data.role as UserRole) || 'student',
              promotedBy: data.promotedBy ?? null,
              updatedAt: data.updatedAt || null,
            };
          });
          return {
            items: pageItems,
            lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
            rawCount: snap.docs.length,
          };
        },
      });

      if (usersFetchRunIdRef.current === runId) {
        setUsers(allUsers);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    } finally {
      if (usersFetchRunIdRef.current === runId) {
        setUsersLoading(false);
      }
    }
  }, [isDemoMode, authReady, currentUser?.studentCode, currentUser?.role]);

  /**
   * Đồng bộ hồ sơ người dùng với Firestore ngay khi user.emailVerified === true
   */
  const syncVerifiedUserWithFirestore = useCallback(async (firebaseUser: FirebaseUser) => {
    const check = validateAndExtractActvnEmail(firebaseUser.email);
    if (!check.isValid || !check.studentCode || !check.normalizedEmail) {
      setCurrentUser(null);
      setOnboardingPending(null);
      setUnverifiedGateUser(null);
      setAuthError('Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)');
      await signOut(auth).catch(() => {});
      return;
    }

    if (!firebaseUser.emailVerified) {
      setCurrentUser(null);
      setOnboardingPending(null);
      setUnverifiedGateUser(null);
      setAuthError('Tài khoản chưa được kích hoạt.');
      await signOut(auth).catch(() => {});
      return;
    }

    setUnverifiedGateUser(null);
    const studentCode = check.studentCode;
    const userDocPath = `users/${studentCode}`;
    const userRef = doc(db, 'users', studentCode);

    try {
      await firebaseUser.getIdToken(true);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data() as Omit<UserDoc, 'studentCode'>;
        if (data.uid === null || data.uid === undefined) {
          try {
            await updateDoc(userRef, {
              uid: firebaseUser.uid,
              email: check.normalizedEmail,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, userDocPath);
          }
        }

        clearPendingRegistrationProfile(check.normalizedEmail);

        const loadedUser: UserDoc = {
          studentCode,
          uid: firebaseUser.uid,
          email: check.normalizedEmail,
          fullName: data.fullName,
          className: data.className,
          role: data.role,
          promotedBy: data.promotedBy ?? null,
          updatedAt: data.updatedAt ?? null,
        };

        setCurrentUser(loadedUser);
        setOnboardingPending(null);
        setViewModeState(loadedUser.role === 'admin' ? 'admin' : 'student');
      } else {
        const pendingProfile = loadPendingRegistrationProfile(check.normalizedEmail);
        if (pendingProfile && pendingProfile.fullName && pendingProfile.className) {
          try {
            await setDoc(userRef, {
              uid: firebaseUser.uid,
              email: check.normalizedEmail,
              fullName: pendingProfile.fullName.slice(0, 120),
              className: pendingProfile.className.slice(0, 50),
              role: 'student',
              promotedBy: null,
              updatedAt: serverTimestamp(),
            });
            clearPendingRegistrationProfile(check.normalizedEmail);

            const createdUser: UserDoc = {
              studentCode,
              uid: firebaseUser.uid,
              email: check.normalizedEmail,
              fullName: pendingProfile.fullName.slice(0, 120),
              className: pendingProfile.className.slice(0, 50),
              role: 'student',
              promotedBy: null,
              updatedAt: Timestamp.now(),
            };
            setCurrentUser(createdUser);
            setOnboardingPending(null);
            setViewModeState('student');
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, userDocPath);
          }
        } else {
          setCurrentUser(null);
          setOnboardingPending({
            uid: firebaseUser.uid,
            email: check.normalizedEmail,
            studentCode,
            suggestedFullName: firebaseUser.displayName || '',
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, userDocPath);
    }
  }, []);

  // 1. Theo dõi trạng thái xác thực Firebase
  useEffect(() => {
    if (isDemoMode) return;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser: FirebaseUser | null) => {
      if (!firebaseUser) {
        setCurrentUser(null);
        setUnverifiedGateUser(null);
        setOnboardingPending(null);
        setAuthReady(true);
        return;
      }

      await syncVerifiedUserWithFirestore(firebaseUser);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, [isDemoMode, syncVerifiedUserWithFirestore]);

  // 2. Đồng bộ dữ liệu từ Firestore
  useEffect(() => {
    if (isDemoMode || !authReady || !currentUser) return;

    const semQuery = query(collection(db, 'semesters'), limit(50));
    const unsubSemesters = onSnapshot(
      semQuery,
      (snap) => {
        const list: SemesterDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: String(data.name || ''),
            isCurrent: Boolean(data.isCurrent),
            createdAt: data.createdAt || null,
          };
        });
        setSemesters(list);
        setSelectedSemesterId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          const current = list.find((s) => s.isCurrent);
          return current ? current.id : list[0]?.id || '';
        });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'semesters')
    );

    const evtQuery = query(collection(db, 'events'), limit(200));
    const unsubEvents = onSnapshot(
      evtQuery,
      (snap) => {
        const list: EventDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || ''),
            semesterId: String(data.semesterId || ''),
            eventDate: data.eventDate,
            points: cleanDecimalPoints(data.points),
            description: String(data.description || ''),
            status: (data.status as EventStatus) || 'upcoming',
            isRegistrationOpen:
              typeof data.isRegistrationOpen === 'boolean'
                ? data.isRegistrationOpen
                : data.status === 'upcoming' || data.status === 'ongoing',
            registrationStartAt: data.registrationStartAt || null,
            registrationEndAt: data.registrationEndAt || null,
            isCheckInOpen: Boolean(data.isCheckInOpen),
            isCheckOutOpen: Boolean(data.isCheckOutOpen),
            checkInStartAt: data.checkInStartAt || null,
            checkInEndAt: data.checkInEndAt || null,
            checkInDurationMinutes:
              typeof data.checkInDurationMinutes === 'number'
                ? data.checkInDurationMinutes
                : null,
            checkOutStartAt: data.checkOutStartAt || null,
            checkOutEndAt: data.checkOutEndAt || null,
            checkOutDurationMinutes:
              typeof data.checkOutDurationMinutes === 'number'
                ? data.checkOutDurationMinutes
                : null,
            finalizedAt: data.finalizedAt || null,
            imagesExpireAt: data.imagesExpireAt || null,
            imagesPurgedAt: data.imagesPurgedAt || null,
            createdAt: data.createdAt || null,
            groupId:
              typeof data.groupId === 'string' && data.groupId.trim() ? data.groupId.trim() : null,
            groupTitle:
              typeof data.groupTitle === 'string' && data.groupTitle.trim()
                ? data.groupTitle.trim()
                : null,
            sessionLabel:
              typeof data.sessionLabel === 'string' && data.sessionLabel.trim()
                ? data.sessionLabel.trim()
                : null,
            sessionOrder: typeof data.sessionOrder === 'number' ? data.sessionOrder : null,
          };
        });
        setEvents(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'events')
    );

    const partQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'participations'), limit(2000))
        : query(
            collection(db, 'participations'),
            where('studentCode', '==', currentUser.studentCode),
            limit(200)
          );

    const unsubParticipations = onSnapshot(
      partQuery,
      (snap) => {
        const list: ParticipationDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            eventId: String(data.eventId || ''),
            semesterId: String(data.semesterId || ''),
            studentCode: String(data.studentCode || ''),
            fullName: String(data.fullName || ''),
            className: String(data.className || ''),
            note: String(data.note || ''),
            source: data.source || 'excel_import',
            status: data.status || 'approved',
            registeredAt: data.registeredAt || null,
            checkInPhotoPath: data.checkInPhotoPath || null,
            checkInPhotoUrl: data.checkInPhotoUrl || null,
            checkInPhotoPublicId: data.checkInPhotoPublicId || data.checkInPhotoPath || null,
            checkInAt: data.checkInAt || null,
            checkInStatus: (data.checkInStatus as MilestoneReviewStatus) || null,
            checkOutPhotoPath: data.checkOutPhotoPath || null,
            checkOutPhotoUrl: data.checkOutPhotoUrl || null,
            checkOutPhotoPublicId: data.checkOutPhotoPublicId || data.checkOutPhotoPath || null,
            checkOutAt: data.checkOutAt || null,
            checkOutStatus: (data.checkOutStatus as MilestoneReviewStatus) || null,
            attendanceLevel: (data.attendanceLevel as AttendanceLevel) || null,
            customMaxPoints:
              typeof data.customMaxPoints === 'number'
                ? cleanDecimalPoints(data.customMaxPoints)
                : null,
            earnedPoints:
              typeof data.earnedPoints === 'number'
                ? cleanDecimalPoints(data.earnedPoints)
                : null,
            reviewedBy: data.reviewedBy || null,
            reviewedAt: data.reviewedAt || null,
          };
        });
        setParticipations(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'participations')
    );

    if (currentUser.role === 'admin') {
      void fetchAllUsersForAdmin();
    } else {
      usersFetchRunIdRef.current++;
      setUsersLoading(false);
      setUsers([currentUser]);
    }

    const appealsQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'appeals'), limit(500))
        : query(
            collection(db, 'appeals'),
            where('studentCode', '==', currentUser.studentCode),
            limit(200)
          );

    const unsubAppeals = onSnapshot(
      appealsQuery,
      (snap) => {
        const list: AppealDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            eventId: String(data.eventId || ''),
            semesterId: String(data.semesterId || ''),
            eventTitle: String(data.eventTitle || ''),
            studentCode: String(data.studentCode || ''),
            fullName: String(data.fullName || ''),
            className: String(data.className || ''),
            attemptNumber: data.attemptNumber === 2 ? 2 : 1,
            category: (data.category as AppealCategory) || 'other',
            reason: String(data.reason || ''),
            evidencePhotoUrls: Array.isArray(data.evidencePhotoUrls)
              ? data.evidencePhotoUrls.filter((u): u is string => typeof u === 'string').slice(0, 2)
              : [],
            evidencePhotoPublicIds: Array.isArray(data.evidencePhotoPublicIds)
              ? data.evidencePhotoPublicIds
                  .filter((u): u is string => typeof u === 'string')
                  .slice(0, 2)
              : [],
            evidencePhotoPaths: Array.isArray(data.evidencePhotoPaths)
              ? data.evidencePhotoPaths
                  .filter((u): u is string => typeof u === 'string')
                  .slice(0, 2)
              : [],
            status: (data.status as AppealStatus) || 'pending',
            adminResponse: typeof data.adminResponse === 'string' ? data.adminResponse : null,
            resolvedAttendanceLevel: (data.resolvedAttendanceLevel as AttendanceLevel) || null,
            resolvedEarnedPoints:
              typeof data.resolvedEarnedPoints === 'number'
                ? cleanDecimalPoints(data.resolvedEarnedPoints)
                : null,
            reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : null,
            reviewedAt: data.reviewedAt || null,
            createdAt: data.createdAt || null,
          };
        });
        setAppeals(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'appeals')
    );

    return () => {
      unsubSemesters();
      unsubEvents();
      unsubParticipations();
      unsubAppeals();
      usersFetchRunIdRef.current++;
    };
  }, [isDemoMode, authReady, currentUser?.studentCode, currentUser?.role, fetchAllUsersForAdmin]);

  // Đăng nhập bằng Email & Mật khẩu
  const loginWithEmailPassword = async (email: string, password: string) => {
    setAuthError(null);
    const check = validateAndExtractActvnEmail(email);
    if (!check.isValid || !check.normalizedEmail || !check.studentCode) {
      const msg =
        check.errorMessage || 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)';
      setAuthError(msg);
      throw new Error(msg);
    }

    try {
      await signInWithEmailAndPassword(auth, check.normalizedEmail, password);
      const usingDefaultPw = isUsingDefaultPassword(check.normalizedEmail, password);
      saveDefaultPasswordFlag(check.studentCode, usingDefaultPw);
      if (!usingDefaultPw) {
        const existingNotifs = loadStudentWebNotifications(check.studentCode);
        removeDefaultPasswordReminderNotification(check.studentCode, existingNotifs);
      }
    } catch (error: unknown) {
      const vnMsg = translateFirebaseAuthError(error);
      setAuthError(vnMsg);
      throw new Error(vnMsg);
    }
  };

  const registerWithEmailPassword = async (params: {
    email: string;
    password: string;
    fullName: string;
    className: string;
  }) => {
    setAuthError(null);
    const check = validateAndExtractActvnEmail(params.email);
    if (!check.isValid || !check.normalizedEmail) {
      const msg =
        check.errorMessage || 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (params.password.length < 6) {
      const msg = 'Mật khẩu phải có tối thiểu 6 ký tự.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const cleanName = params.fullName.trim().replace(/\s+/g, ' ');
    const cleanClass = params.className.trim().toUpperCase();
    if (!cleanName || !cleanClass) {
      const msg = 'Vui lòng nhập đầy đủ Họ và tên và Lớp.';
      setAuthError(msg);
      throw new Error(msg);
    }

    savePendingRegistrationProfile(check.normalizedEmail, cleanName, cleanClass);

    try {
      const credential = await createUserWithEmailAndPassword(
        auth,
        check.normalizedEmail,
        params.password
      );
      await sendEmailVerification(credential.user);
      setUnverifiedGateUser({
        uid: credential.user.uid,
        email: check.normalizedEmail,
        emailVerified: false,
        isInvalidDomain: false,
      });
    } catch (error: unknown) {
      const vnMsg = translateFirebaseAuthError(error);
      setAuthError(vnMsg);
      throw new Error(vnMsg);
    }
  };

  const checkEmailVerificationNow = async (): Promise<boolean> => {
    setAuthError(null);
    if (isDemoMode && unverifiedGateUser) {
      setUnverifiedGateUser(null);
      setCurrentUser(INITIAL_DEMO_USERS[1]);
      setViewMode('student');
      return true;
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Phiên đăng nhập không tồn tại. Vui lòng đăng nhập lại.');
    }

    try {
      await fbUser.reload();
      await fbUser.getIdToken(true);

      const refreshedUser = auth.currentUser;
      if (!refreshedUser || !refreshedUser.emailVerified) {
        return false;
      }

      await syncVerifiedUserWithFirestore(refreshedUser);
      return true;
    } catch (error: unknown) {
      throw new Error(translateFirebaseAuthError(error));
    }
  };

  const resendVerificationEmail = async (): Promise<void> => {
    setAuthError(null);
    if (isDemoMode) return;

    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Không tìm thấy tài khoản đang đăng nhập.');
    }

    try {
      await sendEmailVerification(fbUser);
    } catch (error: unknown) {
      throw new Error(translateFirebaseAuthError(error));
    }
  };

  const sendPasswordResetLink = async (email: string): Promise<void> => {
    setAuthError(null);
    const check = validateAndExtractActvnEmail(email);
    if (!check.isValid || !check.normalizedEmail) {
      const msg =
        check.errorMessage || 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)';
      throw new Error(msg);
    }

    try {
      await sendPasswordResetEmail(auth, check.normalizedEmail);
    } catch (error: unknown) {
      throw new Error(translateFirebaseAuthError(error));
    }
  };

  const changePasswordOnWeb = async (
    currentPassword: string,
    newPassword: string
  ): Promise<void> => {
    if (newPassword.length < 6) {
      throw new Error('Mật khẩu mới phải có tối thiểu 6 ký tự.');
    }

    if (isDemoMode) {
      if (!currentPassword.trim()) {
        throw new Error('Vui lòng nhập mật khẩu hiện tại.');
      }
      if (currentUser?.studentCode) {
        saveDefaultPasswordFlag(currentUser.studentCode, false);
        const existingNotifs = loadStudentWebNotifications(currentUser.studentCode);
        removeDefaultPasswordReminderNotification(currentUser.studentCode, existingNotifs);
      }
      return;
    }

    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.email) {
      throw new Error('Không tìm thấy phiên đăng nhập hợp lệ.');
    }

    try {
      const credential = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, credential);
      await updatePassword(fbUser, newPassword);

      const targetCode =
        currentUser?.studentCode || validateAndExtractActvnEmail(fbUser.email).studentCode || '';
      if (targetCode) {
        saveDefaultPasswordFlag(targetCode, false);
        const existingNotifs = loadStudentWebNotifications(targetCode);
        removeDefaultPasswordReminderNotification(targetCode, existingNotifs);
      }
    } catch (error: unknown) {
      throw new Error(translateFirebaseAuthError(error));
    }
  };

  const logout = async () => {
    if (isDemoMode) {
      setIsDemoMode(false);
      setCurrentUser(null);
      setUnverifiedGateUser(null);
      setOnboardingPending(null);
      return;
    }
    await signOut(auth);
    setCurrentUser(null);
    setUnverifiedGateUser(null);
    setOnboardingPending(null);
  };

  const completeFirstTimeProfile = async (fullName: string, className: string) => {
    if (!onboardingPending) return;
    const cleanName = fullName.trim().replace(/\s+/g, ' ').slice(0, 120);
    const cleanClass = className.trim().toUpperCase().slice(0, 50);
    if (!cleanName || !cleanClass) {
      throw new Error('Vui lòng nhập đầy đủ Họ và tên và Lớp.');
    }

    if (isDemoMode) {
      const newUser: UserDoc = {
        studentCode: onboardingPending.studentCode,
        uid: onboardingPending.uid,
        email: onboardingPending.email,
        fullName: cleanName,
        className: cleanClass,
        role: 'student',
        promotedBy: null,
        updatedAt: new Date(),
      };
      setUsers((prev) => [...prev, newUser]);
      setCurrentUser(newUser);
      setOnboardingPending(null);
      setViewMode('student');
      return;
    }

    const userPath = `users/${onboardingPending.studentCode}`;
    try {
      await setDoc(doc(db, 'users', onboardingPending.studentCode), {
        uid: onboardingPending.uid,
        email: onboardingPending.email,
        fullName: cleanName,
        className: cleanClass,
        role: 'student',
        promotedBy: null,
        updatedAt: serverTimestamp(),
      });
      clearPendingRegistrationProfile(onboardingPending.email);
      const createdUser: UserDoc = {
        studentCode: onboardingPending.studentCode,
        uid: onboardingPending.uid,
        email: onboardingPending.email,
        fullName: cleanName,
        className: cleanClass,
        role: 'student',
        promotedBy: null,
        updatedAt: Timestamp.now(),
      };
      setCurrentUser(createdUser);
      setOnboardingPending(null);
      setViewMode('student');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  };

  // Quản lý Học kỳ
  const createSemester = async (name: string, isCurrent: boolean) => {
    const cleanName = name.trim().slice(0, 120);
    if (!cleanName) throw new Error('Tên học kỳ không được để trống.');
    const newId = `sem_${Date.now()}`;

    if (isDemoMode) {
      setSemesters((prev) => {
        const updated = isCurrent ? prev.map((s) => ({ ...s, isCurrent: false })) : prev;
        return [
          {
            id: newId,
            name: cleanName,
            isCurrent,
            createdAt: new Date(),
          },
          ...updated,
        ];
      });
      if (isCurrent || !selectedSemesterId) {
        setSelectedSemesterId(newId);
      }
      return;
    }

    try {
      const batch = writeBatch(db);
      if (isCurrent) {
        semesters.forEach((s) => {
          if (s.isCurrent) {
            batch.update(doc(db, 'semesters', s.id), { isCurrent: false });
          }
        });
      }
      batch.set(doc(db, 'semesters', newId), {
        name: cleanName,
        isCurrent,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      if (isCurrent || !selectedSemesterId) {
        setSelectedSemesterId(newId);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `semesters/${newId}`);
    }
  };

  const setCurrentSemester = async (semesterId: string) => {
    if (isDemoMode) {
      setSemesters((prev) =>
        prev.map((s) => ({
          ...s,
          isCurrent: s.id === semesterId,
        }))
      );
      setSelectedSemesterId(semesterId);
      return;
    }

    try {
      const batch = writeBatch(db);
      semesters.forEach((s) => {
        if (s.id === semesterId && !s.isCurrent) {
          batch.update(doc(db, 'semesters', s.id), { isCurrent: true });
        } else if (s.id !== semesterId && s.isCurrent) {
          batch.update(doc(db, 'semesters', s.id), { isCurrent: false });
        }
      });
      await batch.commit();
      setSelectedSemesterId(semesterId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `semesters/${semesterId}`);
    }
  };

  // Quản lý Sự kiện
  const createEvent = async (payload: {
    title: string;
    semesterId: string;
    eventDate: Date;
    points: number;
    description: string;
    status: EventStatus;
    isRegistrationOpen?: boolean;
    registrationStartAt?: Date | null;
    registrationEndAt?: Date | null;
    checkInStartAt?: Date | null;
    checkInEndAt?: Date | null;
    checkInDurationMinutes?: number | null;
    checkOutStartAt?: Date | null;
    checkOutEndAt?: Date | null;
    checkOutDurationMinutes?: number | null;
  }) => {
    const cleanTitle = payload.title.trim().slice(0, 200);
    const cleanDesc = payload.description.trim().slice(0, 3000);
    const pts = cleanDecimalPoints(Math.max(0, Math.min(1000, Number(payload.points) || 0)));
    const newId = `evt_${Date.now()}`;

    const isRegOpen =
      payload.isRegistrationOpen !== undefined
        ? payload.isRegistrationOpen
        : payload.status === 'upcoming' || payload.status === 'ongoing';
    const regStart = payload.registrationStartAt ?? new Date();
    const regEnd =
      payload.registrationEndAt !== undefined
        ? payload.registrationEndAt
        : computeDefaultRegistrationEndAt(payload.eventDate);

    const ciStart = payload.checkInStartAt || null;
    const ciEnd = payload.checkInEndAt || null;
    const ciDur =
      payload.checkInDurationMinutes
        ? Math.max(1, Math.min(1440, Math.round(Number(payload.checkInDurationMinutes))))
        : null;
    const coStart = payload.checkOutStartAt || null;
    const coEnd = payload.checkOutEndAt || null;
    const coDur =
      payload.checkOutDurationMinutes
        ? Math.max(1, Math.min(1440, Math.round(Number(payload.checkOutDurationMinutes))))
        : null;

    if (isDemoMode) {
      const newEvt: EventDoc = {
        id: newId,
        title: cleanTitle,
        semesterId: payload.semesterId,
        eventDate: payload.eventDate,
        points: pts,
        description: cleanDesc,
        status: payload.status,
        isRegistrationOpen: isRegOpen,
        registrationStartAt: regStart,
        registrationEndAt: regEnd,
        isCheckInOpen: Boolean(ciStart && (ciEnd || ciDur)),
        isCheckOutOpen: Boolean(coStart && (coEnd || coDur)),
        checkInStartAt: ciStart,
        checkInEndAt: ciEnd,
        checkInDurationMinutes: ciDur,
        checkOutStartAt: coStart,
        checkOutEndAt: coEnd,
        checkOutDurationMinutes: coDur,
        finalizedAt: null,
        imagesExpireAt: null,
        imagesPurgedAt: null,
        createdAt: new Date(),
        groupId: null,
        groupTitle: null,
        sessionLabel: null,
        sessionOrder: null,
      };
      setEvents((prev) => [newEvt, ...prev]);
      return;
    }

    try {
      await setDoc(doc(db, 'events', newId), {
        title: cleanTitle,
        semesterId: payload.semesterId,
        eventDate: Timestamp.fromDate(payload.eventDate),
        points: pts,
        description: cleanDesc,
        status: payload.status,
        isRegistrationOpen: isRegOpen,
        registrationStartAt: regStart ? Timestamp.fromDate(regStart) : null,
        registrationEndAt: regEnd ? Timestamp.fromDate(regEnd) : null,
        isCheckInOpen: Boolean(ciStart && (ciEnd || ciDur)),
        isCheckOutOpen: Boolean(coStart && (coEnd || coDur)),
        checkInStartAt: ciStart ? Timestamp.fromDate(ciStart) : null,
        checkInEndAt: ciEnd ? Timestamp.fromDate(ciEnd) : null,
        checkInDurationMinutes: ciDur,
        checkOutStartAt: coStart ? Timestamp.fromDate(coStart) : null,
        checkOutEndAt: coEnd ? Timestamp.fromDate(coEnd) : null,
        checkOutDurationMinutes: coDur,
        finalizedAt: null,
        imagesExpireAt: null,
        imagesPurgedAt: null,
        createdAt: serverTimestamp(),
        groupId: null,
        groupTitle: null,
        sessionLabel: null,
        sessionOrder: null,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `events/${newId}`);
    }
  };

  const createMultiSessionEvent = async (payload: {
    groupTitle: string;
    semesterId: string;
    points: number;
    description: string;
    isRegistrationOpen: boolean;
    registrationStartAt: Date | null;
    registrationEndAt: Date | null;
    sessions: Array<{
      sessionLabel: string;
      eventDate: Date;
    }>;
  }): Promise<{ groupId: string; eventIds: string[] }> => {
    const cleanGroupTitle = payload.groupTitle.trim().slice(0, 200);
    if (!cleanGroupTitle) {
      throw new Error('Vui lòng nhập tên sự kiện.');
    }
    if (payload.sessions.length < 2) {
      throw new Error('Sự kiện nhiều buổi cần tối thiểu 2 buổi.');
    }
    if (payload.sessions.length > 100) {
      throw new Error('Số lượng buổi tối đa là 100.');
    }

    const cleanDesc = payload.description.trim().slice(0, 3000);
    const pts = cleanDecimalPoints(Math.max(0, Math.min(1000, Number(payload.points) || 0)));
    const nowMs = Date.now();
    const groupId = generateEventGroupId(nowMs);
    const regStart = payload.registrationStartAt ?? new Date();
    const regEnd = payload.registrationEndAt;

    const preparedSessions = payload.sessions.map((item, idx) => {
      const sessionOrder = idx + 1;
      const cleanLabel = item.sessionLabel.trim().slice(0, 100) || `Buổi ${sessionOrder}`;
      const eventId = `evt_${nowMs}_${sessionOrder}`;
      const title = composeSessionEventTitle(cleanGroupTitle, cleanLabel);
      return {
        id: eventId,
        title,
        sessionLabel: cleanLabel,
        sessionOrder,
        eventDate: item.eventDate,
      };
    });

    if (isDemoMode) {
      const createdAt = new Date();
      const newDocs: EventDoc[] = preparedSessions.map((s) => ({
        id: s.id,
        title: s.title,
        semesterId: payload.semesterId,
        eventDate: s.eventDate,
        points: pts,
        description: cleanDesc,
        status: 'upcoming',
        isRegistrationOpen: payload.isRegistrationOpen,
        registrationStartAt: regStart,
        registrationEndAt: regEnd,
        isCheckInOpen: false,
        isCheckOutOpen: false,
        checkInStartAt: null,
        checkInEndAt: null,
        checkInDurationMinutes: null,
        checkOutStartAt: null,
        checkOutEndAt: null,
        checkOutDurationMinutes: null,
        finalizedAt: null,
        imagesExpireAt: null,
        imagesPurgedAt: null,
        createdAt,
        groupId,
        groupTitle: cleanGroupTitle,
        sessionLabel: s.sessionLabel,
        sessionOrder: s.sessionOrder,
      }));
      setEvents((prev) => [...newDocs, ...prev]);
      return { groupId, eventIds: preparedSessions.map((s) => s.id) };
    }

    try {
      const batch = writeBatch(db);
      for (const s of preparedSessions) {
        batch.set(doc(db, 'events', s.id), {
          title: s.title,
          semesterId: payload.semesterId,
          eventDate: Timestamp.fromDate(s.eventDate),
          points: pts,
          description: cleanDesc,
          status: 'upcoming',
          isRegistrationOpen: payload.isRegistrationOpen,
          registrationStartAt: regStart ? Timestamp.fromDate(regStart) : null,
          registrationEndAt: regEnd ? Timestamp.fromDate(regEnd) : null,
          isCheckInOpen: false,
          isCheckOutOpen: false,
          checkInStartAt: null,
          checkInEndAt: null,
          checkInDurationMinutes: null,
          checkOutStartAt: null,
          checkOutEndAt: null,
          checkOutDurationMinutes: null,
          finalizedAt: null,
          imagesExpireAt: null,
          imagesPurgedAt: null,
          createdAt: serverTimestamp(),
          groupId,
          groupTitle: cleanGroupTitle,
          sessionLabel: s.sessionLabel,
          sessionOrder: s.sessionOrder,
        });
      }
      await batch.commit();
      return { groupId, eventIds: preparedSessions.map((s) => s.id) };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `events/group:${groupId}`);
    }
  };

  const updateEvent = async (
    eventId: string,
    payload: {
      title: string;
      semesterId: string;
      eventDate: Date;
      points: number;
      description: string;
      status: EventStatus;
      isRegistrationOpen?: boolean;
      registrationStartAt?: Date | null;
      registrationEndAt?: Date | null;
      checkInStartAt?: Date | null;
      checkInEndAt?: Date | null;
      checkInDurationMinutes?: number | null;
      checkOutStartAt?: Date | null;
      checkOutEndAt?: Date | null;
      checkOutDurationMinutes?: number | null;
    }
  ) => {
    const cleanTitle = payload.title.trim().slice(0, 200);
    const cleanDesc = payload.description.trim().slice(0, 3000);
    const pts = cleanDecimalPoints(Math.max(0, Math.min(1000, Number(payload.points) || 0)));

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) =>
          e.id === eventId
            ? {
                ...e,
                title: cleanTitle,
                semesterId: payload.semesterId,
                eventDate: payload.eventDate,
                points: pts,
                description: cleanDesc,
                status: payload.status,
                ...(payload.isRegistrationOpen !== undefined
                  ? { isRegistrationOpen: payload.isRegistrationOpen }
                  : {}),
                ...(payload.registrationStartAt !== undefined
                  ? { registrationStartAt: payload.registrationStartAt }
                  : {}),
                ...(payload.registrationEndAt !== undefined
                  ? { registrationEndAt: payload.registrationEndAt }
                  : {}),
              }
            : e
        )
      );
      return;
    }

    try {
      const updatePayload: Record<string, unknown> = {
        title: cleanTitle,
        semesterId: payload.semesterId,
        eventDate: Timestamp.fromDate(payload.eventDate),
        points: pts,
        description: cleanDesc,
        status: payload.status,
      };
      if (payload.isRegistrationOpen !== undefined) {
        updatePayload.isRegistrationOpen = payload.isRegistrationOpen;
      }
      if (payload.registrationStartAt !== undefined) {
        updatePayload.registrationStartAt = payload.registrationStartAt
          ? Timestamp.fromDate(payload.registrationStartAt)
          : null;
      }
      if (payload.registrationEndAt !== undefined) {
        updatePayload.registrationEndAt = payload.registrationEndAt
          ? Timestamp.fromDate(payload.registrationEndAt)
          : null;
      }
      await updateDoc(doc(db, 'events', eventId), updatePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  /**
   * Cập nhật đồng bộ các trường dùng chung cho toàn bộ các buổi trong cùng nhóm sự kiện (groupId)
   */
  const updateEventGroupShared = async (
    groupId: string,
    payload: {
      groupTitle: string;
      semesterId: string;
      points: number;
      description: string;
      isRegistrationOpen: boolean;
      registrationStartAt: Date | null;
      registrationEndAt: Date | null;
    }
  ) => {
    const cleanGroupTitle = payload.groupTitle.trim().slice(0, 200);
    const cleanDesc = payload.description.trim().slice(0, 3000);
    const pts = cleanDecimalPoints(Math.max(0, Math.min(1000, Number(payload.points) || 0)));
    const groupSessions = events.filter((e) => e.groupId === groupId);
    if (groupSessions.length === 0) return;

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) => {
          if (e.groupId !== groupId) return e;
          const label = getSessionDisplayLabel(e);
          return {
            ...e,
            groupTitle: cleanGroupTitle,
            title: composeSessionEventTitle(cleanGroupTitle, label),
            semesterId: payload.semesterId,
            points: pts,
            description: cleanDesc,
            isRegistrationOpen: payload.isRegistrationOpen,
            registrationStartAt: payload.registrationStartAt,
            registrationEndAt: payload.registrationEndAt,
          };
        })
      );
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const s of groupSessions) {
        const label = getSessionDisplayLabel(s);
        batch.update(doc(db, 'events', s.id), {
          groupTitle: cleanGroupTitle,
          title: composeSessionEventTitle(cleanGroupTitle, label),
          semesterId: payload.semesterId,
          points: pts,
          description: cleanDesc,
          isRegistrationOpen: payload.isRegistrationOpen,
          registrationStartAt: payload.registrationStartAt
            ? Timestamp.fromDate(payload.registrationStartAt)
            : null,
          registrationEndAt: payload.registrationEndAt
            ? Timestamp.fromDate(payload.registrationEndAt)
            : null,
        });
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/group:${groupId}`);
    }
  };

  /**
   * Cập nhật riêng các trường độc lập của 1 buổi trong sự kiện nhiều buổi (sessionLabel, eventDate, status)
   */
  const updateEventSessionDetails = async (
    eventId: string,
    payload: {
      sessionLabel: string;
      eventDate: Date;
      status: EventStatus;
    }
  ) => {
    const target = events.find((e) => e.id === eventId);
    if (!target) return;

    const cleanLabel = payload.sessionLabel.trim().slice(0, 100);
    if (!cleanLabel) {
      throw new Error('Vui lòng nhập tên buổi.');
    }
    const baseGroupTitle = target.groupTitle?.trim() || target.title.trim();
    const recomputedTitle = target.groupId
      ? composeSessionEventTitle(baseGroupTitle, cleanLabel)
      : cleanLabel.slice(0, 200);

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) =>
          e.id === eventId
            ? {
                ...e,
                sessionLabel: cleanLabel,
                title: recomputedTitle,
                eventDate: payload.eventDate,
                status: payload.status,
              }
            : e
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'events', eventId), {
        sessionLabel: cleanLabel,
        title: recomputedTitle,
        eventDate: Timestamp.fromDate(payload.eventDate),
        status: payload.status,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  const updateEventRegistrationSettings = async (
    eventId: string,
    settings: {
      isRegistrationOpen: boolean;
      registrationStartAt: Date | null;
      registrationEndAt: Date | null;
    }
  ) => {
    if (
      settings.registrationStartAt &&
      settings.registrationEndAt &&
      settings.registrationEndAt.getTime() <= settings.registrationStartAt.getTime()
    ) {
      throw new Error('Thời gian đóng đăng ký phải sau thời gian mở đăng ký.');
    }

    const target = events.find((e) => e.id === eventId);
    const targetIds =
      target?.groupId
        ? events.filter((e) => e.groupId === target.groupId).map((e) => e.id)
        : [eventId];
    const targetIdSet = new Set(targetIds);

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) =>
          targetIdSet.has(e.id)
            ? {
                ...e,
                isRegistrationOpen: settings.isRegistrationOpen,
                registrationStartAt: settings.registrationStartAt,
                registrationEndAt: settings.registrationEndAt,
              }
            : e
        )
      );
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const id of targetIds) {
        batch.update(doc(db, 'events', id), {
          isRegistrationOpen: settings.isRegistrationOpen,
          registrationStartAt: settings.registrationStartAt
            ? Timestamp.fromDate(settings.registrationStartAt)
            : null,
          registrationEndAt: settings.registrationEndAt
            ? Timestamp.fromDate(settings.registrationEndAt)
            : null,
        });
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  const updateEventMilestoneSettings = async (
    eventId: string,
    milestone: 'checkin' | 'checkout',
    settings: {
      isOpen: boolean;
      startAt: Date | null;
      endAt: Date | null;
      manualClose?: boolean;
    }
  ) => {
    const targetEvent = events.find((e) => e.id === eventId);
    const serverNow = getServerNow();

    // Khi Admin bấm Tắt thủ công (hoặc tắt công tắc khi cổng đang mở theo khung giờ hẹn)
    const currentlyOpenByWindow = targetEvent
      ? milestone === 'checkin'
        ? evaluateCheckInWindow(targetEvent, serverNow).isOpen
        : evaluateCheckOutWindow(targetEvent, serverNow).isOpen
      : false;

    const isManualTurnOff =
      Boolean(settings.manualClose) || (!settings.isOpen && currentlyOpenByWindow);

    if (isManualTurnOff) {
      const existingStart =
        milestone === 'checkin'
          ? targetEvent?.checkInStartAt ?? settings.startAt
          : targetEvent?.checkOutStartAt ?? settings.startAt;
      const existingEnd =
        milestone === 'checkin'
          ? targetEvent?.checkInEndAt ?? settings.endAt
          : targetEvent?.checkOutEndAt ?? settings.endAt;

      const resolved = resolveManualGateCloseUpdate({
        startAt: existingStart,
        endAt: existingEnd,
        serverNow,
      });

      if (isDemoMode) {
        setEvents((prev) =>
          prev.map((e) => {
            if (e.id !== eventId) return e;
            if (milestone === 'checkin') {
              return {
                ...e,
                isCheckInOpen: false,
                checkInStartAt: resolved.nextStartAt,
                checkInEndAt: resolved.nextEndAt,
                checkInDurationMinutes: null,
              };
            }
            return {
              ...e,
              isCheckOutOpen: false,
              checkOutStartAt: resolved.nextStartAt,
              checkOutEndAt: resolved.nextEndAt,
              checkOutDurationMinutes: null,
            };
          })
        );
        return;
      }

      try {
        if (milestone === 'checkin') {
          await updateDoc(doc(db, 'events', eventId), {
            isCheckInOpen: false,
            checkInStartAt:
              resolved.mode === 'end_now' && resolved.nextStartAt
                ? Timestamp.fromDate(resolved.nextStartAt)
                : null,
            checkInEndAt: resolved.mode === 'end_now' ? serverTimestamp() : null,
            checkInDurationMinutes: null,
          });
        } else {
          await updateDoc(doc(db, 'events', eventId), {
            isCheckOutOpen: false,
            checkOutStartAt:
              resolved.mode === 'end_now' && resolved.nextStartAt
                ? Timestamp.fromDate(resolved.nextStartAt)
                : null,
            checkOutEndAt: resolved.mode === 'end_now' ? serverTimestamp() : null,
            checkOutDurationMinutes: null,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
      }
      return;
    }

    if (
      settings.startAt &&
      settings.endAt &&
      settings.endAt.getTime() <= settings.startAt.getTime()
    ) {
      throw new Error('Thời gian đóng cổng phải sau thời gian mở cổng.');
    }

    const durationMins =
      settings.startAt && settings.endAt
        ? Math.max(
            1,
            Math.min(
              1440,
              Math.round((settings.endAt.getTime() - settings.startAt.getTime()) / 60000)
            )
          )
        : null;

    // Nếu cài đặt khung giờ hẹn (startAt != null) thì để isCheckInOpen/isCheckOutOpen = false
    // để cổng tự động mở khi serverNow chạm startAt và tự động đóng khi vượt quá endAt.
    const nextManualOpenFlag = settings.startAt ? false : Boolean(settings.isOpen);

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) => {
          if (e.id !== eventId) return e;
          if (milestone === 'checkin') {
            return {
              ...e,
              isCheckInOpen: nextManualOpenFlag,
              checkInStartAt: settings.startAt,
              checkInEndAt: settings.endAt,
              checkInDurationMinutes: durationMins,
            };
          }
          return {
            ...e,
            isCheckOutOpen: nextManualOpenFlag,
            checkOutStartAt: settings.startAt,
            checkOutEndAt: settings.endAt,
            checkOutDurationMinutes: durationMins,
          };
        })
      );
      return;
    }

    try {
      if (milestone === 'checkin') {
        await updateDoc(doc(db, 'events', eventId), {
          isCheckInOpen: nextManualOpenFlag,
          checkInStartAt: settings.startAt ? Timestamp.fromDate(settings.startAt) : null,
          checkInEndAt: settings.endAt ? Timestamp.fromDate(settings.endAt) : null,
          checkInDurationMinutes: durationMins,
        });
      } else {
        await updateDoc(doc(db, 'events', eventId), {
          isCheckOutOpen: nextManualOpenFlag,
          checkOutStartAt: settings.startAt ? Timestamp.fromDate(settings.startAt) : null,
          checkOutEndAt: settings.endAt ? Timestamp.fromDate(settings.endAt) : null,
          checkOutDurationMinutes: durationMins,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  const updateEventAttendanceSettings = async (
    eventId: string,
    settings: {
      checkInStartAt: Date | null;
      checkInDurationMinutes: number | null;
      checkOutStartAt: Date | null;
      checkOutDurationMinutes: number | null;
    }
  ) => {
    const ciStart = settings.checkInStartAt || null;
    const ciDur =
      ciStart && settings.checkInDurationMinutes
        ? Math.max(1, Math.min(1440, Math.round(Number(settings.checkInDurationMinutes))))
        : null;
    const ciEnd = ciStart && ciDur ? new Date(ciStart.getTime() + ciDur * 60000) : null;

    const coStart = settings.checkOutStartAt || null;
    const coDur =
      coStart && settings.checkOutDurationMinutes
        ? Math.max(1, Math.min(1440, Math.round(Number(settings.checkOutDurationMinutes))))
        : null;
    const coEnd = coStart && coDur ? new Date(coStart.getTime() + coDur * 60000) : null;

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) =>
          e.id === eventId
            ? {
                ...e,
                isCheckInOpen: Boolean(ciStart && ciDur),
                isCheckOutOpen: Boolean(coStart && coDur),
                checkInStartAt: ciStart,
                checkInEndAt: ciEnd,
                checkInDurationMinutes: ciDur,
                checkOutStartAt: coStart,
                checkOutEndAt: coEnd,
                checkOutDurationMinutes: coDur,
              }
            : e
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'events', eventId), {
        isCheckInOpen: Boolean(ciStart && ciDur),
        isCheckOutOpen: Boolean(coStart && coDur),
        checkInStartAt: ciStart ? Timestamp.fromDate(ciStart) : null,
        checkInEndAt: ciEnd ? Timestamp.fromDate(ciEnd) : null,
        checkInDurationMinutes: ciDur,
        checkOutStartAt: coStart ? Timestamp.fromDate(coStart) : null,
        checkOutEndAt: coEnd ? Timestamp.fromDate(coEnd) : null,
        checkOutDurationMinutes: coDur,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  const callAdminDeleteEventsApi = async (eventIds: string[]) => {
    const cleanIds = Array.from(new Set(eventIds.map((id) => id.trim()).filter(Boolean)));
    if (cleanIds.length === 0) return;

    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }

    const response = await fetch('/api/admin/delete-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ eventIds: cleanIds }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };

    if (!response.ok || data.ok === false) {
      throw new Error(data.error || 'Không thể xóa sự kiện và dữ liệu ảnh liên quan.');
    }
  };

  const deleteEvent = async (eventId: string) => {
    if (isDemoMode) {
      setEvents((prev) => prev.filter((e) => e.id !== eventId));
      setParticipations((prev) => prev.filter((p) => p.eventId !== eventId));
      setAppeals((prev) => prev.filter((a) => a.eventId !== eventId));
      return;
    }

    await callAdminDeleteEventsApi([eventId]);
  };

  const deleteEventGroup = async (groupId: string) => {
    const sessionIds = events.filter((e) => e.groupId === groupId).map((e) => e.id);
    if (sessionIds.length === 0) return;

    if (isDemoMode) {
      const idSet = new Set(sessionIds);
      setEvents((prev) => prev.filter((e) => !idSet.has(e.id)));
      setParticipations((prev) => prev.filter((p) => !idSet.has(p.eventId)));
      setAppeals((prev) => prev.filter((a) => !idSet.has(a.eventId)));
      return;
    }

    await callAdminDeleteEventsApi(sessionIds);
  };

  /**
   * Tải đầy đủ danh sách participations cho toàn bộ các buổi trong 1 nhóm sự kiện (phục vụ xuất Excel nhiều sheet)
   */
  const fetchGroupParticipations = async (eventIds: string[]): Promise<ParticipationDoc[]> => {
    const uniqueIds = Array.from(new Set(eventIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];

    if (isDemoMode) {
      const idSet = new Set(uniqueIds);
      return participations.filter((p) => idSet.has(p.eventId));
    }

    try {
      const results: ParticipationDoc[] = [];
      const chunks = chunkList(uniqueIds, 10);
      for (const chunk of chunks) {
        const snap = await getDocs(
          query(collection(db, 'participations'), where('eventId', 'in', chunk))
        );
        snap.docs.forEach((d) => {
          const data = d.data();
          results.push({
            id: d.id,
            eventId: String(data.eventId || ''),
            semesterId: String(data.semesterId || ''),
            studentCode: String(data.studentCode || ''),
            fullName: String(data.fullName || ''),
            className: String(data.className || ''),
            note: String(data.note || ''),
            source: data.source || 'excel_import',
            status: data.status || 'approved',
            registeredAt: data.registeredAt || null,
            checkInPhotoPath: data.checkInPhotoPath || null,
            checkInPhotoUrl: data.checkInPhotoUrl || null,
            checkInPhotoPublicId: data.checkInPhotoPublicId || data.checkInPhotoPath || null,
            checkInAt: data.checkInAt || null,
            checkInStatus: (data.checkInStatus as MilestoneReviewStatus) || null,
            checkOutPhotoPath: data.checkOutPhotoPath || null,
            checkOutPhotoUrl: data.checkOutPhotoUrl || null,
            checkOutPhotoPublicId: data.checkOutPhotoPublicId || data.checkOutPhotoPath || null,
            checkOutAt: data.checkOutAt || null,
            checkOutStatus: (data.checkOutStatus as MilestoneReviewStatus) || null,
            attendanceLevel: (data.attendanceLevel as AttendanceLevel) || null,
            customMaxPoints:
              typeof data.customMaxPoints === 'number'
                ? cleanDecimalPoints(data.customMaxPoints)
                : null,
            earnedPoints:
              typeof data.earnedPoints === 'number'
                ? cleanDecimalPoints(data.earnedPoints)
                : null,
            reviewedBy: data.reviewedBy || null,
            reviewedAt: data.reviewedAt || null,
          });
        });
      }
      return results;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'participations');
    }
  };

  const finalizeEvent = async (eventId: string) => {
    const now = new Date();
    const expireDate = computeImagesExpireAt(now);

    if (isDemoMode) {
      setEvents((prev) =>
        prev.map((e) =>
          e.id === eventId
            ? {
                ...e,
                status: 'finalized',
                isRegistrationOpen: false,
                isCheckInOpen: false,
                isCheckOutOpen: false,
                finalizedAt: now,
                imagesExpireAt: expireDate,
              }
            : e
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'events', eventId), {
        status: 'finalized',
        isRegistrationOpen: false,
        isCheckInOpen: false,
        isCheckOutOpen: false,
        finalizedAt: serverTimestamp(),
        imagesExpireAt: Timestamp.fromDate(expireDate),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
    }
  };

  const importExcelParticipations = async (
    eventId: string,
    validAttendedRows: ExcelParsedRow[]
  ): Promise<{ savedCount: number; newUsersCount: number }> => {
    const targetEvent = events.find((e) => e.id === eventId);
    if (!targetEvent) {
      throw new Error('Không tìm thấy sự kiện đã chọn để import.');
    }
    const adminCode = currentUser?.studentCode || 'ADMIN';
    const fullPts = cleanDecimalPoints(targetEvent.points);

    const existingUsersByCode = new Map<string, UserDoc>();
    users.forEach((u) => existingUsersByCode.set(u.studentCode, u));

    let newUsersCount = 0;

    if (isDemoMode) {
      const now = new Date();
      const updatedUsersMap = new Map(existingUsersByCode);
      const updatedParticipationsMap = new Map<string, ParticipationDoc>();
      participations.forEach((p) => updatedParticipationsMap.set(p.id, p));

      for (const row of validAttendedRows) {
        const code = normalizeStudentCode(row.studentCode);
        const partId = `${eventId}_${code}`;
        const existingPart = updatedParticipationsMap.get(partId);
        const studentMaxPts = getEffectiveEventPointsForParticipation(existingPart, fullPts);
        const rowAttendanceLevel: AttendanceLevel =
          row.attendanceLevel || (row.isAttended ? 'full' : 'none');
        const resolved = resolveExcelImportParticipationFields({
          attendanceLevel: rowAttendanceLevel,
          maxPoints: studentMaxPts,
          note: row.note,
        });

        updatedParticipationsMap.set(partId, {
          id: partId,
          eventId,
          semesterId: targetEvent.semesterId,
          studentCode: code,
          fullName: row.fullName,
          className: row.className,
          note: row.note || '',
          source: 'excel_import',
          status: resolved.status,
          registeredAt: existingPart?.registeredAt || now,
          checkInPhotoPath: existingPart?.checkInPhotoPath || null,
          checkInPhotoUrl: existingPart?.checkInPhotoUrl || null,
          checkInPhotoPublicId: existingPart?.checkInPhotoPublicId || null,
          checkInAt:
            resolved.checkInStatus === 'approved'
              ? existingPart?.checkInAt || now
              : existingPart?.checkInAt || null,
          checkInStatus: resolved.checkInStatus,
          checkOutPhotoPath: existingPart?.checkOutPhotoPath || null,
          checkOutPhotoUrl: existingPart?.checkOutPhotoUrl || null,
          checkOutPhotoPublicId: existingPart?.checkOutPhotoPublicId || null,
          checkOutAt:
            resolved.checkOutStatus === 'approved'
              ? existingPart?.checkOutAt || now
              : existingPart?.checkOutAt || null,
          checkOutStatus: resolved.checkOutStatus,
          attendanceLevel: resolved.attendanceLevel,
          customMaxPoints:
            typeof existingPart?.customMaxPoints === 'number'
              ? cleanDecimalPoints(existingPart.customMaxPoints)
              : null,
          earnedPoints: resolved.earnedPoints,
          reviewedBy: adminCode,
          reviewedAt: now,
        });

        const existingUser = updatedUsersMap.get(code);
        if (!existingUser) {
          newUsersCount++;
          updatedUsersMap.set(code, {
            studentCode: code,
            uid: null,
            email: `${code.toLowerCase()}@actvn.edu.vn`,
            fullName: row.fullName,
            className: row.className,
            role: 'student',
            promotedBy: null,
            updatedAt: now,
          });
        } else {
          updatedUsersMap.set(code, {
            ...existingUser,
            fullName: row.fullName,
            className: row.className,
            updatedAt: now,
          });
        }
      }

      setUsers(Array.from(updatedUsersMap.values()));
      setParticipations(Array.from(updatedParticipationsMap.values()));
      return { savedCount: validAttendedRows.length, newUsersCount };
    }

    const CHUNK_SIZE = 200;
    try {
      for (let i = 0; i < validAttendedRows.length; i += CHUNK_SIZE) {
        const chunk = validAttendedRows.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);

        for (const row of chunk) {
          const code = normalizeStudentCode(row.studentCode);
          const partId = `${eventId}_${code}`;
          const existingPart = participations.find((p) => p.id === partId);
          const studentMaxPts = getEffectiveEventPointsForParticipation(existingPart, fullPts);
          const rowAttendanceLevel: AttendanceLevel =
            row.attendanceLevel || (row.isAttended ? 'full' : 'none');
          const resolved = resolveExcelImportParticipationFields({
            attendanceLevel: rowAttendanceLevel,
            maxPoints: studentMaxPts,
            note: row.note,
          });
          const partRef = doc(db, 'participations', partId);

          batch.set(partRef, {
            eventId,
            semesterId: targetEvent.semesterId,
            studentCode: code,
            fullName: row.fullName.slice(0, 120),
            className: row.className.slice(0, 50),
            note: (row.note || '').slice(0, 500),
            source: 'excel_import',
            status: resolved.status,
            registeredAt: existingPart?.registeredAt || serverTimestamp(),
            checkInPhotoPath: existingPart?.checkInPhotoPath || null,
            checkInPhotoUrl: existingPart?.checkInPhotoUrl || null,
            checkInPhotoPublicId: existingPart?.checkInPhotoPublicId || null,
            checkInAt:
              resolved.checkInStatus === 'approved'
                ? existingPart?.checkInAt || serverTimestamp()
                : existingPart?.checkInAt || null,
            checkInStatus: resolved.checkInStatus,
            checkOutPhotoPath: existingPart?.checkOutPhotoPath || null,
            checkOutPhotoUrl: existingPart?.checkOutPhotoUrl || null,
            checkOutPhotoPublicId: existingPart?.checkOutPhotoPublicId || null,
            checkOutAt:
              resolved.checkOutStatus === 'approved'
                ? existingPart?.checkOutAt || serverTimestamp()
                : existingPart?.checkOutAt || null,
            checkOutStatus: resolved.checkOutStatus,
            attendanceLevel: resolved.attendanceLevel,
            customMaxPoints:
              typeof existingPart?.customMaxPoints === 'number'
                ? cleanDecimalPoints(existingPart.customMaxPoints)
                : null,
            earnedPoints: resolved.earnedPoints,
            reviewedBy: adminCode,
            reviewedAt: serverTimestamp(),
          });

          const userRef = doc(db, 'users', code);
          const existingUser = existingUsersByCode.get(code);

          if (!existingUser) {
            newUsersCount++;
            batch.set(userRef, {
              uid: null,
              email: `${code.toLowerCase()}@actvn.edu.vn`,
              fullName: row.fullName.slice(0, 120),
              className: row.className.slice(0, 50),
              role: 'student',
              promotedBy: null,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(userRef, {
              fullName: row.fullName.slice(0, 120),
              className: row.className.slice(0, 50),
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();
      }

      // Đồng bộ lại danh sách hồ sơ trên giao diện Admin sau khi import Excel sự kiện
      setUsers((prev) => {
        const merged = new Map<string, UserDoc>();
        prev.forEach((u) => merged.set(u.studentCode, u));
        const now = new Date();
        for (const row of validAttendedRows) {
          const code = normalizeStudentCode(row.studentCode);
          const existing = merged.get(code);
          if (!existing) {
            merged.set(code, {
              studentCode: code,
              uid: null,
              email: `${code.toLowerCase()}@actvn.edu.vn`,
              fullName: row.fullName.slice(0, 120),
              className: row.className.slice(0, 50),
              role: 'student',
              promotedBy: null,
              updatedAt: now,
            });
          } else {
            merged.set(code, {
              ...existing,
              fullName: row.fullName.slice(0, 120),
              className: row.className.slice(0, 50),
              updatedAt: now,
            });
          }
        }
        return Array.from(merged.values());
      });

      return { savedCount: validAttendedRows.length, newUsersCount };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'participations');
    }
  };

  /**
   * Điểm danh thủ công & sửa mức điểm riêng cho từng sinh viên:
   * - Hỗ trợ tùy chỉnh điểm rèn luyện tối đa riêng cho sinh viên (customMaxPoints)
   * - Hỗ trợ chọn mức độ "Tham gia đủ" (100%), "Tham gia một nửa" (50%), hoặc giữ nguyên chưa ghi nhận ('none')
   */
  const upsertManualParticipation = async (params: {
    eventId: string;
    studentCode: string;
    fullName: string;
    className: string;
    note: string;
    attendanceLevel?: 'full' | 'half' | 'none';
    customMaxPoints?: number | null;
  }) => {
    const targetEvent = events.find((e) => e.id === params.eventId);
    if (!targetEvent) throw new Error('Không tìm thấy sự kiện.');

    const code = normalizeStudentCode(params.studentCode);
    const cleanName = params.fullName.trim().slice(0, 120);
    const cleanClass = params.className.trim().toUpperCase().slice(0, 50);
    const cleanNote = params.note.trim().slice(0, 500);
    const partId = `${params.eventId}_${code}`;
    const adminCode = currentUser?.studentCode || 'ADMIN';
    const level: AttendanceLevel =
      params.attendanceLevel === 'half'
        ? 'half'
        : params.attendanceLevel === 'none'
        ? 'none'
        : 'full';

    const defaultEventPts = cleanDecimalPoints(targetEvent.points);
    const existingPart = participations.find((p) => p.id === partId);

    let normalizedCustomMax: number | null = null;
    if (
      typeof params.customMaxPoints === 'number' &&
      Number.isFinite(params.customMaxPoints)
    ) {
      const clamped = cleanDecimalPoints(Math.max(0, Math.min(1000, params.customMaxPoints)));
      normalizedCustomMax = clamped !== defaultEventPts ? clamped : null;
    } else if (
      params.customMaxPoints === undefined &&
      typeof existingPart?.customMaxPoints === 'number'
    ) {
      const existingCustom = cleanDecimalPoints(existingPart.customMaxPoints);
      normalizedCustomMax = existingCustom !== defaultEventPts ? existingCustom : null;
    }

    const effectiveMaxPts =
      normalizedCustomMax !== null ? normalizedCustomMax : defaultEventPts;

    const earnedPts =
      level === 'full'
        ? effectiveMaxPts
        : level === 'half'
        ? cleanDecimalPoints(effectiveMaxPts / 2)
        : 0;

    const nextStatus =
      level === 'none'
        ? existingPart &&
          (existingPart.status === 'pending_review' || existingPart.status === 'rejected')
          ? existingPart.status
          : 'registered'
        : 'approved';

    const nextSource = level === 'none' ? existingPart?.source || 'manual' : 'manual';

    const nextCheckInStatus: MilestoneReviewStatus =
      level === 'none'
        ? existingPart?.checkInStatus === 'approved'
          ? 'none'
          : existingPart?.checkInStatus || 'none'
        : 'approved';

    const nextCheckOutStatus: MilestoneReviewStatus =
      level === 'full'
        ? 'approved'
        : level === 'none'
        ? existingPart?.checkOutStatus === 'approved'
          ? 'none'
          : existingPart?.checkOutStatus || 'none'
        : existingPart?.checkOutStatus === 'approved'
        ? 'none'
        : existingPart?.checkOutStatus || 'none';

    if (isDemoMode) {
      const now = new Date();
      setParticipations((prev) => {
        const filtered = prev.filter((p) => p.id !== partId);
        return [
          {
            id: partId,
            eventId: params.eventId,
            semesterId: targetEvent.semesterId,
            studentCode: code,
            fullName: cleanName,
            className: cleanClass,
            note: cleanNote,
            source: nextSource,
            status: nextStatus,
            registeredAt: existingPart?.registeredAt || now,
            checkInPhotoPath: existingPart?.checkInPhotoPath || null,
            checkInPhotoUrl: existingPart?.checkInPhotoUrl || null,
            checkInPhotoPublicId: existingPart?.checkInPhotoPublicId || null,
            checkInAt:
              level === 'none' ? existingPart?.checkInAt || null : existingPart?.checkInAt || now,
            checkInStatus: nextCheckInStatus,
            checkOutPhotoPath: existingPart?.checkOutPhotoPath || null,
            checkOutPhotoUrl: existingPart?.checkOutPhotoUrl || null,
            checkOutPhotoPublicId: existingPart?.checkOutPhotoPublicId || null,
            checkOutAt:
              level === 'full'
                ? existingPart?.checkOutAt || now
                : existingPart?.checkOutAt || null,
            checkOutStatus: nextCheckOutStatus,
            attendanceLevel: level,
            customMaxPoints: normalizedCustomMax,
            earnedPoints: earnedPts,
            reviewedBy: adminCode,
            reviewedAt: now,
          },
          ...filtered,
        ];
      });

      setUsers((prev) => {
        const exists = prev.some((u) => u.studentCode === code);
        if (exists) return prev;
        return [
          ...prev,
          {
            studentCode: code,
            uid: null,
            email: `${code.toLowerCase()}@actvn.edu.vn`,
            fullName: cleanName,
            className: cleanClass,
            role: 'student',
            promotedBy: null,
            updatedAt: now,
          },
        ];
      });
      return;
    }

    try {
      const batch = writeBatch(db);
      const partRef = doc(db, 'participations', partId);
      batch.set(partRef, {
        eventId: params.eventId,
        semesterId: targetEvent.semesterId,
        studentCode: code,
        fullName: cleanName,
        className: cleanClass,
        note: cleanNote,
        source: nextSource,
        status: nextStatus,
        registeredAt: existingPart?.registeredAt || serverTimestamp(),
        checkInPhotoPath: existingPart?.checkInPhotoPath || null,
        checkInPhotoUrl: existingPart?.checkInPhotoUrl || null,
        checkInPhotoPublicId: existingPart?.checkInPhotoPublicId || null,
        checkInAt:
          level === 'none'
            ? existingPart?.checkInAt || null
            : existingPart?.checkInAt || serverTimestamp(),
        checkInStatus: nextCheckInStatus,
        checkOutPhotoPath: existingPart?.checkOutPhotoPath || null,
        checkOutPhotoUrl: existingPart?.checkOutPhotoUrl || null,
        checkOutPhotoPublicId: existingPart?.checkOutPhotoPublicId || null,
        checkOutAt:
          level === 'full'
            ? existingPart?.checkOutAt || serverTimestamp()
            : existingPart?.checkOutAt || null,
        checkOutStatus: nextCheckOutStatus,
        attendanceLevel: level,
        customMaxPoints: normalizedCustomMax,
        earnedPoints: earnedPts,
        reviewedBy: adminCode,
        reviewedAt: serverTimestamp(),
      });

      const existingUser = users.find((u) => u.studentCode === code);
      if (!existingUser) {
        batch.set(doc(db, 'users', code), {
          uid: null,
          email: `${code.toLowerCase()}@actvn.edu.vn`,
          fullName: cleanName,
          className: cleanClass,
          role: 'student',
          promotedBy: null,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (!existingUser) {
        setUsers((prev) => {
          if (prev.some((u) => u.studentCode === code)) return prev;
          return [
            ...prev,
            {
              studentCode: code,
              uid: null,
              email: `${code.toLowerCase()}@actvn.edu.vn`,
              fullName: cleanName,
              className: cleanClass,
              role: 'student',
              promotedBy: null,
              updatedAt: new Date(),
            },
          ];
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `participations/${partId}`);
    }
  };

  const removeParticipation = async (eventId: string, studentCode: string) => {
    const code = normalizeStudentCode(studentCode);
    const partId = `${eventId}_${code}`;

    if (isDemoMode) {
      setParticipations((prev) => prev.filter((p) => p.id !== partId));
      return;
    }

    try {
      await deleteDoc(doc(db, 'participations', partId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `participations/${partId}`);
    }
  };

  /**
   * Sinh viên đăng ký tham gia sự kiện (PHẦN 1.1)
   */
  const registerForEvent = async (eventId: string) => {
    if (!currentUser) {
      throw new Error('Vui lòng đăng nhập để đăng ký sự kiện.');
    }
    const targetEvent = events.find((e) => e.id === eventId);
    if (!targetEvent) {
      throw new Error('Không tìm thấy sự kiện.');
    }

    const regWindow = evaluateEventRegistrationWindow(targetEvent, getServerNow());
    if (!regWindow.isOpen) {
      throw new Error(
        `Cổng đăng ký sự kiện hiện đã đóng${regWindow.detail ? ` (${regWindow.detail})` : ''}.`
      );
    }

    const code = normalizeStudentCode(currentUser.studentCode);
    const partId = `${eventId}_${code}`;
    const existingPart = participations.find((p) => p.id === partId);
    if (existingPart) {
      return;
    }

    const cleanName = currentUser.fullName.trim().slice(0, 120) || code;
    const cleanClass = currentUser.className.trim().toUpperCase().slice(0, 50) || 'ACTVN';
    const noteText = 'Đăng ký trực tuyến trên hệ thống';

    if (isDemoMode) {
      const now = new Date();
      setParticipations((prev) => [
        {
          id: partId,
          eventId: targetEvent.id,
          semesterId: targetEvent.semesterId,
          studentCode: code,
          fullName: cleanName,
          className: cleanClass,
          note: noteText,
          source: 'web_checkin',
          status: 'registered',
          registeredAt: now,
          checkInPhotoPath: null,
          checkInPhotoUrl: null,
          checkInPhotoPublicId: null,
          checkInAt: null,
          checkInStatus: 'none',
          checkOutPhotoPath: null,
          checkOutPhotoUrl: null,
          checkOutPhotoPublicId: null,
          checkOutAt: null,
          checkOutStatus: 'none',
          attendanceLevel: 'none',
          earnedPoints: 0,
          reviewedBy: null,
          reviewedAt: null,
        },
        ...prev.filter((p) => p.id !== partId),
      ]);
      return;
    }

    try {
      await setDoc(doc(db, 'participations', partId), {
        eventId: targetEvent.id,
        semesterId: targetEvent.semesterId,
        studentCode: code,
        fullName: cleanName,
        className: cleanClass,
        note: noteText,
        source: 'web_checkin',
        status: 'registered',
        registeredAt: serverTimestamp(),
        checkInPhotoPath: null,
        checkInPhotoUrl: null,
        checkInPhotoPublicId: null,
        checkInAt: null,
        checkInStatus: 'none',
        checkOutPhotoPath: null,
        checkOutPhotoUrl: null,
        checkOutPhotoPublicId: null,
        checkOutAt: null,
        checkOutStatus: 'none',
        attendanceLevel: 'none',
        earnedPoints: 0,
        reviewedBy: null,
        reviewedAt: null,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `participations/${partId}`);
    }
  };

  /**
   * Sinh viên đăng ký 1 hoặc nhiều buổi cùng lúc (không hủy các buổi đã đăng ký trước đó)
   */
  const registerForEvents = async (eventIds: string[]): Promise<{ registeredCount: number }> => {
    if (!currentUser) {
      throw new Error('Vui lòng đăng nhập để đăng ký sự kiện.');
    }
    const uniqueIds = Array.from(new Set(eventIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('Vui lòng chọn ít nhất 1 buổi.');
    }

    const code = normalizeStudentCode(currentUser.studentCode);
    const serverNow = getServerNow();
    const targetEvents: EventDoc[] = [];

    for (const eid of uniqueIds) {
      const evt = events.find((e) => e.id === eid);
      if (!evt) continue;
      const partId = `${eid}_${code}`;
      if (participations.some((p) => p.id === partId)) continue;
      const regWindow = evaluateEventRegistrationWindow(evt, serverNow);
      if (!regWindow.isOpen) {
        throw new Error(
          `Cổng đăng ký đã đóng${regWindow.detail ? ` (${regWindow.detail})` : ''}.`
        );
      }
      targetEvents.push(evt);
    }

    if (targetEvents.length === 0) {
      return { registeredCount: 0 };
    }

    const cleanName = currentUser.fullName.trim().slice(0, 120) || code;
    const cleanClass = currentUser.className.trim().toUpperCase().slice(0, 50) || 'ACTVN';
    const noteText = 'Đăng ký trực tuyến trên hệ thống';

    if (isDemoMode) {
      const now = new Date();
      const newRecords: ParticipationDoc[] = targetEvents.map((evt) => ({
        id: `${evt.id}_${code}`,
        eventId: evt.id,
        semesterId: evt.semesterId,
        studentCode: code,
        fullName: cleanName,
        className: cleanClass,
        note: noteText,
        source: 'web_checkin',
        status: 'registered',
        registeredAt: now,
        checkInPhotoPath: null,
        checkInPhotoUrl: null,
        checkInPhotoPublicId: null,
        checkInAt: null,
        checkInStatus: 'none',
        checkOutPhotoPath: null,
        checkOutPhotoUrl: null,
        checkOutPhotoPublicId: null,
        checkOutAt: null,
        checkOutStatus: 'none',
        attendanceLevel: 'none',
        earnedPoints: 0,
        reviewedBy: null,
        reviewedAt: null,
      }));
      const newIdSet = new Set(newRecords.map((r) => r.id));
      setParticipations((prev) => [...newRecords, ...prev.filter((p) => !newIdSet.has(p.id))]);
      return { registeredCount: newRecords.length };
    }

    try {
      const batch = writeBatch(db);
      for (const evt of targetEvents) {
        const partId = `${evt.id}_${code}`;
        batch.set(doc(db, 'participations', partId), {
          eventId: evt.id,
          semesterId: evt.semesterId,
          studentCode: code,
          fullName: cleanName,
          className: cleanClass,
          note: noteText,
          source: 'web_checkin',
          status: 'registered',
          registeredAt: serverTimestamp(),
          checkInPhotoPath: null,
          checkInPhotoUrl: null,
          checkInPhotoPublicId: null,
          checkInAt: null,
          checkInStatus: 'none',
          checkOutPhotoPath: null,
          checkOutPhotoUrl: null,
          checkOutPhotoPublicId: null,
          checkOutAt: null,
          checkOutStatus: 'none',
          attendanceLevel: 'none',
          earnedPoints: 0,
          reviewedBy: null,
          reviewedAt: null,
        });
      }
      await batch.commit();
      return { registeredCount: targetEvents.length };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'participations');
    }
  };

  /**
   * Tải ảnh lên Cloudinary vào đúng thư mục con theo sự kiện `actvn_events/${eventId}`.
   * - Gửi `folder: actvn_events/${eventId}` kèm `public_id: actvn_events/${eventId}/${fileBase}`.
   * - Nếu Unsigned Upload Preset trên Cloudinary không cho phép truyền `public_id`, tự động thử lại
   *   chỉ gửi `folder: actvn_events/${eventId}` và lưu nguyên văn `public_id` Cloudinary trả về.
   */
  const uploadImageToCloudinary = async (params: {
    blobOrFile: Blob;
    fileNameBase: string;
    eventId: string;
    missingConfigMessage: string;
  }): Promise<{ secureUrl: string; publicId: string }> => {
    const cloudName = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '').trim();
    const uploadPreset = (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '').trim();

    if (!cloudName || !uploadPreset) {
      console.warn(
        'Cloudinary upload is not configured in this environment (VITE_CLOUDINARY_CLOUD_NAME / VITE_CLOUDINARY_UPLOAD_PRESET).'
      );
      throw new Error(params.missingConfigMessage);
    }

    const cleanEventId = params.eventId.trim();
    const folderPath = `actvn_events/${cleanEventId}`;
    const desiredPublicId = `${folderPath}/${params.fileNameBase}`;
    const uploadEndpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
      cloudName
    )}/image/upload`;

    const postUpload = async (includePublicId: boolean) => {
      const formData = new FormData();
      formData.append('file', params.blobOrFile, `${params.fileNameBase}.jpg`);
      formData.append('upload_preset', uploadPreset);
      formData.append('folder', folderPath);
      if (includePublicId) {
        formData.append('public_id', desiredPublicId);
      }

      const response = await fetch(uploadEndpoint, {
        method: 'POST',
        body: formData,
      });

      const data = (await response.json().catch(() => ({}))) as {
        secure_url?: string;
        public_id?: string;
        error?: { message?: string };
      };

      return { response, data };
    };

    try {
      let attempt = await postUpload(true);

      // Dự phòng tự động nếu unsigned preset không cho phép gửi tham số public_id
      if (
        !attempt.response.ok &&
        attempt.response.status === 400 &&
        /public_id/i.test(attempt.data.error?.message || '')
      ) {
        attempt = await postUpload(false);
      }

      if (!attempt.response.ok || !attempt.data.secure_url || !attempt.data.public_id) {
        console.error(
          'Cloudinary upload error:',
          attempt.data.error?.message || attempt.data
        );
        throw new Error('Không thể tải ảnh lên máy chủ lưu trữ. Vui lòng thử lại.');
      }

      return {
        secureUrl: attempt.data.secure_url,
        publicId: attempt.data.public_id,
      };
    } catch (uploadErr: unknown) {
      if (
        uploadErr instanceof Error &&
        uploadErr.message.startsWith('Không thể tải ảnh')
      ) {
        throw uploadErr;
      }
      console.error('Cloudinary request failed:', uploadErr);
      throw new Error('Không thể kết nối máy chủ lưu trữ ảnh. Vui lòng thử lại.');
    }
  };

  /**
   * Gọi POST /api/delete-photo kèm Firebase ID Token theo cơ chế Xóa trước - Cập nhật sau (Delete-First):
   * - Hỗ trợ xóa 1 ảnh hoặc xóa gộp nhiều ảnh (tối đa 20 ảnh) trong 1 request duy nhất.
   * - Tuyệt đối KHÔNG nuốt lỗi: nếu HTTP không 2xx hoặc body.ok !== true thì ném lỗi tiếng Việt rõ ràng
   *   để hủy cập nhật Firestore và cho phép Admin bấm thử lại.
   */
  const deleteCloudinaryPhotosStrict = async (rawPublicIds: Array<string | null | undefined>) => {
    const normalizedIds = Array.from(
      new Set(
        rawPublicIds
          .map((item) => normalizeCloudinaryPublicId(item))
          .filter((id): id is string => Boolean(id))
      )
    );
    if (normalizedIds.length === 0) return;

    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi thử lại.');
    }

    let response: Response;
    try {
      response = await fetch('/api/delete-photo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(
          normalizedIds.length === 1
            ? { publicId: normalizedIds[0], publicIds: normalizedIds }
            : { publicIds: normalizedIds }
        ),
      });
    } catch {
      throw new Error(
        'Không thể kết nối máy chủ để xóa ảnh. Chưa cập nhật trạng thái từ chối — vui lòng thử lại.'
      );
    }

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };

    if (!response.ok || data.ok !== true) {
      const sanitizedDetail = (data.error || '')
        .replace(/cloudinary/gi, 'máy chủ lưu trữ ảnh')
        .replace(/public_id|publicId/gi, 'mã ảnh')
        .replace(/VITE_[A-Z0-9_]+/g, 'cấu hình máy chủ')
        .replace(/internal/gi, 'hệ thống')
        .trim();

      if (response.status === 401) {
        throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi thử lại.');
      }
      if (response.status === 403) {
        throw new Error(sanitizedDetail || 'Bạn không có quyền xóa ảnh này.');
      }
      throw new Error(
        sanitizedDetail
          ? `Xóa ảnh thất bại: ${sanitizedDetail} Chưa cập nhật trạng thái — vui lòng thử lại.`
          : `Không thể xóa ảnh trên máy chủ lưu trữ (mã lỗi ${response.status}). Chưa cập nhật trạng thái — vui lòng thử lại.`
      );
    }
  };

  /**
   * Xóa ảnh cũ mang tính dọn rác best-effort (chỉ dùng khi sinh viên tự gửi ảnh mới thay thế ảnh cũ).
   */
  const deleteCloudinaryPhotoBestEffort = async (publicId: string | null | undefined) => {
    try {
      await deleteCloudinaryPhotosStrict([publicId]);
    } catch {
      // Không chặn luồng nộp ảnh mới của sinh viên nếu ảnh cũ đã bị xóa trước đó
    }
  };

  /**
   * Sinh viên chụp ảnh trực tiếp (có Watermark & nén ~200–300KB, < 500KB)
   * và upload lên Cloudinary (thư mục con actvn_events/${eventId}) + cập nhật Firestore
   */
  const submitStudentMilestonePhoto = async (params: {
    eventId: string;
    milestone: 'checkin' | 'checkout';
    blob: Blob;
    dataUrl: string;
  }) => {
    if (!currentUser) {
      throw new Error('Vui lòng đăng nhập để thực hiện điểm danh.');
    }
    const targetEvent = events.find((e) => e.id === params.eventId);
    if (!targetEvent) {
      throw new Error('Không tìm thấy sự kiện.');
    }

    const code = normalizeStudentCode(currentUser.studentCode);
    const partId = `${params.eventId}_${code}`;
    const existingPart = participations.find((p) => p.id === partId);

    // Bắt buộc đã đăng ký mới được điểm danh
    if (!existingPart) {
      throw new Error('Bạn chưa đăng ký sự kiện này nên không thể điểm danh');
    }

    // Kiểm tra mốc Check-in / Check-out đang mở theo giờ máy chủ
    const serverNow = getServerNow();
    const milestoneWindow =
      params.milestone === 'checkin'
        ? evaluateCheckInWindow(targetEvent, serverNow)
        : evaluateCheckOutWindow(targetEvent, serverNow);

    if (!milestoneWindow.isOpen) {
      throw new Error(
        `Cổng ${params.milestone === 'checkin' ? 'Check-in' : 'Check-out'} hiện đã đóng${
          milestoneWindow.detail ? ` (${milestoneWindow.detail})` : ''
        }.`
      );
    }

    // Ghi nhận public_id cũ nếu sinh viên đang chụp & gửi lại ảnh mới
    const previousPublicId = resolveParticipationMilestonePublicId(existingPart, params.milestone);

    const randomHex = Array.from(
      typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
        ? crypto.getRandomValues(new Uint8Array(6))
        : new Uint8Array([
            Math.floor(Math.random() * 256),
            Math.floor(Math.random() * 256),
            Math.floor(Math.random() * 256),
            Math.floor(Math.random() * 256),
            Math.floor(Math.random() * 256),
            Math.floor(Math.random() * 256),
          ])
    )
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const unpredictableFileBase = `${code}_${params.milestone}_${Date.now()}_${randomHex}`;

    if (isDemoMode) {
      const now = new Date();
      const demoPublicId = `actvn_events/${params.eventId}/${unpredictableFileBase}`;
      setParticipations((prev) =>
        prev.map((p) => {
          if (p.id !== partId) return p;
          if (params.milestone === 'checkin') {
            return {
              ...p,
              status: 'pending_review',
              note: 'Đã nộp ảnh Check-in trực tuyến',
              checkInPhotoPath: demoPublicId,
              checkInPhotoPublicId: demoPublicId,
              checkInPhotoUrl: params.dataUrl,
              checkInAt: now,
              checkInStatus: 'pending_review',
            };
          }
          return {
            ...p,
            status: 'pending_review',
            note: 'Đã nộp ảnh Check-out trực tuyến',
            checkOutPhotoPath: demoPublicId,
            checkOutPhotoPublicId: demoPublicId,
            checkOutPhotoUrl: params.dataUrl,
            checkOutAt: now,
            checkOutStatus: 'pending_review',
          };
        })
      );
      return;
    }

    const { secureUrl, publicId } = await uploadImageToCloudinary({
      blobOrFile: params.blob,
      fileNameBase: unpredictableFileBase,
      eventId: params.eventId,
      missingConfigMessage: 'Chưa cấu hình dịch vụ lưu trữ ảnh trên môi trường hiện tại.',
    });

    // Nếu sinh viên đang gửi lại ảnh mới (trước đó đã có public_id cũ),
    // sau khi upload ảnh mới thành công thì gọi ngầm /api/delete-photo để dọn ảnh cũ
    if (previousPublicId && previousPublicId !== publicId) {
      void deleteCloudinaryPhotoBestEffort(previousPublicId);
    }

    try {
      if (params.milestone === 'checkin') {
        await updateDoc(doc(db, 'participations', partId), {
          status: 'pending_review',
          note: 'Đã nộp ảnh Check-in trực tuyến',
          checkInPhotoPath: publicId.slice(0, 300),
          checkInPhotoPublicId: publicId.slice(0, 500),
          checkInPhotoUrl: secureUrl.slice(0, 2000),
          checkInAt: serverTimestamp(),
          checkInStatus: 'pending_review',
        });
      } else {
        await updateDoc(doc(db, 'participations', partId), {
          status: 'pending_review',
          note: 'Đã nộp ảnh Check-out trực tuyến',
          checkOutPhotoPath: publicId.slice(0, 300),
          checkOutPhotoPublicId: publicId.slice(0, 500),
          checkOutPhotoUrl: secureUrl.slice(0, 2000),
          checkOutAt: serverTimestamp(),
          checkOutStatus: 'pending_review',
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `participations/${partId}`);
    }
  };

  /**
   * Admin Duyệt hoặc Từ chối từng mốc ảnh Check-in / Check-out
   * - Cơ chế Xóa trước - Cập nhật sau (Delete-First): Khi Từ chối, bắt buộc gọi POST /api/delete-photo
   *   xóa vĩnh viễn ảnh trên Cloudinary thành công trước; nếu lỗi thì hủy bỏ hoàn toàn (không sửa Firestore)
   *   và trả lỗi rõ ràng để Admin thử lại.
   */
  const reviewStudentMilestonePhoto = async (params: {
    eventId: string;
    studentCode: string;
    milestone: 'checkin' | 'checkout';
    decision: 'approved' | 'rejected';
  }) => {
    const targetEvent = events.find((e) => e.id === params.eventId);
    if (!targetEvent) throw new Error('Không tìm thấy sự kiện.');

    const code = normalizeStudentCode(params.studentCode);
    const partId = `${params.eventId}_${code}`;
    const existingPart = participations.find((p) => p.id === partId);
    if (!existingPart) throw new Error('Không tìm thấy bản ghi tham gia của sinh viên.');

    const adminCode = currentUser?.studentCode || 'ADMIN';

    // Xác định trạng thái hiện tại của từng mốc
    const currentCiStatus: MilestoneReviewStatus =
      existingPart.checkInStatus ||
      (existingPart.checkInAt ? 'pending_review' : 'none');
    const currentCoStatus: MilestoneReviewStatus =
      existingPart.checkOutStatus ||
      (existingPart.checkOutAt ? 'pending_review' : 'none');

    const nextCiStatus: MilestoneReviewStatus =
      params.milestone === 'checkin' ? params.decision : currentCiStatus;
    const nextCoStatus: MilestoneReviewStatus =
      params.milestone === 'checkout' ? params.decision : currentCoStatus;

    // Delete-First: nếu Từ chối -> xóa vật lý trên Cloudinary trước (hỗ trợ cả tách public_id dự phòng từ URL)
    if (params.decision === 'rejected' && !isDemoMode) {
      const publicIdToDelete = resolveParticipationMilestonePublicId(
        existingPart,
        params.milestone
      );
      if (publicIdToDelete) {
        await deleteCloudinaryPhotosStrict([publicIdToDelete]);
      }
    }

    const effectiveEventPts = getEffectiveEventPointsForParticipation(
      existingPart,
      targetEvent.points
    );
    const evaluation = computeAttendanceAndPoints(
      nextCiStatus,
      nextCoStatus,
      effectiveEventPts
    );

    const nextCiPath =
      params.milestone === 'checkin' && params.decision === 'rejected'
        ? null
        : existingPart.checkInPhotoPath;
    const nextCiPublicId =
      params.milestone === 'checkin' && params.decision === 'rejected'
        ? null
        : existingPart.checkInPhotoPublicId || null;
    const nextCiUrl =
      params.milestone === 'checkin' && params.decision === 'rejected'
        ? null
        : existingPart.checkInPhotoUrl || null;
    const nextCoPath =
      params.milestone === 'checkout' && params.decision === 'rejected'
        ? null
        : existingPart.checkOutPhotoPath;
    const nextCoPublicId =
      params.milestone === 'checkout' && params.decision === 'rejected'
        ? null
        : existingPart.checkOutPhotoPublicId || null;
    const nextCoUrl =
      params.milestone === 'checkout' && params.decision === 'rejected'
        ? null
        : existingPart.checkOutPhotoUrl || null;

    if (isDemoMode) {
      const now = new Date();
      setParticipations((prev) =>
        prev.map((p) =>
          p.id === partId
            ? {
                ...p,
                status: evaluation.overallStatus,
                checkInPhotoPath: nextCiPath,
                checkInPhotoPublicId: nextCiPublicId,
                checkInPhotoUrl: nextCiUrl,
                checkInStatus: nextCiStatus,
                checkOutPhotoPath: nextCoPath,
                checkOutPhotoPublicId: nextCoPublicId,
                checkOutPhotoUrl: nextCoUrl,
                checkOutStatus: nextCoStatus,
                attendanceLevel: evaluation.attendanceLevel,
                earnedPoints: evaluation.earnedPoints,
                reviewedBy: adminCode,
                reviewedAt: now,
              }
            : p
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'participations', partId), {
        status: evaluation.overallStatus,
        checkInPhotoPath: nextCiPath,
        checkInPhotoPublicId: nextCiPublicId,
        checkInPhotoUrl: nextCiUrl,
        checkInStatus: nextCiStatus,
        checkOutPhotoPath: nextCoPath,
        checkOutPhotoPublicId: nextCoPublicId,
        checkOutPhotoUrl: nextCoUrl,
        checkOutStatus: nextCoStatus,
        attendanceLevel: evaluation.attendanceLevel,
        earnedPoints: evaluation.earnedPoints,
        reviewedBy: adminCode,
        reviewedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `participations/${partId}`);
    }
  };

  /**
   * Duyệt hàng loạt tất cả các ảnh đang chờ duyệt ('pending_review') của sự kiện
   */
  const batchApproveEventPendingPhotos = async (
    eventId: string
  ): Promise<{ approvedCount: number }> => {
    const targetEvent = events.find((e) => e.id === eventId);
    if (!targetEvent) throw new Error('Không tìm thấy sự kiện.');

    const adminCode = currentUser?.studentCode || 'ADMIN';
    const pendingParts = participations.filter((p) => {
      if (p.eventId !== eventId) return false;
      const ciPending =
        p.checkInStatus === 'pending_review' ||
        (!p.checkInStatus && Boolean(p.checkInAt) && p.status === 'pending_review');
      const coPending =
        p.checkOutStatus === 'pending_review' ||
        (!p.checkOutStatus && Boolean(p.checkOutAt) && p.status === 'pending_review');
      return ciPending || coPending || p.status === 'pending_review';
    });

    if (pendingParts.length === 0) {
      return { approvedCount: 0 };
    }

    if (isDemoMode) {
      const now = new Date();
      const pendingIds = new Set(pendingParts.map((p) => p.id));
      setParticipations((prev) =>
        prev.map((p) => {
          if (!pendingIds.has(p.id)) return p;
          const curCi: MilestoneReviewStatus =
            p.checkInStatus || (p.checkInAt ? 'pending_review' : 'none');
          const curCo: MilestoneReviewStatus =
            p.checkOutStatus || (p.checkOutAt ? 'pending_review' : 'none');

          const nextCi: MilestoneReviewStatus =
            curCi === 'pending_review' ? 'approved' : curCi;
          const nextCo: MilestoneReviewStatus =
            curCo === 'pending_review' ? 'approved' : curCo;

          // Nếu cả 2 mốc đều 'none' nhưng bản ghi đang 'pending_review', duyệt cả 2 mốc (full)
          const effectiveCi: MilestoneReviewStatus =
            nextCi === 'none' && nextCo === 'none' ? 'approved' : nextCi;
          const effectiveCo: MilestoneReviewStatus =
            nextCi === 'none' && nextCo === 'none' ? 'approved' : nextCo;

          const evalRes = computeAttendanceAndPoints(
            effectiveCi,
            effectiveCo,
            getEffectiveEventPointsForParticipation(p, targetEvent.points)
          );

          return {
            ...p,
            status: evalRes.overallStatus,
            checkInStatus: effectiveCi,
            checkOutStatus: effectiveCo,
            attendanceLevel: evalRes.attendanceLevel,
            earnedPoints: evalRes.earnedPoints,
            reviewedBy: adminCode,
            reviewedAt: now,
          };
        })
      );
      return { approvedCount: pendingParts.length };
    }

    try {
      const batch = writeBatch(db);
      for (const p of pendingParts) {
        const curCi: MilestoneReviewStatus =
          p.checkInStatus || (p.checkInAt ? 'pending_review' : 'none');
        const curCo: MilestoneReviewStatus =
          p.checkOutStatus || (p.checkOutAt ? 'pending_review' : 'none');

        const nextCi: MilestoneReviewStatus =
          curCi === 'pending_review' ? 'approved' : curCi;
        const nextCo: MilestoneReviewStatus =
          curCo === 'pending_review' ? 'approved' : curCo;

        const effectiveCi: MilestoneReviewStatus =
          nextCi === 'none' && nextCo === 'none' ? 'approved' : nextCi;
        const effectiveCo: MilestoneReviewStatus =
          nextCi === 'none' && nextCo === 'none' ? 'approved' : nextCo;

        const evalRes = computeAttendanceAndPoints(
          effectiveCi,
          effectiveCo,
          getEffectiveEventPointsForParticipation(p, targetEvent.points)
        );

        batch.update(doc(db, 'participations', p.id), {
          status: evalRes.overallStatus,
          checkInStatus: effectiveCi,
          checkOutStatus: effectiveCo,
          attendanceLevel: evalRes.attendanceLevel,
          earnedPoints: evalRes.earnedPoints,
          reviewedBy: adminCode,
          reviewedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return { approvedCount: pendingParts.length };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'participations');
    }
  };

  const performStudentCheckIn = async (eventId: string) => {
    const code = normalizeStudentCode(currentUser?.studentCode || '');
    const fullName = currentUser?.fullName || code;
    const dataUrl = makeDemoWatermarkSvgDataUrl(
      fullName,
      code,
      new Date().toLocaleString('vi-VN'),
      'CHECK-IN',
      '#1e293b'
    );
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await submitStudentMilestonePhoto({
      eventId,
      milestone: 'checkin',
      blob,
      dataUrl,
    });
  };

  const performStudentCheckOut = async (eventId: string) => {
    const code = normalizeStudentCode(currentUser?.studentCode || '');
    const fullName = currentUser?.fullName || code;
    const dataUrl = makeDemoWatermarkSvgDataUrl(
      fullName,
      code,
      new Date().toLocaleString('vi-VN'),
      'CHECK-OUT',
      '#334155'
    );
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await submitStudentMilestonePhoto({
      eventId,
      milestone: 'checkout',
      blob,
      dataUrl,
    });
  };

  const toggleUserAdminRole = async (targetStudentCode: string, nextRole: UserRole) => {
    if (!currentUser) throw new Error('Chưa đăng nhập.');
    const guard = canAdminToggleRole(currentUser.studentCode, targetStudentCode);
    if (!guard.allowed) {
      throw new Error(guard.reason || 'Không thể thay đổi quyền của tài khoản này.');
    }

    const code = normalizeStudentCode(targetStudentCode);
    const promotedByVal = nextRole === 'admin' ? currentUser.studentCode : null;

    if (isDemoMode) {
      setUsers((prev) =>
        prev.map((u) =>
          u.studentCode === code
            ? {
                ...u,
                role: nextRole,
                promotedBy: promotedByVal,
                updatedAt: new Date(),
              }
            : u
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'users', code), {
        role: nextRole,
        promotedBy: promotedByVal,
        updatedAt: serverTimestamp(),
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.studentCode === code
            ? {
                ...u,
                role: nextRole,
                promotedBy: promotedByVal,
                updatedAt: new Date(),
              }
            : u
        )
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${code}`);
    }
  };

  /**
   * Nạp danh sách tài khoản sinh viên từ Excel theo từng lô nhỏ (25 SV/lô) qua Vercel API /api/admin/import-accounts
   */
  const importStudentAccountsFromExcel = async (
    students: StudentAccountImportRow[],
    onProgress?: (processed: number, total: number) => void
  ): Promise<{
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    errors: Array<{ studentCode: string; reason: string }>;
  }> => {
    const total = students.length;
    if (total === 0) {
      return { created: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
    }

    const batches = chunkList(students, 25);
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const errors: Array<{ studentCode: string; reason: string }> = [];
    let processed = 0;

    if (isDemoMode) {
      const existingByCode = new Map<string, UserDoc>();
      users.forEach((u) => existingByCode.set(u.studentCode, u));

      for (const batch of batches) {
        const now = new Date();
        for (const item of batch) {
          const existing = existingByCode.get(item.studentCode);
          if (existing?.role === 'admin') {
            skipped++;
            continue;
          }
          const email = `${item.studentCode.toLowerCase()}@actvn.edu.vn`;
          const nextDoc: UserDoc = {
            studentCode: item.studentCode,
            uid: existing?.uid || `demo_uid_${item.studentCode}`,
            email,
            fullName: item.fullName,
            className: item.className,
            role: 'student',
            promotedBy: null,
            updatedAt: now,
          };
          if (existing) {
            updated++;
          } else {
            created++;
          }
          existingByCode.set(item.studentCode, nextDoc);
        }
        processed += batch.length;
        onProgress?.(processed, total);
      }

      setUsers(Array.from(existingByCode.values()));
      return { created, updated, skipped, failed, errors };
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Phiên đăng nhập không hợp lệ.');
    }

    for (const batch of batches) {
      const idToken = await fbUser.getIdToken();
      const response = await fetch('/api/admin/import-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ students: batch }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        created?: number;
        updated?: number;
        skipped?: number;
        failed?: number;
        errors?: Array<{ studentCode: string; reason: string }>;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(payload.error || 'LỖI !');
      }

      created += Number(payload.created || 0);
      updated += Number(payload.updated || 0);
      skipped += Number(payload.skipped || 0);
      failed += Number(payload.failed || 0);
      if (Array.isArray(payload.errors)) {
        errors.push(...payload.errors);
      }

      processed += batch.length;
      onProgress?.(processed, total);
    }

    if (created > 0 || updated > 0) {
      await fetchAllUsersForAdmin();
    }

    return { created, updated, skipped, failed, errors };
  };

  /**
   * Sinh viên gửi đơn Phúc khảo (tối đa 2 lần trong vòng 48 giờ kể từ finalizedAt, bắt buộc đã đăng ký)
   */
  const submitStudentAppeal = async (params: {
    eventId: string;
    attemptNumber: 1 | 2;
    category: AppealCategory;
    reason: string;
    evidenceFiles: Array<{ file: File; previewDataUrl: string }>;
  }): Promise<AppealDoc> => {
    if (!currentUser) {
      throw new Error('Vui lòng đăng nhập.');
    }

    const targetEvent = events.find((e) => e.id === params.eventId);
    if (!targetEvent) {
      throw new Error('Không tìm thấy sự kiện.');
    }

    const studentCode = normalizeStudentCode(currentUser.studentCode);
    const partId = `${params.eventId}_${studentCode}`;
    const existingPart = participations.find((p) => p.id === partId);
    if (!existingPart) {
      throw new Error('Chỉ sinh viên đã đăng ký buổi sự kiện mới được phúc khảo.');
    }

    const now = getServerNow();
    if (!isEventWithinAppealWindow(targetEvent, now)) {
      throw new Error('Đã hết thời hạn phúc khảo 48 giờ.');
    }

    const cleanReason = params.reason.trim().slice(0, MAX_APPEAL_REASON_LENGTH);
    if (!cleanReason) {
      throw new Error('Vui lòng nhập lý do phúc khảo.');
    }

    if (params.evidenceFiles.length > MAX_APPEAL_EVIDENCE_PHOTOS) {
      throw new Error('Tối đa 2 ảnh minh chứng.');
    }

    const existingEventAppeals = appeals.filter(
      (a) => a.eventId === params.eventId && a.studentCode === studentCode
    );
    const attempt1 = existingEventAppeals.find((a) => a.attemptNumber === 1);
    const attempt2 = existingEventAppeals.find((a) => a.attemptNumber === 2);

    if (params.attemptNumber === 1 && attempt1) {
      throw new Error('Bạn đã gửi đơn phúc khảo lần 1.');
    }
    if (params.attemptNumber === 2) {
      if (!attempt1 || attempt1.status !== 'rejected') {
        throw new Error('Chỉ được gửi lần 2 khi đơn lần 1 bị từ chối.');
      }
      if (attempt2) {
        throw new Error('Bạn đã hết lượt phúc khảo cho buổi này.');
      }
    }

    const appealId = buildAppealDocId(params.eventId, studentCode, params.attemptNumber);
    const evidencePhotoUrls: string[] = [];
    const evidencePhotoPublicIds: string[] = [];
    const evidencePhotoPaths: string[] = [];

    if (isDemoMode) {
      params.evidenceFiles.forEach((item, idx) => {
        const fakePublicId = `actvn_events/${params.eventId}/appeal_${studentCode}_${params.attemptNumber}_${Date.now()}_${idx}`;
        evidencePhotoUrls.push(item.previewDataUrl);
        evidencePhotoPublicIds.push(fakePublicId.slice(0, 500));
        evidencePhotoPaths.push(fakePublicId.slice(0, 500));
      });

      const created: AppealDoc = {
        id: appealId,
        eventId: targetEvent.id,
        semesterId: targetEvent.semesterId,
        eventTitle: targetEvent.title.slice(0, 200),
        studentCode,
        fullName: currentUser.fullName.slice(0, 120),
        className: currentUser.className.slice(0, 50),
        attemptNumber: params.attemptNumber,
        category: params.category,
        reason: cleanReason,
        evidencePhotoUrls,
        evidencePhotoPublicIds,
        evidencePhotoPaths,
        status: 'pending',
        adminResponse: null,
        resolvedAttendanceLevel: null,
        resolvedEarnedPoints: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
      };
      setAppeals((prev) => [created, ...prev.filter((a) => a.id !== appealId)]);
      return created;
    }

    // Tải ảnh minh chứng phúc khảo vào đúng thư mục con `actvn_events/${targetEvent.id}`
    if (params.evidenceFiles.length > 0) {
      for (let i = 0; i < params.evidenceFiles.length; i++) {
        const { file } = params.evidenceFiles[i];
        const randomPart = Math.random().toString(36).slice(2, 10);
        const fileNameBase = `appeal_${studentCode}_${params.attemptNumber}_${Date.now()}_${randomPart}`;
        const { secureUrl, publicId } = await uploadImageToCloudinary({
          blobOrFile: file,
          fileNameBase,
          eventId: targetEvent.id,
          missingConfigMessage:
            'Chưa cấu hình dịch vụ lưu trữ ảnh trên môi trường hiện tại. Bạn có thể gửi đơn không kèm ảnh.',
        });

        evidencePhotoUrls.push(secureUrl.slice(0, 2000));
        evidencePhotoPublicIds.push(publicId.slice(0, 500));
        evidencePhotoPaths.push(publicId.slice(0, 500));
      }
    }

    const payload = {
      eventId: targetEvent.id,
      semesterId: targetEvent.semesterId,
      eventTitle: targetEvent.title.slice(0, 200),
      studentCode,
      fullName: currentUser.fullName.slice(0, 120),
      className: currentUser.className.slice(0, 50),
      attemptNumber: params.attemptNumber,
      category: params.category,
      reason: cleanReason,
      evidencePhotoUrls,
      evidencePhotoPublicIds,
      evidencePhotoPaths,
      status: 'pending' as const,
      adminResponse: null,
      resolvedAttendanceLevel: null,
      resolvedEarnedPoints: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'appeals', appealId), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `appeals/${appealId}`);
    }

    return {
      id: appealId,
      ...payload,
      createdAt: now,
    };
  };

  /**
   * Admin Chấp nhận đơn Phúc khảo: đồng bộ atomic writeBatch sang cả appeals và participations
   */
  const approveAppeal = async (params: {
    appealId: string;
    attendanceLevel: 'full' | 'half';
    missingMilestone?: HalfMissingMilestone;
    earnedPoints: number;
    adminResponse?: string;
  }): Promise<void> => {
    if (!currentUser || currentUser.role !== 'admin') {
      throw new Error('Không có quyền thực hiện.');
    }

    const targetAppeal = appeals.find((a) => a.id === params.appealId);
    if (!targetAppeal) {
      throw new Error('Không tìm thấy đơn phúc khảo.');
    }

    const partId = `${targetAppeal.eventId}_${targetAppeal.studentCode}`;
    const adminCode = normalizeStudentCode(currentUser.studentCode);
    const cleanResponse = (params.adminResponse || '').trim().slice(0, MAX_APPEAL_REASON_LENGTH);
    const partPatch = buildApproveAppealParticipationPatch({
      attendanceLevel: params.attendanceLevel,
      missingMilestone: params.missingMilestone,
      earnedPoints: params.earnedPoints,
      adminStudentCode: adminCode,
    });

    if (isDemoMode) {
      const now = getServerNow();
      setAppeals((prev) =>
        prev.map((a) =>
          a.id === targetAppeal.id
            ? {
                ...a,
                status: 'approved',
                adminResponse: cleanResponse || null,
                resolvedAttendanceLevel: partPatch.attendanceLevel,
                resolvedEarnedPoints: partPatch.earnedPoints,
                reviewedBy: adminCode,
                reviewedAt: now,
              }
            : a
        )
      );
      setParticipations((prev) =>
        prev.map((p) =>
          p.id === partId
            ? {
                ...p,
                status: partPatch.status,
                attendanceLevel: partPatch.attendanceLevel,
                earnedPoints: partPatch.earnedPoints,
                checkInStatus: partPatch.checkInStatus,
                checkOutStatus: partPatch.checkOutStatus,
                note: partPatch.note,
                reviewedBy: partPatch.reviewedBy,
                reviewedAt: now,
              }
            : p
        )
      );
      return;
    }

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'appeals', targetAppeal.id), {
        status: 'approved',
        adminResponse: cleanResponse || null,
        resolvedAttendanceLevel: partPatch.attendanceLevel,
        resolvedEarnedPoints: partPatch.earnedPoints,
        reviewedBy: adminCode,
        reviewedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'participations', partId), {
        status: partPatch.status,
        attendanceLevel: partPatch.attendanceLevel,
        earnedPoints: partPatch.earnedPoints,
        checkInStatus: partPatch.checkInStatus,
        checkOutStatus: partPatch.checkOutStatus,
        note: partPatch.note,
        reviewedBy: partPatch.reviewedBy,
        reviewedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `appeals/${targetAppeal.id}`);
    }
  };

  /**
   * Admin Từ chối đơn Phúc khảo (Cơ chế Xóa trước - Cập nhật sau / Delete-First):
   * - Gọi 1 request duy nhất tới /api/delete-photo để xóa toàn bộ ảnh minh chứng trên Cloudinary trước.
   * - Nếu Cloudinary báo lỗi -> hủy bỏ hoàn toàn (không sửa Firestore) để Admin có thể bấm thử lại.
   * - Chỉ sau khi xóa Cloudinary thành công -> cập nhật status='rejected' và dọn trắng 3 mảng ảnh về [].
   */
  const rejectAppeal = async (params: {
    appealId: string;
    adminResponse: string;
  }): Promise<void> => {
    if (!currentUser || currentUser.role !== 'admin') {
      throw new Error('Không có quyền thực hiện.');
    }

    const targetAppeal = appeals.find((a) => a.id === params.appealId);
    if (!targetAppeal) {
      throw new Error('Không tìm thấy đơn phúc khảo.');
    }

    const cleanResponse = params.adminResponse.trim().slice(0, MAX_APPEAL_REASON_LENGTH);
    if (!cleanResponse) {
      throw new Error('Vui lòng nhập lý do từ chối.');
    }

    const adminCode = normalizeStudentCode(currentUser.studentCode);

    if (isDemoMode) {
      const now = getServerNow();
      setAppeals((prev) =>
        prev.map((a) =>
          a.id === targetAppeal.id
            ? {
                ...a,
                status: 'rejected',
                adminResponse: cleanResponse,
                resolvedAttendanceLevel: null,
                resolvedEarnedPoints: null,
                evidencePhotoUrls: [],
                evidencePhotoPublicIds: [],
                evidencePhotoPaths: [],
                reviewedBy: adminCode,
                reviewedAt: now,
              }
            : a
        )
      );
      return;
    }

    // Delete-First: gom toàn bộ public_id (kể cả tách dự phòng từ URL) và xóa gộp trong 1 request duy nhất
    const publicIdsToDelete = collectAppealEvidencePublicIds(targetAppeal);
    if (publicIdsToDelete.length > 0) {
      await deleteCloudinaryPhotosStrict(publicIdsToDelete);
    }

    try {
      await updateDoc(doc(db, 'appeals', targetAppeal.id), {
        status: 'rejected',
        adminResponse: cleanResponse,
        resolvedAttendanceLevel: null,
        resolvedEarnedPoints: null,
        evidencePhotoUrls: [],
        evidencePhotoPublicIds: [],
        evidencePhotoPaths: [],
        reviewedBy: adminCode,
        reviewedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `appeals/${targetAppeal.id}`);
    }
  };

  return (
    <AppContext.Provider
      value={{
        authReady,
        isDemoMode,
        currentUser,
        unverifiedGateUser,
        onboardingPending,
        authError,
        clearAuthError: () => setAuthError(null),
        viewMode,
        setViewMode,
        semesters,
        selectedSemesterId,
        setSelectedSemesterId,
        events,
        users,
        usersLoading,
        refreshUsers: fetchAllUsersForAdmin,
        participations,
        appeals,
        loginWithEmailPassword,
        registerWithEmailPassword,
        checkEmailVerificationNow,
        resendVerificationEmail,
        sendPasswordResetLink,
        changePasswordOnWeb,
        logout,
        completeFirstTimeProfile,
        createSemester,
        setCurrentSemester,
        createEvent,
        createMultiSessionEvent,
        updateEvent,
        updateEventGroupShared,
        updateEventSessionDetails,
        updateEventAttendanceSettings,
        updateEventRegistrationSettings,
        updateEventMilestoneSettings,
        deleteEvent,
        deleteEventGroup,
        finalizeEvent,
        fetchGroupParticipations,
        importExcelParticipations,
        importStudentAccountsFromExcel,
        upsertManualParticipation,
        removeParticipation,
        registerForEvent,
        registerForEvents,
        submitStudentMilestonePhoto,
        reviewStudentMilestonePhoto,
        batchApproveEventPendingPhotos,
        performStudentCheckIn,
        performStudentCheckOut,
        toggleUserAdminRole,
        submitStudentAppeal,
        approveAppeal,
        rejectAppeal,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return ctx;
}

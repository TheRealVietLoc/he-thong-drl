import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAndExtractActvnEmail,
  translateFirebaseAuthError,
  getPendingRegistrationKey,
  normalizeStudentCode,
  computeImagesExpireAt,
  canAdminToggleRole,
  calculateApprovedPointsForSemester,
  computeAttendanceAndPoints,
  cleanDecimalPoints,
  buildWatermarkText,
  buildExportParticipationExcelRows,
  evaluateFlexibleWindow,
  evaluateCheckInWindow,
  evaluateCheckOutWindow,
  getEffectiveEventPointsForParticipation,
  getEffectiveEventStatus,
  getParticipationResultSummary,
  resolveManualGateCloseUpdate,
  computeDefaultRegistrationEndAt,
  classifyExcelAttendanceCell,
  resolveExcelImportParticipationFields,
  parseAttendanceSheetRows,
  parseStudentAccountsSheetRows,
  chunkList,
  isUsingDefaultPassword,
  DEFAULT_PASSWORD_REMINDER_KEY,
  getOptimizedCloudinaryThumbnailUrl,
  collectBrowserNotificationCandidates,
  syncStudentWebNotifications,
  markAllStudentWebNotificationsRead,
  markStudentWebNotificationRead,
  formatUserFacingErrorMessage,
} from './logic';
import {
  extractValidBearerToken,
  generateCloudinaryDestroySignature,
  isStudentOwnedPublicId,
  isValidActvnCloudinaryPublicId,
} from '../../api/delete-photo';
import crypto from 'node:crypto';
import {
  FIRESTORE_DATABASE_ID,
  buildStudentFirestoreCommitBody,
  createServiceAccountJwt,
  extractBearerToken,
  normalizeAndValidateImportStudent,
  parseServiceAccountJson,
} from '../../api/admin/import-accounts';
import { EventDoc, ParticipationDoc } from '../types/models';

test('validateAndExtractActvnEmail enforces @actvn.edu.vn with exact Vietnamese message and uppercases studentCode', () => {
  const valid = validateAndExtractActvnEmail('ct110159@actvn.edu.vn');
  assert.equal(valid.isValid, true);
  assert.equal(valid.studentCode, 'CT110159');
  assert.equal(valid.normalizedEmail, 'ct110159@actvn.edu.vn');

  const invalidDomain = validateAndExtractActvnEmail('ct110159@gmail.com');
  assert.equal(invalidDomain.isValid, false);
  assert.equal(invalidDomain.studentCode, null);
  assert.equal(
    invalidDomain.errorMessage,
    'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)'
  );
});

test('translateFirebaseAuthError translates common Firebase Auth error codes to Vietnamese', () => {
  assert.ok(
    translateFirebaseAuthError({ code: 'auth/wrong-password' }).includes('mật khẩu không chính xác')
  );
  assert.ok(
    translateFirebaseAuthError({ code: 'auth/email-already-in-use' }).includes('Quên mật khẩu')
  );
  assert.ok(
    translateFirebaseAuthError({ code: 'auth/weak-password' }).includes('ít nhất 6 ký tự')
  );
  assert.ok(
    translateFirebaseAuthError({ code: 'auth/too-many-requests' }).includes('quá nhiều yêu cầu')
  );
  assert.equal(
    getPendingRegistrationKey('CT110159@actvn.edu.vn'),
    'actvn_pending_reg_ct110159@actvn.edu.vn'
  );
});

test('normalizeStudentCode trims whitespace and converts to UPPERCASE', () => {
  assert.equal(normalizeStudentCode('  ct 110 159 '), 'CT110159');
  assert.equal(normalizeStudentCode('at190201'), 'AT190201');
});

test('computeImagesExpireAt adds exactly 7 days to finalizedAt', () => {
  const finalized = new Date('2026-11-01T10:00:00.000Z');
  const expireAt = computeImagesExpireAt(finalized);
  assert.equal(expireAt.toISOString(), '2026-11-08T10:00:00.000Z');
});

test('canAdminToggleRole blocks self-demotion and allows promoting other accounts', () => {
  const selfCheck = canAdminToggleRole('CT110001', 'ct110001');
  assert.equal(selfCheck.allowed, false);
  assert.ok(selfCheck.reason?.includes('chính mình'));

  const otherCheck = canAdminToggleRole('CT110001', 'CT110159');
  assert.equal(otherCheck.allowed, true);
  assert.equal(otherCheck.reason, null);
});

test('computeAttendanceAndPoints preserves decimal points (0.5, 1.5, 2.5) for full and half participation', () => {
  // Sự kiện 3 điểm: Tham gia đủ -> 3 điểm, Tham gia một nửa -> 1.5 điểm
  const full3 = computeAttendanceAndPoints('approved', 'approved', 3);
  assert.equal(full3.attendanceLevel, 'full');
  assert.equal(full3.earnedPoints, 3);
  assert.equal(full3.resultLabel, 'Tham gia đủ');

  const half3CheckInOnly = computeAttendanceAndPoints('approved', 'none', 3);
  assert.equal(half3CheckInOnly.attendanceLevel, 'half');
  assert.equal(half3CheckInOnly.earnedPoints, 1.5);
  assert.equal(half3CheckInOnly.resultLabel, 'Tham gia một nửa');

  const half3CheckOutOnly = computeAttendanceAndPoints('rejected', 'approved', 3);
  assert.equal(half3CheckOutOnly.attendanceLevel, 'half');
  assert.equal(half3CheckOutOnly.earnedPoints, 1.5);
  assert.equal(half3CheckOutOnly.resultLabel, 'Tham gia một nửa');

  // Sự kiện 1 điểm: Tham gia một nửa -> 0.5 điểm
  const half1 = computeAttendanceAndPoints('approved', 'none', 1);
  assert.equal(half1.earnedPoints, 0.5);

  // Sự kiện 5 điểm: Tham gia một nửa -> 2.5 điểm
  const half5 = computeAttendanceAndPoints('none', 'approved', 5);
  assert.equal(half5.earnedPoints, 2.5);

  // Không được duyệt mốc nào -> 0 điểm
  const none = computeAttendanceAndPoints('pending_review', 'none', 5);
  assert.equal(none.attendanceLevel, 'none');
  assert.equal(none.earnedPoints, 0);
  assert.equal(none.overallStatus, 'pending_review');
});

test('calculateApprovedPointsForSemester sums decimal points accurately without rounding to integer', () => {
  const eventsById: Record<string, EventDoc> = {
    evt1: {
      id: 'evt1',
      title: 'Sự kiện 3 điểm',
      semesterId: 'sem1',
      eventDate: new Date(),
      points: 3,
      description: '',
      status: 'finalized',
      isCheckInOpen: false,
      isCheckOutOpen: false,
      finalizedAt: null,
      imagesExpireAt: null,
      imagesPurgedAt: null,
      createdAt: null,
    },
    evt2: {
      id: 'evt2',
      title: 'Sự kiện 1 điểm',
      semesterId: 'sem1',
      eventDate: new Date(),
      points: 1,
      description: '',
      status: 'finalized',
      isCheckInOpen: false,
      isCheckOutOpen: false,
      finalizedAt: null,
      imagesExpireAt: null,
      imagesPurgedAt: null,
      createdAt: null,
    },
  };

  const participations: ParticipationDoc[] = [
    {
      id: 'evt1_CT110159',
      eventId: 'evt1',
      semesterId: 'sem1',
      studentCode: 'CT110159',
      fullName: 'Trần Hoàng Bảo',
      className: 'CT7A',
      note: 'Tham gia một nửa',
      source: 'web_checkin',
      status: 'approved',
      attendanceLevel: 'half',
      earnedPoints: 1.5,
      checkInPhotoPath: null,
      checkInAt: null,
      checkOutPhotoPath: null,
      checkOutAt: null,
      reviewedBy: 'CT110001',
      reviewedAt: null,
    },
    {
      id: 'evt2_CT110159',
      eventId: 'evt2',
      semesterId: 'sem1',
      studentCode: 'CT110159',
      fullName: 'Trần Hoàng Bảo',
      className: 'CT7A',
      note: 'Tham gia đủ',
      source: 'manual',
      status: 'approved',
      attendanceLevel: 'full',
      earnedPoints: 1,
      checkInPhotoPath: null,
      checkInAt: null,
      checkOutPhotoPath: null,
      checkOutAt: null,
      reviewedBy: 'CT110001',
      reviewedAt: null,
    },
  ];

  assert.equal(cleanDecimalPoints(1.5 + 1), 2.5);
  assert.equal(calculateApprovedPointsForSemester(participations, eventsById, 'sem1'), 2.5);
});

test('buildWatermarkText and buildExportParticipationExcelRows format required fields accurately', () => {
  const d = new Date(2026, 11, 6, 8, 15, 30); // 06/12/2026 08:15:30
  const wm = buildWatermarkText('Trần Hoàng Bảo', 'ct110159', 'CHECK-IN', d);
  assert.equal(wm, 'Trần Hoàng Bảo | CT110159 | 06/12/2026 08:15:30 | CHECK-IN');

  const evt: EventDoc = {
    id: 'evt_test',
    title: 'Hội thảo KMA',
    semesterId: 'sem1',
    eventDate: d,
    points: 5,
    description: '',
    status: 'ongoing',
    isCheckInOpen: true,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: d,
  };

  const rows = buildExportParticipationExcelRows(evt, [
    {
      id: 'evt_test_CT110159',
      eventId: 'evt_test',
      semesterId: 'sem1',
      studentCode: 'CT110159',
      fullName: 'Trần Hoàng Bảo',
      className: 'CT7A',
      note: '',
      source: 'manual',
      status: 'approved',
      attendanceLevel: 'half',
      earnedPoints: 2.5,
      registeredAt: d,
      checkInPhotoPath: null,
      checkInAt: d,
      checkOutPhotoPath: null,
      checkOutAt: null,
      reviewedBy: 'CT110001',
      reviewedAt: d,
    },
  ]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0]['Mã sinh viên'], 'CT110159');
  assert.equal(rows[0]['Kết quả tham gia'], 'Tham gia một nửa');
  assert.equal(rows[0]['Điểm rèn luyện'], 2.5);
});

test('evaluateFlexibleWindow and computeDefaultRegistrationEndAt evaluate open/upcoming/closed states', () => {
  const evtDate = new Date(2026, 11, 20, 8, 0, 0);
  const defaultClose = computeDefaultRegistrationEndAt(evtDate);
  assert.equal(defaultClose.getDate(), 19);
  assert.equal(defaultClose.getHours(), 22);
  assert.equal(defaultClose.getMinutes(), 0);

  const openWindow = evaluateFlexibleWindow({
    isToggleOpen: true,
    startAt: new Date(Date.now() - 60000),
    endAt: new Date(Date.now() + 600000),
  });
  assert.equal(openWindow.isOpen, true);
  assert.equal(openWindow.badge, 'Đang mở');

  const closedToggle = evaluateFlexibleWindow({
    isToggleOpen: false,
    startAt: new Date(Date.now() - 60000),
    endAt: new Date(Date.now() + 600000),
  });
  assert.equal(closedToggle.isOpen, false);
  assert.equal(closedToggle.badge, 'Đã đóng');
});

test('parseAttendanceSheetRows skips top title/blank rows and parses 6 required columns accurately', () => {
  const sampleSheet: unknown[][] = [
    ['DANH SÁCH SINH VIÊN THAM GIA HỘI THẢO AN TOÀN THÔNG TIN 2026'],
    [],
    ['Ngày tổ chức: 15/10/2026'],
    [],
    ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú'],
    [1, ' ct110159 ', 'Nguyễn Văn An', 'ct7a', 'x', 'Ban tổ chức'],
    [2, 'AT190202', 'Trần Thị Bình', 'AT19B', 'X', ''],
    [3, 'DT060111', 'Lê Hoàng Nam', 'DT6A', '', 'Vắng có phép'],
    [4, '', 'Phạm Văn Lỗi', 'CT7B', 'X', 'Thiếu mã SV'],
    [5, 'CT110159', 'Nguyễn Văn An (Trùng)', 'CT7A', 'X', 'Dòng trùng'],
  ];

  const result = parseAttendanceSheetRows(sampleSheet);
  assert.equal(result.fatalError, null);
  assert.equal(result.headerRowIndex, 5);
  assert.equal(
    result.detectedEventTitle,
    'DANH SÁCH SINH VIÊN THAM GIA HỘI THẢO AN TOÀN THÔNG TIN 2026'
  );
  assert.equal(result.rows.length, 5);
  assert.equal(result.validAttendedCount, 2);
  assert.equal(result.skippedAbsentCount, 1);
  assert.equal(result.errorCount, 2);
  assert.equal(result.duplicateCount, 1);
});

test('getOptimizedCloudinaryThumbnailUrl inserts w_240,c_limit,q_auto,f_auto into Cloudinary URLs', () => {
  const rawUrl =
    'https://res.cloudinary.com/demo-cloud/image/upload/v1733456789/actvn_events/evt_1/checkin_CT110159.jpg';
  const optimized = getOptimizedCloudinaryThumbnailUrl(rawUrl);
  assert.equal(
    optimized,
    'https://res.cloudinary.com/demo-cloud/image/upload/w_240,c_limit,q_auto,f_auto/v1733456789/actvn_events/evt_1/checkin_CT110159.jpg'
  );
  // Idempotent when called twice
  assert.equal(getOptimizedCloudinaryThumbnailUrl(optimized), optimized);
  // Non-Cloudinary data URLs remain untouched
  assert.equal(
    getOptimizedCloudinaryThumbnailUrl('data:image/jpeg;base64,abc123'),
    'data:image/jpeg;base64,abc123'
  );
});

test('Cloudinary delete-photo helpers validate actvn_events/ prefix, student ownership, Bearer token, and SHA-1 signature', () => {
  assert.equal(
    isValidActvnCloudinaryPublicId('actvn_events/evt_ai_sec_2026/CT110159_checkin_1733456789_a1b2c3d4e5f6'),
    true
  );
  assert.equal(isValidActvnCloudinaryPublicId('other_folder/evt_1/photo'), false);
  assert.equal(isValidActvnCloudinaryPublicId('actvn_events/../secret'), false);
  assert.equal(isValidActvnCloudinaryPublicId('actvn_events//evt_1/photo'), false);
  assert.equal(isValidActvnCloudinaryPublicId(''), false);

  // Student ownership validation: Student A can only match their own studentCode in publicId
  assert.equal(
    isStudentOwnedPublicId(
      'actvn_events/evt_ai_sec_2026/CT100110_checkin_1733456789000_a1b2c3d4e5f6',
      'ct100110'
    ),
    true
  );
  assert.equal(
    isStudentOwnedPublicId(
      'actvn_events/evt_ai_sec_2026/CT100110_checkout_1733456789000_a1b2c3d4e5f6_xyz123',
      'CT100110'
    ),
    true
  );
  // Student CT100110 attempting to delete CT110159's photo must be rejected (false)
  assert.equal(
    isStudentOwnedPublicId(
      'actvn_events/evt_ai_sec_2026/CT110159_checkin_1733456789000_a1b2c3d4e5f6',
      'CT100110'
    ),
    false
  );
  // Legacy predictable format without student prefix must also be rejected for non-admin
  assert.equal(
    isStudentOwnedPublicId('actvn_events/evt_ai_sec_2026/checkin_CT110159', 'CT100110'),
    false
  );

  assert.equal(
    extractValidBearerToken('Bearer firebase_id_token_sample_12345'),
    'firebase_id_token_sample_12345'
  );
  assert.equal(extractValidBearerToken('Basic abc'), null);
  assert.equal(extractValidBearerToken(undefined), null);

  const sig = generateCloudinaryDestroySignature(
    'actvn_events/evt_1/CT110159_checkin_1733456789_a1b2c3',
    1733456789,
    'my_api_secret'
  );
  assert.equal(sig.length, 40);
  assert.match(sig, /^[0-9a-f]{40}$/);
});

test('collectBrowserNotificationCandidates detects open registration, open check-in/out for registered events, review results, and deduplicates', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  const events: EventDoc[] = [
    {
      id: 'evt_upcoming_open',
      title: 'Hội thảo An toàn đám mây',
      semesterId: 'sem1',
      eventDate: new Date('2026-12-10T08:00:00Z'),
      points: 3,
      description: '',
      status: 'upcoming',
      isRegistrationOpen: true,
      isCheckInOpen: false,
      isCheckOutOpen: false,
      finalizedAt: null,
      imagesExpireAt: null,
      imagesPurgedAt: null,
      createdAt: now,
    },
    {
      id: 'evt_ongoing_reg',
      title: 'Tọa đàm Mật mã học',
      semesterId: 'sem1',
      eventDate: now,
      points: 4,
      description: '',
      status: 'ongoing',
      isRegistrationOpen: true,
      isCheckInOpen: true,
      isCheckOutOpen: true,
      finalizedAt: null,
      imagesExpireAt: null,
      imagesPurgedAt: null,
      createdAt: now,
    },
  ];

  const myParticipations: ParticipationDoc[] = [
    {
      id: 'evt_ongoing_reg_CT110159',
      eventId: 'evt_ongoing_reg',
      semesterId: 'sem1',
      studentCode: 'CT110159',
      fullName: 'Nguyễn Văn An',
      className: 'CT7A',
      note: '',
      source: 'web_checkin',
      status: 'pending_review',
      checkInStatus: 'approved',
      checkInPhotoPublicId: 'actvn_events/evt_ongoing_reg/ci_1',
      checkOutStatus: 'none',
      checkInPhotoPath: null,
      checkInAt: now,
      checkOutPhotoPath: null,
      checkOutAt: null,
      reviewedBy: 'ADMIN',
      reviewedAt: now,
    },
  ];

  const notified = new Set<string>();
  const batch1 = collectBrowserNotificationCandidates({
    events,
    myParticipations,
    currentSemesterId: 'sem1',
    alreadyNotifiedKeys: notified,
    now,
  });

  // Expect:
  // 1. reg_open:evt_upcoming_open (unregistered event with open registration)
  // 2. reg_open:evt_ongoing_reg (registered event with open registration)
  // 3. checkout_open:evt_ongoing_reg (registered ongoing event with open check-out and checkOutStatus == 'none'; check-in is already 'approved' so no checkin_open)
  // 4. checkin_review:evt_ongoing_reg:approved:actvn_events/evt_ongoing_reg/ci_1
  const keys = batch1.map((c) => c.key);
  assert.ok(keys.includes('reg_open:evt_upcoming_open'));
  assert.ok(keys.includes('reg_open:evt_ongoing_reg'));
  assert.ok(keys.includes('checkout_open:evt_ongoing_reg:manual'));
  assert.ok(!keys.some((k) => k.startsWith('checkin_open:evt_ongoing_reg')));
  assert.ok(
    keys.includes(
      'checkin_review:evt_ongoing_reg:approved:actvn_events/evt_ongoing_reg/ci_1'
    )
  );

  // Add all keys to notified set and verify zero duplicates on next poll
  keys.forEach((k) => notified.add(k));
  const batch2 = collectBrowserNotificationCandidates({
    events,
    myParticipations,
    currentSemesterId: 'sem1',
    alreadyNotifiedKeys: notified,
    now,
  });
  assert.equal(batch2.length, 0);
});

test('formatUserFacingErrorMessage converts Firestore JSON and technical system errors to LỖI ! while preserving validation prompts', () => {
  const firestoreJsonError = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: { userId: 'uid_123', email: 'ct100110@actvn.edu.vn' },
      operationType: 'create',
      path: 'participations/evt_1_CT100110',
    })
  );
  assert.equal(formatUserFacingErrorMessage(firestoreJsonError), 'LỖI !');
  assert.equal(
    formatUserFacingErrorMessage(new Error('FirebaseError: [code=permission-denied]')),
    'LỖI !'
  );
  assert.equal(
    formatUserFacingErrorMessage(
      new Error('Missing VITE_CLOUDINARY_CLOUD_NAME environment variable')
    ),
    'LỖI !'
  );
  assert.equal(formatUserFacingErrorMessage(new Error('LỖI !')), 'LỖI !');

  // Clean Vietnamese validation messages remain unchanged
  assert.equal(
    formatUserFacingErrorMessage(new Error('Vui lòng nhập mật khẩu hiện tại.')),
    'Vui lòng nhập mật khẩu hiện tại.'
  );
  assert.equal(
    formatUserFacingErrorMessage(
      new Error('Mã sinh viên không hợp lệ (ví dụ hợp lệ: CT110159).')
    ),
    'Mã sinh viên không hợp lệ (ví dụ hợp lệ: CT110159).'
  );
});

test('getEffectiveEventStatus automatically transitions upcoming to ongoing at serverNow >= eventDate without altering reviewing/finalized', () => {
  const eventDate = new Date('2026-12-10T08:00:00Z');
  const baseEvt: EventDoc = {
    id: 'evt_auto',
    title: 'Hội thảo',
    semesterId: 'sem1',
    eventDate,
    points: 3,
    description: '',
    status: 'upcoming',
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: null,
  };

  assert.equal(
    getEffectiveEventStatus(baseEvt, new Date('2026-12-10T07:59:59Z')),
    'upcoming'
  );
  assert.equal(
    getEffectiveEventStatus(baseEvt, new Date('2026-12-10T08:00:00Z')),
    'ongoing'
  );
  assert.equal(
    getEffectiveEventStatus({ ...baseEvt, status: 'reviewing' }, new Date('2026-12-10T10:00:00Z')),
    'reviewing'
  );
  assert.equal(
    getEffectiveEventStatus({ ...baseEvt, status: 'finalized' }, new Date('2026-12-10T10:00:00Z')),
    'finalized'
  );
});

test('evaluateCheckInWindow & evaluateCheckOutWindow follow Level 2 server-time rules', () => {
  const start = new Date('2026-12-10T08:00:00Z');
  const end = new Date('2026-12-10T08:30:00Z');
  const baseEvt: EventDoc = {
    id: 'evt_gate',
    title: 'Sự kiện cổng tự động',
    semesterId: 'sem1',
    eventDate: start,
    points: 5,
    description: '',
    status: 'upcoming',
    isCheckInOpen: false,
    checkInStartAt: start,
    checkInEndAt: end,
    isCheckOutOpen: false,
    checkOutStartAt: new Date('2026-12-10T10:00:00Z'),
    checkOutEndAt: null,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: null,
  };

  // Before startAt -> Sắp mở (closed)
  const ciBefore = evaluateCheckInWindow(baseEvt, new Date('2026-12-10T07:59:00Z'));
  assert.equal(ciBefore.isOpen, false);
  assert.equal(ciBefore.badge, 'Sắp mở');

  // Inside [startAt, endAt] -> Đang mở even though isCheckInOpen is false
  const ciDuring = evaluateCheckInWindow(baseEvt, new Date('2026-12-10T08:15:00Z'));
  assert.equal(ciDuring.isOpen, true);
  assert.equal(ciDuring.badge, 'Đang mở');

  // After endAt -> Đã đóng
  const ciAfter = evaluateCheckInWindow(baseEvt, new Date('2026-12-10T08:30:01Z'));
  assert.equal(ciAfter.isOpen, false);
  assert.equal(ciAfter.badge, 'Đã đóng');

  // endAt == null -> open from startAt onwards
  const coOpenIndefinite = evaluateCheckOutWindow(baseEvt, new Date('2026-12-10T12:00:00Z'));
  assert.equal(coOpenIndefinite.isOpen, true);
  assert.equal(coOpenIndefinite.badge, 'Đang mở');

  // Finalized event -> always closed even if manual toggle is true
  const finalizedEvt: EventDoc = { ...baseEvt, status: 'finalized', isCheckInOpen: true, isCheckOutOpen: true };
  assert.equal(evaluateCheckInWindow(finalizedEvt, new Date('2026-12-10T08:15:00Z')).isOpen, false);
  assert.equal(evaluateCheckOutWindow(finalizedEvt, new Date('2026-12-10T12:00:00Z')).isOpen, false);
});

test('resolveManualGateCloseUpdate ends active schedules now and clears future schedules', () => {
  const start = new Date('2026-12-10T08:00:00Z');

  const active = resolveManualGateCloseUpdate({
    startAt: start,
    serverNow: new Date('2026-12-10T08:10:00Z'),
  });
  assert.equal(active.mode, 'end_now');
  assert.equal(active.nextStartAt?.toISOString(), start.toISOString());
  assert.equal(active.nextEndAt?.toISOString(), '2026-12-10T08:10:00.000Z');

  const future = resolveManualGateCloseUpdate({
    startAt: start,
    serverNow: new Date('2026-12-10T07:50:00Z'),
  });
  assert.equal(future.mode, 'clear_schedule');
  assert.equal(future.nextStartAt, null);
  assert.equal(future.nextEndAt, null);
});

test('syncStudentWebNotifications deduplicates keys and marks unread/read states cleanly', () => {
  const now = new Date('2026-12-10T08:15:00Z');
  const events: EventDoc[] = [
    {
      id: 'evt_notif_1',
      title: 'Hội thảo AI',
      semesterId: 'sem1',
      eventDate: new Date('2026-12-12T08:00:00Z'),
      points: 3,
      description: '',
      status: 'upcoming',
      isRegistrationOpen: true,
      isCheckInOpen: false,
      isCheckOutOpen: false,
      finalizedAt: null,
      imagesExpireAt: null,
      imagesPurgedAt: null,
      createdAt: now,
    },
  ];

  const firstSync = syncStudentWebNotifications({
    studentCode: 'CT110159',
    events,
    myParticipations: [],
    currentSemesterId: 'sem1',
    existingItems: [],
    now,
  });
  assert.equal(firstSync.hasNewItems, true);
  assert.equal(firstSync.items.length, 1);
  assert.equal(firstSync.items[0].isRead, false);

  // Syncing again with existing items produces no duplicates
  const secondSync = syncStudentWebNotifications({
    studentCode: 'CT110159',
    events,
    myParticipations: [],
    currentSemesterId: 'sem1',
    existingItems: firstSync.items,
    now,
  });
  assert.equal(secondSync.hasNewItems, false);
  assert.equal(secondSync.items.length, 1);

  const markedOne = markStudentWebNotificationRead(
    'CT110159',
    secondSync.items,
    secondSync.items[0].key
  );
  assert.equal(markedOne[0].isRead, true);

  const markedAll = markAllStudentWebNotificationsRead('CT110159', firstSync.items);
  assert.equal(markedAll.every((i) => i.isRead), true);
});

test('api/admin/import-accounts helpers parse service account, validate database ID, and normalize student payloads', () => {
  assert.equal(
    FIRESTORE_DATABASE_ID,
    'ai-studio-actvnqunlskinimr-4a0743d9-29fa-4f1f-a015-7b79c3c85831'
  );

  const sa = parseServiceAccountJson(
    JSON.stringify({
      project_id: 'demo-proj',
      client_email: 'admin@demo-proj.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n',
    })
  );
  assert.equal(sa.projectId, 'demo-proj');
  assert.equal(sa.clientEmail, 'admin@demo-proj.iam.gserviceaccount.com');
  assert.ok(sa.privateKey?.includes('\nABC\n'));

  assert.throws(() => parseServiceAccountJson(''));
  assert.throws(() => parseServiceAccountJson('{invalid-json'));

  assert.equal(extractBearerToken('Bearer abcdef123456'), 'abcdef123456');
  assert.equal(extractBearerToken('Basic xyz'), null);

  const okStu = normalizeAndValidateImportStudent({
    studentCode: ' ct100110 ',
    fullName: '  Nguyễn   Văn A ',
    className: ' ct0a ',
  });
  assert.equal(okStu.ok, true);
  if (okStu.ok) {
    assert.equal(okStu.data.studentCodeUpper, 'CT100110');
    assert.equal(okStu.data.email, 'ct100110@actvn.edu.vn');
    assert.equal(okStu.data.defaultPassword, 'ct100110');
    assert.equal(okStu.data.fullName, 'Nguyễn Văn A');
    assert.equal(okStu.data.className, 'CT0A');
  }

  const shortStu = normalizeAndValidateImportStudent({
    studentCode: 'CT01',
    fullName: 'Nguyễn Văn A',
    className: 'CT0A',
  });
  assert.equal(shortStu.ok, false);

  const missingName = normalizeAndValidateImportStudent({
    studentCode: 'CT100110',
    fullName: '   ',
    className: 'CT0A',
  });
  assert.equal(missingName.ok, false);

  // Verify outer-quoted service account JSON parsing (common Vercel env paste pattern)
  const quotedRaw = `'${JSON.stringify({
    project_id: 'quoted-proj',
    client_email: 'svc@quoted-proj.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\r\\nXYZ\\r\\n-----END PRIVATE KEY-----',
  })}'`;
  const quotedSa = parseServiceAccountJson(quotedRaw);
  assert.equal(quotedSa.projectId, 'quoted-proj');
  assert.ok(quotedSa.privateKey.includes('\nXYZ\n'));

  // Verify RS256 JWT generation & cryptographic signature verification
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const fixedNowMs = 1_760_000_000_000;
  const jwt = createServiceAccountJwt(
    {
      projectId: 'demo-proj',
      clientEmail: 'admin@demo-proj.iam.gserviceaccount.com',
      privateKey,
    },
    fixedNowMs
  );
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
    alg: string;
    typ: string;
  };
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
    iss: string;
    aud: string;
    scope: string;
    iat: number;
    exp: number;
  };
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(claims.iss, 'admin@demo-proj.iam.gserviceaccount.com');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.ok(claims.scope.includes('identitytoolkit'));
  assert.equal(claims.iat, Math.floor(fixedNowMs / 1000));
  assert.equal(claims.exp, claims.iat + 3600);

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  assert.equal(verifier.verify(publicKey, Buffer.from(parts[2], 'base64url')), true);

  // Verify Firestore REST documents:commit payload matches exact 7-field user schema
  const commitBody = buildStudentFirestoreCommitBody({
    projectId: 'demo-proj',
    databaseId: FIRESTORE_DATABASE_ID,
    studentCodeUpper: 'CT100110',
    uid: 'uid_abc123',
    email: 'ct100110@actvn.edu.vn',
    fullName: 'Nguyễn Văn A',
    className: 'CT0A',
  }) as {
    writes: Array<{
      update: { name: string; fields: Record<string, unknown> };
      updateTransforms: Array<{ fieldPath: string; setToServerValue: string }>;
    }>;
  };
  assert.equal(commitBody.writes.length, 1);
  assert.equal(
    commitBody.writes[0].update.name,
    `projects/demo-proj/databases/${FIRESTORE_DATABASE_ID}/documents/users/CT100110`
  );
  assert.deepEqual(Object.keys(commitBody.writes[0].update.fields).sort(), [
    'className',
    'email',
    'fullName',
    'promotedBy',
    'role',
    'uid',
  ]);
  assert.deepEqual(commitBody.writes[0].update.fields.role, { stringValue: 'student' });
  assert.deepEqual(commitBody.writes[0].update.fields.promotedBy, { nullValue: null });
  assert.deepEqual(commitBody.writes[0].updateTransforms, [
    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
  ]);
});

test('parseStudentAccountsSheetRows reads only studentCode, fullName, className and chunkList splits batches cleanly', () => {
  const sheet: unknown[][] = [
    ['DANH SÁCH SINH VIÊN KMA'],
    [],
    ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú'],
    [1, 'ct110159', 'Nguyễn Văn A', 'ct0a', '', 'Không cần cột có mặt'],
    [2, 'AT190204', 'Lê Thu Hà', 'AT19B', 'X', ''],
    [3, 'CT110159', 'Trùng mã', 'CT0A', 'X', ''],
    [4, 'CT01', 'Mã quá ngắn', 'CT0A', 'X', ''],
  ];

  const parsed = parseStudentAccountsSheetRows(sheet);
  assert.equal(parsed.fatalError, null);
  assert.equal(parsed.students.length, 2);
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.invalidCount, 1);
  assert.deepEqual(parsed.students[0], {
    studentCode: 'CT110159',
    fullName: 'Nguyễn Văn A',
    className: 'CT0A',
  });

  const chunks = chunkList(Array.from({ length: 62 }, (_, i) => i), 25);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 25);
  assert.equal(chunks[1].length, 25);
  assert.equal(chunks[2].length, 12);
});

test('default password detection and in-web reminder notification add/deduplicate/remove cleanly', () => {
  assert.equal(isUsingDefaultPassword('CT100110@actvn.edu.vn', 'ct100110'), true);
  assert.equal(isUsingDefaultPassword('ct100110@actvn.edu.vn', 'CT100110'), false);
  assert.equal(isUsingDefaultPassword('ct100110@actvn.edu.vn', 'NewPass123!'), false);

  const now = new Date('2026-12-10T08:00:00Z');
  const withReminder = syncStudentWebNotifications({
    studentCode: 'CT100110',
    events: [],
    myParticipations: [],
    currentSemesterId: 'sem1',
    existingItems: [],
    isDefaultPassword: true,
    now,
  });
  assert.equal(withReminder.hasNewItems, true);
  assert.equal(withReminder.items.length, 1);
  assert.equal(withReminder.items[0].key, DEFAULT_PASSWORD_REMINDER_KEY);
  assert.ok(withReminder.items[0].body.includes('mật khẩu mặc định'));

  // Deduplicated on next sync
  const deduped = syncStudentWebNotifications({
    studentCode: 'CT100110',
    events: [],
    myParticipations: [],
    currentSemesterId: 'sem1',
    existingItems: withReminder.items,
    isDefaultPassword: true,
    now,
  });
  assert.equal(deduped.hasNewItems, false);
  assert.equal(deduped.items.length, 1);

  // Removed immediately when flag turns false (after password change)
  const cleared = syncStudentWebNotifications({
    studentCode: 'CT100110',
    events: [],
    myParticipations: [],
    currentSemesterId: 'sem1',
    existingItems: deduped.items,
    isDefaultPassword: false,
    now,
  });
  assert.equal(cleared.items.length, 0);
});

test('per-student customMaxPoints overrides default event points across summary, totals, export, and notifications', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  const evt: EventDoc = {
    id: 'evt_custom',
    title: 'Hội thảo An toàn thông tin',
    semesterId: 'sem1',
    eventDate: new Date('2026-12-12T08:00:00Z'),
    points: 1,
    description: '',
    status: 'upcoming',
    isRegistrationOpen: true,
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: now,
  };

  const fullCustomPart: ParticipationDoc = {
    id: 'evt_custom_CT100110',
    eventId: 'evt_custom',
    semesterId: 'sem1',
    studentCode: 'CT100110',
    fullName: 'Nguyễn Thành Chiến',
    className: 'CT10A',
    note: 'Giám sát',
    source: 'manual',
    status: 'approved',
    checkInPhotoPath: null,
    checkInAt: now,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: now,
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
    customMaxPoints: 3.5,
    earnedPoints: 3.5,
    reviewedBy: 'CT110001',
    reviewedAt: now,
  };

  const halfCustomPart: ParticipationDoc = {
    ...fullCustomPart,
    id: 'evt_custom_CT100111',
    studentCode: 'CT100111',
    attendanceLevel: 'half',
    checkOutStatus: 'none',
    customMaxPoints: 3,
    earnedPoints: 1.5,
  };

  const unapprovedCustomPart: ParticipationDoc = {
    ...fullCustomPart,
    id: 'evt_custom_CT100112',
    studentCode: 'CT100112',
    status: 'registered',
    checkInStatus: 'none',
    checkOutStatus: 'none',
    attendanceLevel: 'none',
    customMaxPoints: 4,
    earnedPoints: 0,
  };

  assert.equal(getEffectiveEventPointsForParticipation(fullCustomPart, evt.points), 3.5);
  assert.equal(getEffectiveEventPointsForParticipation(null, evt.points), 1);

  const fullSummary = getParticipationResultSummary(fullCustomPart, evt.points);
  assert.equal(fullSummary.maxPoints, 3.5);
  assert.equal(fullSummary.earnedPoints, 3.5);
  assert.equal(fullSummary.hasCustomMaxPoints, true);

  const halfSummary = getParticipationResultSummary(halfCustomPart, evt.points);
  assert.equal(halfSummary.maxPoints, 3);
  assert.equal(halfSummary.earnedPoints, 1.5);
  assert.equal(halfSummary.hasCustomMaxPoints, true);

  const unapprovedSummary = getParticipationResultSummary(unapprovedCustomPart, evt.points);
  assert.equal(unapprovedSummary.maxPoints, 4);
  assert.equal(unapprovedSummary.earnedPoints, 0);
  assert.equal(unapprovedSummary.hasCustomMaxPoints, true);

  assert.equal(
    calculateApprovedPointsForSemester([fullCustomPart], { evt_custom: evt }, 'sem1'),
    3.5
  );

  const exportRows = buildExportParticipationExcelRows(evt, [fullCustomPart, halfCustomPart]);
  assert.equal(exportRows[0]['Điểm rèn luyện'], 3.5);
  assert.equal(exportRows[1]['Điểm rèn luyện'], 1.5);

  const notifs = collectBrowserNotificationCandidates({
    events: [evt],
    myParticipations: [unapprovedCustomPart],
    currentSemesterId: 'sem1',
    alreadyNotifiedKeys: new Set(),
    now,
  });
  assert.ok(notifs.some((n) => n.body.includes('+4 điểm')));
});

test('Excel import recognizes "-" / "–" / "—" as half attendance with exact unrounded half points and preserves full / empty / invalid semantics', () => {
  // Cell classifier checks
  assert.deepEqual(classifyExcelAttendanceCell(' X '), {
    rawNormalized: 'X',
    attendanceLevel: 'full',
    isAttended: true,
    isRecognized: true,
  });
  assert.deepEqual(classifyExcelAttendanceCell('x'), {
    rawNormalized: 'x',
    attendanceLevel: 'full',
    isAttended: true,
    isRecognized: true,
  });
  for (const dash of ['-', ' - ', '–', '—']) {
    const res = classifyExcelAttendanceCell(dash);
    assert.equal(res.attendanceLevel, 'half');
    assert.equal(res.isAttended, true);
    assert.equal(res.isRecognized, true);
  }
  assert.deepEqual(classifyExcelAttendanceCell('   '), {
    rawNormalized: '',
    attendanceLevel: 'none',
    isAttended: false,
    isRecognized: true,
  });
  assert.equal(classifyExcelAttendanceCell('0.5').isRecognized, false);
  assert.equal(classifyExcelAttendanceCell('--').isRecognized, false);

  // Sheet parser checks
  const sheet: unknown[][] = [
    ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú'],
    [1, 'CT110159', 'Trần Hoàng Bảo', 'CT7A', 'X', 'Đủ buổi'],
    [2, 'AT190204', 'Lê Thu Hà', 'AT19B', '-', 'Tham gia một nửa (thiếu check-out)'],
    [3, 'AT190315', 'Phạm Quốc Khánh', 'AT19B', '–', 'Thiếu check-in'],
    [4, 'DT060118', 'Vũ Ngọc Ánh', 'DT6A', '—', 'Về sớm'],
    [5, 'CT110501', 'Hoàng Đức Minh', 'CT7B', '', 'Vắng'],
    [6, 'CT110502', 'Nguyễn Văn Lỗi', 'CT7B', 'O', 'Ký hiệu lạ'],
  ];

  const parsed = parseAttendanceSheetRows(sheet);
  assert.equal(parsed.fatalError, null);
  assert.equal(parsed.validAttendedCount, 4);
  assert.equal(parsed.skippedAbsentCount, 1);
  assert.equal(parsed.errorCount, 1);

  assert.equal(parsed.rows[0].attendanceLevel, 'full');
  assert.equal(parsed.rows[0].isAttended, true);
  assert.equal(parsed.rows[1].attendanceLevel, 'half');
  assert.equal(parsed.rows[1].isAttended, true);
  assert.equal(parsed.rows[1].isValid, true);
  assert.equal(parsed.rows[2].attendanceLevel, 'half');
  assert.equal(parsed.rows[2].isValid, true);
  assert.equal(parsed.rows[3].attendanceLevel, 'half');
  assert.equal(parsed.rows[3].isValid, true);
  assert.equal(parsed.rows[4].attendanceLevel, 'none');
  assert.equal(parsed.rows[4].isAttended, false);
  assert.equal(parsed.rows[4].isValid, true);
  assert.equal(parsed.rows[5].isValid, false);

  // Exact unrounded half points calculation (1 -> 0.5, 1.5 -> 0.75, 5 -> 2.5, 1.25 -> 0.625)
  assert.deepEqual(
    resolveExcelImportParticipationFields({ attendanceLevel: 'half', maxPoints: 1 }),
    {
      status: 'approved',
      attendanceLevel: 'half',
      earnedPoints: 0.5,
      checkInStatus: 'approved',
      checkOutStatus: 'none',
    }
  );
  assert.deepEqual(
    resolveExcelImportParticipationFields({
      attendanceLevel: 'half',
      maxPoints: 1.5,
      note: 'Tham gia một nửa (thiếu check-in)',
    }),
    {
      status: 'approved',
      attendanceLevel: 'half',
      earnedPoints: 0.75,
      checkInStatus: 'none',
      checkOutStatus: 'approved',
    }
  );
  assert.equal(
    resolveExcelImportParticipationFields({ attendanceLevel: 'half', maxPoints: 5 }).earnedPoints,
    2.5
  );
  assert.equal(
    resolveExcelImportParticipationFields({ attendanceLevel: 'half', maxPoints: 1.25 })
      .earnedPoints,
    0.625
  );
  assert.deepEqual(
    resolveExcelImportParticipationFields({ attendanceLevel: 'full', maxPoints: 1.5 }),
    {
      status: 'approved',
      attendanceLevel: 'full',
      earnedPoints: 1.5,
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
    }
  );
  assert.deepEqual(
    resolveExcelImportParticipationFields({ attendanceLevel: 'none', maxPoints: 5 }),
    {
      status: 'registered',
      attendanceLevel: 'none',
      earnedPoints: 0,
      checkInStatus: 'none',
      checkOutStatus: 'none',
    }
  );

  // Verify getParticipationResultSummary keeps exact 0.75 / 0.625 without rounding or reverting to 0/full
  const now = new Date('2026-12-10T08:00:00Z');
  const halfFromExcel: ParticipationDoc = {
    id: 'ev1_AT190204',
    eventId: 'ev1',
    semesterId: 'sem1',
    studentCode: 'AT190204',
    fullName: 'Lê Thu Hà',
    className: 'AT19B',
    note: 'Về sớm',
    source: 'excel_import',
    status: 'approved',
    checkInPhotoPath: null,
    checkInAt: now,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'half',
    earnedPoints: 0.75,
    reviewedBy: 'CT110001',
    reviewedAt: now,
  };
  const summary = getParticipationResultSummary(halfFromExcel, 1.5);
  assert.equal(summary.attendanceLevel, 'half');
  assert.equal(summary.resultLabel, 'Tham gia một nửa');
  assert.equal(summary.earnedPoints, 0.75);
});





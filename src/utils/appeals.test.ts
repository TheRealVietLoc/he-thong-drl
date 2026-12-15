import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppealDoc, EventDoc, ParticipationDoc } from '../types/models';
import {
  APPEAL_WINDOW_HOURS,
  buildAppealDocId,
  buildApproveAppealParticipationPatch,
  collectAppealNotificationCandidates,
  evaluateStudentEventAppealState,
  getAppealDeadline,
  isEventWithinAppealWindow,
} from './appeals';
import { buildAttendanceExcelData } from './exportEventExcel';

function makeFinalizedEvent(finalizedAt: Date, overrides: Partial<EventDoc> = {}): EventDoc {
  return {
    id: 'evt_appeal_test',
    semesterId: 'sem_2025_2026_2',
    title: 'Hội thảo An toàn thông tin',
    description: '',
    points: 4,
    eventDate: new Date(finalizedAt.getTime() - 4 * 60 * 60 * 1000),
    status: 'finalized',
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date(finalizedAt.getTime() - 48 * 60 * 60 * 1000),
    ...overrides,
  };
}

function makeParticipation(overrides: Partial<ParticipationDoc> = {}): ParticipationDoc {
  return {
    id: 'evt_appeal_test_CT110159',
    eventId: 'evt_appeal_test',
    semesterId: 'sem_2025_2026_2',
    studentCode: 'CT110159',
    fullName: 'Nguyễn Văn An',
    className: 'CT11B',
    status: 'approved',
    source: 'web_checkin',
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'approved',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'half',
    earnedPoints: 2,
    note: '',
    reviewedBy: null,
    reviewedAt: null,
    ...overrides,
  };
}

function makeAppeal(overrides: Partial<AppealDoc> = {}): AppealDoc {
  return {
    id: 'evt_appeal_test_CT110159_1',
    eventId: 'evt_appeal_test',
    semesterId: 'sem_2025_2026_2',
    eventTitle: 'Hội thảo An toàn thông tin',
    studentCode: 'CT110159',
    fullName: 'Nguyễn Văn An',
    className: 'CT11B',
    attemptNumber: 1,
    category: 'missing_checkin_checkout',
    reason: 'Em có mặt đầy đủ nhưng mạng bị lag lúc check-out.',
    evidencePhotoUrls: [],
    evidencePhotoPublicIds: [],
    evidencePhotoPaths: [],
    status: 'pending',
    adminResponse: null,
    resolvedAttendanceLevel: null,
    resolvedEarnedPoints: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date('2026-05-01T10:00:00.000Z'),
    ...overrides,
  };
}

describe('appeals logic', () => {
  it('builds canonical appeal document IDs', () => {
    assert.equal(buildAppealDocId('evt_1', 'ct110159', 1), 'evt_1_CT110159_1');
    assert.equal(buildAppealDocId('evt_1', ' AT190204 ', 2), 'evt_1_AT190204_2');
  });

  it('enforces exact 48-hour appeal window from finalizedAt', () => {
    const finalizedAt = new Date('2026-05-01T08:00:00.000Z');
    const evt = makeFinalizedEvent(finalizedAt);
    const deadline = getAppealDeadline(evt);

    assert.ok(deadline);
    assert.equal(
      deadline.getTime() - finalizedAt.getTime(),
      APPEAL_WINDOW_HOURS * 60 * 60 * 1000
    );

    assert.equal(
      isEventWithinAppealWindow(evt, new Date('2026-05-03T07:59:59.000Z')),
      true
    );
    assert.equal(
      isEventWithinAppealWindow(evt, new Date('2026-05-03T08:00:00.000Z')),
      true
    );
    assert.equal(
      isEventWithinAppealWindow(evt, new Date('2026-05-03T08:00:01.000Z')),
      false
    );

    // Non-finalized event is never inside appeal window
    assert.equal(
      isEventWithinAppealWindow(
        { status: 'reviewing', finalizedAt },
        new Date('2026-05-01T09:00:00.000Z')
      ),
      false
    );
  });

  it('strictly hides appeals for unregistered students (no participation doc)', () => {
    const finalizedAt = new Date('2026-05-01T08:00:00.000Z');
    const evt = makeFinalizedEvent(finalizedAt);
    const res = evaluateStudentEventAppealState({
      event: evt,
      participation: null,
      eventAppeals: [],
      now: new Date('2026-05-01T10:00:00.000Z'),
    });

    assert.equal(res.actionState, 'hidden');
    assert.equal(res.nextAttemptNumber, null);
  });

  it('transitions correctly across Attempt 1 -> Pending -> Rejected -> Attempt 2 -> Rejected Final', () => {
    const finalizedAt = new Date('2026-05-01T08:00:00.000Z');
    const evt = makeFinalizedEvent(finalizedAt);
    const part = makeParticipation();
    const withinNow = new Date('2026-05-02T08:00:00.000Z');
    const after48h = new Date('2026-05-03T09:00:00.000Z');

    // Before submitting: can_submit_1 within 48h, hidden after 48h
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [],
        now: withinNow,
      }).actionState,
      'can_submit_1'
    );
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [],
        now: after48h,
      }).actionState,
      'hidden'
    );

    // Attempt 1 pending: locked
    const pending1 = makeAppeal({ status: 'pending', attemptNumber: 1 });
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [pending1],
        now: withinNow,
      }).actionState,
      'pending'
    );

    // Attempt 1 rejected within 48h: allows Attempt 2
    const rejected1 = makeAppeal({
      status: 'rejected',
      attemptNumber: 1,
      adminResponse: 'Ảnh minh chứng bị mờ',
    });
    const evalCan2 = evaluateStudentEventAppealState({
      event: evt,
      participation: part,
      eventAppeals: [rejected1],
      now: withinNow,
    });
    assert.equal(evalCan2.actionState, 'can_submit_2');
    assert.equal(evalCan2.nextAttemptNumber, 2);

    // Attempt 1 rejected AFTER 48h: terminal rejected_final
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [rejected1],
        now: after48h,
      }).actionState,
      'rejected_final'
    );

    // Attempt 2 rejected within 48h: terminal rejected_final (max 2 attempts)
    const rejected2 = makeAppeal({
      id: 'evt_appeal_test_CT110159_2',
      status: 'rejected',
      attemptNumber: 2,
      adminResponse: 'Không có căn cứ bổ sung',
    });
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [rejected1, rejected2],
        now: withinNow,
      }).actionState,
      'rejected_final'
    );

    // Attempt 2 approved: approved
    const approved2 = makeAppeal({
      id: 'evt_appeal_test_CT110159_2',
      status: 'approved',
      attemptNumber: 2,
      resolvedAttendanceLevel: 'full',
      resolvedEarnedPoints: 4,
    });
    assert.equal(
      evaluateStudentEventAppealState({
        event: evt,
        participation: part,
        eventAppeals: [rejected1, approved2],
        now: withinNow,
      }).actionState,
      'approved'
    );
  });

  it('produces clean participation patches with empty note and zero "Phúc khảo" text in 6-column Excel export', () => {
    const evt = makeFinalizedEvent(new Date('2026-05-01T08:00:00.000Z'), { points: 4 });

    const fullPatch = buildApproveAppealParticipationPatch({
      attendanceLevel: 'full',
      earnedPoints: 4,
      adminStudentCode: 'ct110001',
    });
    assert.equal(fullPatch.status, 'approved');
    assert.equal(fullPatch.attendanceLevel, 'full');
    assert.equal(fullPatch.earnedPoints, 4);
    assert.equal(fullPatch.checkInStatus, 'approved');
    assert.equal(fullPatch.checkOutStatus, 'approved');
    assert.equal(fullPatch.note, '');
    assert.equal(fullPatch.reviewedBy, 'CT110001');

    const halfMissingCoPatch = buildApproveAppealParticipationPatch({
      attendanceLevel: 'half',
      missingMilestone: 'checkout',
      earnedPoints: 2,
      adminStudentCode: 'CT110001',
    });
    assert.equal(halfMissingCoPatch.checkInStatus, 'approved');
    assert.equal(halfMissingCoPatch.checkOutStatus, 'none');
    assert.equal(halfMissingCoPatch.note, '');

    const halfMissingCiPatch = buildApproveAppealParticipationPatch({
      attendanceLevel: 'half',
      missingMilestone: 'checkin',
      earnedPoints: 2.5,
      adminStudentCode: 'CT110001',
    });
    assert.equal(halfMissingCiPatch.checkInStatus, 'none');
    assert.equal(halfMissingCiPatch.checkOutStatus, 'approved');
    assert.equal(halfMissingCiPatch.earnedPoints, 2.5);
    assert.equal(halfMissingCiPatch.note, '');

    const pFull: ParticipationDoc = { ...makeParticipation({ studentCode: 'CT110159' }), ...fullPatch };
    const pHalfCo: ParticipationDoc = {
      ...makeParticipation({ id: 'evt_appeal_test_AT190204', studentCode: 'AT190204', fullName: 'Trần Bình' }),
      ...halfMissingCoPatch,
    };
    const pHalfCi: ParticipationDoc = {
      ...makeParticipation({ id: 'evt_appeal_test_DT190301', studentCode: 'DT190301', fullName: 'Lê Chi' }),
      ...halfMissingCiPatch,
    };

    const excelRows = buildAttendanceExcelData(evt, [pFull, pHalfCo, pHalfCi]);
    assert.equal(excelRows.length, 3);

    const rowFull = excelRows.find((r) => r.studentCode === 'CT110159')!;
    assert.equal(rowFull.coMat, 'X');
    assert.equal(rowFull.note, '');

    const rowHalfCo = excelRows.find((r) => r.studentCode === 'AT190204')!;
    assert.equal(rowHalfCo.coMat, 'X');
    assert.equal(rowHalfCo.note, 'Tham gia một nửa (thiếu check-out)');

    const rowHalfCi = excelRows.find((r) => r.studentCode === 'DT190301')!;
    assert.equal(rowHalfCi.coMat, 'X');
    assert.equal(rowHalfCi.note, 'Tham gia một nửa (thiếu check-in)');

    for (const r of excelRows) {
      assert.ok(!r.note.toLowerCase().includes('phúc khảo'));
    }
  });

  it('collects student notification candidates for approved and rejected appeals', () => {
    const finalizedAt = new Date('2026-05-01T08:00:00.000Z');
    const evt = makeFinalizedEvent(finalizedAt);
    const eventsById = { [evt.id]: evt };
    const withinNow = new Date('2026-05-02T08:00:00.000Z');

    const approvedAppeal = makeAppeal({
      id: 'evt_appeal_test_CT110159_1',
      status: 'approved',
      resolvedAttendanceLevel: 'full',
      resolvedEarnedPoints: 4,
      adminResponse: 'Đã đối chiếu danh sách ký tên.',
    });
    const rejectedAttempt1 = makeAppeal({
      id: 'evt_appeal_test_AT190204_1',
      studentCode: 'AT190204',
      status: 'rejected',
      attemptNumber: 1,
      adminResponse: 'Thiếu ảnh check-out.',
    });
    const pendingAppeal = makeAppeal({
      id: 'evt_appeal_test_DT190301_1',
      studentCode: 'DT190301',
      status: 'pending',
    });

    const candidates = collectAppealNotificationCandidates({
      appeals: [approvedAppeal, rejectedAttempt1, pendingAppeal],
      eventsById,
      alreadyNotifiedKeys: new Set<string>(),
      now: withinNow,
    });

    assert.equal(candidates.length, 2);
    assert.ok(candidates[0].title.includes('Phúc khảo được chấp nhận'));
    assert.ok(candidates[0].title.includes('+4 điểm'));
    assert.equal(candidates[0].body, 'Đã đối chiếu danh sách ký tên.');

    assert.ok(candidates[1].title.includes('Phúc khảo bị từ chối'));
    assert.ok(candidates[1].body.includes('Thiếu ảnh check-out.'));
    assert.ok(candidates[1].body.includes('Lần 2'));

    // Deduplicates already notified keys
    const deduped = collectAppealNotificationCandidates({
      appeals: [approvedAppeal],
      eventsById,
      alreadyNotifiedKeys: new Set([candidates[0].key]),
      now: withinNow,
    });
    assert.equal(deduped.length, 0);
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppealDoc, EventDoc, ParticipationDoc } from '../types/models';
import { groupEventsByGroupId } from './multiSessionEvents';
import {
  buildGroupedEventPointsSummary,
  partitionStudentEventCards,
  summarizeCardAppealBadge,
} from './studentPortalView';

function makeEvent(overrides: Partial<EventDoc>): EventDoc {
  return {
    id: 'evt_1',
    semesterId: 'sem_1',
    title: 'Sự kiện mẫu',
    description: '',
    points: 4,
    eventDate: new Date('2026-12-10T08:00:00.000Z'),
    status: 'upcoming',
    isCheckInOpen: false,
    isCheckOutOpen: false,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    createdAt: new Date('2026-12-01T08:00:00.000Z'),
    ...overrides,
  };
}

function makeParticipation(overrides: Partial<ParticipationDoc>): ParticipationDoc {
  return {
    id: 'evt_1_CT110159',
    eventId: 'evt_1',
    semesterId: 'sem_1',
    studentCode: 'CT110159',
    fullName: 'Nguyễn Văn An',
    className: 'CT11B',
    note: '',
    source: 'web_checkin',
    status: 'registered',
    checkInPhotoPath: null,
    checkInAt: null,
    checkInStatus: 'none',
    checkOutPhotoPath: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'none',
    earnedPoints: 0,
    reviewedBy: null,
    reviewedAt: null,
    ...overrides,
  };
}

function makeAppeal(overrides: Partial<AppealDoc>): AppealDoc {
  return {
    id: 'evt_1_CT110159_1',
    eventId: 'evt_1',
    semesterId: 'sem_1',
    eventTitle: 'Sự kiện mẫu',
    studentCode: 'CT110159',
    fullName: 'Nguyễn Văn An',
    className: 'CT11B',
    attemptNumber: 1,
    category: 'missing_checkin_checkout',
    reason: 'Quên check-out',
    evidencePhotoUrls: [],
    evidencePhotoPublicIds: [],
    evidencePhotoPaths: [],
    status: 'pending',
    adminResponse: null,
    resolvedAttendanceLevel: null,
    resolvedEarnedPoints: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date('2026-12-11T08:00:00.000Z'),
    ...overrides,
  };
}

describe('studentPortalView pure helpers', () => {
  it('partitions multi-session and single-session events with zero duplicates', () => {
    const now = new Date('2026-12-09T08:00:00.000Z');
    const events: EventDoc[] = [
      makeEvent({
        id: 'evt_multi_1',
        groupId: 'grp_olympic',
        groupTitle: 'Tuần lễ Olympic Tin học',
        sessionLabel: 'Sáng ngày 1',
        sessionOrder: 1,
        title: 'Tuần lễ Olympic Tin học - Sáng ngày 1',
      }),
      makeEvent({
        id: 'evt_multi_2',
        groupId: 'grp_olympic',
        groupTitle: 'Tuần lễ Olympic Tin học',
        sessionLabel: 'Chiều ngày 1',
        sessionOrder: 2,
        title: 'Tuần lễ Olympic Tin học - Chiều ngày 1',
      }),
      makeEvent({
        id: 'evt_single_reg',
        title: 'Hội thảo An toàn thông tin',
      }),
      makeEvent({
        id: 'evt_single_unreg',
        title: 'Ngày hội Việc làm',
      }),
    ];

    const grouped = groupEventsByGroupId(events, now);
    const participationByEventId: Record<string, ParticipationDoc> = {
      // Only registered for 1 of 2 sessions in the multi-session group
      evt_multi_1: makeParticipation({ id: 'evt_multi_1_CT110159', eventId: 'evt_multi_1' }),
      evt_single_reg: makeParticipation({
        id: 'evt_single_reg_CT110159',
        eventId: 'evt_single_reg',
      }),
    };

    const { registeredCards, unregisteredCards } = partitionStudentEventCards({
      groupedItems: grouped,
      participationByEventId,
    });

    assert.equal(registeredCards.length, 2);
    assert.equal(unregisteredCards.length, 1);
    assert.equal(registeredCards.length + unregisteredCards.length, grouped.length);

    // Multi-session group appears ONCE in registeredCards and NEVER in unregisteredCards
    assert.ok(registeredCards.some((c) => c.key === 'grp_olympic'));
    assert.ok(!unregisteredCards.some((c) => c.key === 'grp_olympic'));
    assert.equal(unregisteredCards[0].key, 'evt_single_unreg');
  });

  it('summarizes card appeal badges by priority and ignores unregistered sessions', () => {
    const finalizedAt = new Date('2026-12-09T00:00:00.000Z');
    const within48h = new Date('2026-12-09T12:00:00.000Z');
    const s1 = makeEvent({ id: 's1', status: 'finalized', finalizedAt });
    const s2 = makeEvent({ id: 's2', status: 'finalized', finalizedAt });

    // Unregistered => null
    assert.equal(
      summarizeCardAppealBadge({
        sessions: [s1, s2],
        participationByEventId: {},
        appealsByEventId: {},
        now: within48h,
      }),
      null
    );

    // Registered within 48h without appeal => Mở phúc khảo
    const part1 = makeParticipation({ id: 's1_CT110159', eventId: 's1' });
    const part2 = makeParticipation({ id: 's2_CT110159', eventId: 's2' });
    assert.equal(
      summarizeCardAppealBadge({
        sessions: [s1, s2],
        participationByEventId: { s1: part1, s2: part2 },
        appealsByEventId: {},
        now: within48h,
      })?.label,
      'Mở phúc khảo'
    );

    // Pending takes priority over can_submit_1 on another session
    assert.equal(
      summarizeCardAppealBadge({
        sessions: [s1, s2],
        participationByEventId: { s1: part1, s2: part2 },
        appealsByEventId: {
          s1: [makeAppeal({ id: 's1_CT110159_1', eventId: 's1', status: 'pending' })],
        },
        now: within48h,
      })?.label,
      'Đang phúc khảo'
    );
  });

  it('groups event points by groupId, shows only event title outside, and lists all registered sessions inside', () => {
    const s1 = makeEvent({
      id: 'grp_s1',
      groupId: 'grp_olympic',
      groupTitle: 'Tuần lễ Olympic Tin học',
      sessionLabel: 'Sáng ngày 1',
      sessionOrder: 1,
      title: 'Tuần lễ Olympic Tin học - Sáng ngày 1',
      points: 4,
      eventDate: new Date('2026-12-10T08:00:00.000Z'),
    });
    const s2 = makeEvent({
      id: 'grp_s2',
      groupId: 'grp_olympic',
      groupTitle: 'Tuần lễ Olympic Tin học',
      sessionLabel: 'Chiều ngày 1',
      sessionOrder: 2,
      title: 'Tuần lễ Olympic Tin học - Chiều ngày 1',
      points: 4,
      eventDate: new Date('2026-12-10T14:00:00.000Z'),
    });
    const s3 = makeEvent({
      id: 'grp_s3',
      groupId: 'grp_olympic',
      groupTitle: 'Tuần lễ Olympic Tin học',
      sessionLabel: 'Sáng ngày 2',
      sessionOrder: 3,
      title: 'Tuần lễ Olympic Tin học - Sáng ngày 2',
      points: 4,
      eventDate: new Date('2026-12-11T08:00:00.000Z'),
    });
    const singleEvt = makeEvent({
      id: 'evt_blood',
      title: 'Ngày hội Hiến máu',
      points: 20,
      eventDate: new Date('2026-11-12T07:30:00.000Z'),
    });
    const zeroEvt = makeEvent({
      id: 'evt_absent',
      title: 'Sự kiện vắng mặt',
      points: 5,
      eventDate: new Date('2026-11-10T07:30:00.000Z'),
    });

    const eventsById: Record<string, EventDoc> = {
      [s1.id]: s1,
      [s2.id]: s2,
      [s3.id]: s3,
      [singleEvt.id]: singleEvt,
      [zeroEvt.id]: zeroEvt,
    };

    const participations: ParticipationDoc[] = [
      // Multi-session: S1 full (+4), S2 half (+2), S3 absent (0)
      makeParticipation({
        id: 'grp_s1_CT110159',
        eventId: 'grp_s1',
        status: 'approved',
        attendanceLevel: 'full',
        earnedPoints: 4,
      }),
      makeParticipation({
        id: 'grp_s2_CT110159',
        eventId: 'grp_s2',
        status: 'approved',
        attendanceLevel: 'half',
        earnedPoints: 2,
      }),
      makeParticipation({
        id: 'grp_s3_CT110159',
        eventId: 'grp_s3',
        status: 'registered',
        attendanceLevel: 'none',
        earnedPoints: 0,
      }),
      // Single event: full (+20)
      makeParticipation({
        id: 'evt_blood_CT110159',
        eventId: 'evt_blood',
        status: 'approved',
        attendanceLevel: 'full',
        earnedPoints: 20,
      }),
      // Standalone zero-point event: excluded from earned list
      makeParticipation({
        id: 'evt_absent_CT110159',
        eventId: 'evt_absent',
        status: 'registered',
        attendanceLevel: 'none',
        earnedPoints: 0,
      }),
    ];

    const groupedPoints = buildGroupedEventPointsSummary({
      participations,
      eventsById,
      semesterId: 'sem_1',
    });

    assert.equal(groupedPoints.length, 2);

    const olympic = groupedPoints[0];
    assert.equal(olympic.displayTitle, 'Tuần lễ Olympic Tin học');
    assert.equal(olympic.isMultiSession, true);
    assert.equal(olympic.totalEarnedPoints, 6);
    assert.equal(olympic.sessions.length, 3);
    assert.equal(olympic.sessions[0].sessionLabel, 'Sáng ngày 1');
    assert.equal(olympic.sessions[0].attendanceShortLabel, 'Đủ buổi');
    assert.equal(olympic.sessions[0].earnedPoints, 4);
    assert.equal(olympic.sessions[1].sessionLabel, 'Chiều ngày 1');
    assert.equal(olympic.sessions[1].attendanceShortLabel, 'Nửa buổi');
    assert.equal(olympic.sessions[1].earnedPoints, 2);
    assert.equal(olympic.sessions[2].sessionLabel, 'Sáng ngày 2');
    assert.equal(olympic.sessions[2].attendanceShortLabel, 'Vắng');
    assert.equal(olympic.sessions[2].earnedPoints, 0);

    const blood = groupedPoints[1];
    assert.equal(blood.displayTitle, 'Ngày hội Hiến máu');
    assert.equal(blood.isMultiSession, false);
    assert.equal(blood.totalEarnedPoints, 20);
    assert.equal(blood.sessions.length, 1);
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventDoc, ParticipationDoc } from '../types/models';
import {
  collectParticipationsForSessions,
  composeSessionEventTitle,
  computeGroupAggregatedStatus,
  generateEventGroupId,
  getGroupDisplayTitle,
  getGroupSessions,
  getSessionDisplayLabel,
  groupEventsByGroupId,
  isGroupedEvent,
  sanitizeExcelSheetName,
} from './multiSessionEvents';

function makeEvent(overrides: Partial<EventDoc> & Pick<EventDoc, 'id' | 'title'>): EventDoc {
  return {
    semesterId: 'sem_1',
    description: '',
    eventDate: new Date(2026, 11, 20, 8, 0),
    points: 2,
    status: 'upcoming',
    isRegistrationOpen: true,
    registrationStartAt: null,
    registrationEndAt: null,
    isCheckInOpen: false,
    checkInStartAt: null,
    checkInEndAt: null,
    isCheckOutOpen: false,
    checkOutStartAt: null,
    checkOutEndAt: null,
    finalizedAt: null,
    imagesExpireAt: null,
    imagesPurgedAt: null,
    groupId: null,
    groupTitle: null,
    sessionLabel: null,
    sessionOrder: null,
    createdAt: new Date(2026, 11, 1, 8, 0),
    ...overrides,
  };
}

test('generateEventGroupId matches firestore.rules isValidId regex', () => {
  const id = generateEventGroupId(1796747154978);
  assert.match(id, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.ok(id.startsWith('grp_1796747154978_'));
});

test('composeSessionEventTitle formats "<groupTitle> - <sessionLabel>" and caps at 200 chars', () => {
  assert.equal(
    composeSessionEventTitle('  Hội thảo KMA  ', '  Sáng ngày 1  '),
    'Hội thảo KMA - Sáng ngày 1'
  );
  assert.equal(composeSessionEventTitle('Hội thảo KMA', ''), 'Hội thảo KMA');
  assert.equal(composeSessionEventTitle('', 'Sáng ngày 1'), 'Sáng ngày 1');

  const longGroup = 'A'.repeat(210);
  const combined = composeSessionEventTitle(longGroup, 'Chiều ngày 2');
  assert.equal(combined.length <= 200, true);
  assert.ok(combined.endsWith(' - Chiều ngày 2'));
});

test('isGroupedEvent, getGroupSessions, getSessionDisplayLabel, and getGroupDisplayTitle work consistently', () => {
  const s2 = makeEvent({
    id: 'e2',
    title: 'Olympic - Chiều ngày 1',
    groupId: 'grp_1',
    groupTitle: 'Olympic',
    sessionLabel: 'Chiều ngày 1',
    sessionOrder: 2,
    eventDate: new Date(2026, 11, 20, 14, 0),
  });
  const s1 = makeEvent({
    id: 'e1',
    title: 'Olympic - Sáng ngày 1',
    groupId: 'grp_1',
    groupTitle: 'Olympic',
    sessionLabel: 'Sáng ngày 1',
    sessionOrder: 1,
    eventDate: new Date(2026, 11, 20, 8, 0),
  });
  const standalone = makeEvent({
    id: 'e_single',
    title: 'Hội thảo đơn',
  });

  assert.equal(isGroupedEvent(s1), true);
  assert.equal(isGroupedEvent(standalone), false);

  const ordered = getGroupSessions([s2, standalone, s1], 'grp_1');
  assert.deepEqual(
    ordered.map((e) => e.id),
    ['e1', 'e2']
  );

  assert.deepEqual(
    getGroupSessions([s2, standalone, s1], standalone).map((e) => e.id),
    ['e_single']
  );

  assert.equal(getSessionDisplayLabel(s1), 'Sáng ngày 1');
  assert.equal(
    getSessionDisplayLabel({ sessionLabel: null, sessionOrder: 3, title: 'X' }),
    'Buổi 3'
  );
  assert.equal(getGroupDisplayTitle(s1), 'Olympic');
  assert.equal(getGroupDisplayTitle(standalone), 'Hội thảo đơn');
});

test('groupEventsByGroupId collapses same groupId into 1 item and preserves standalone events', () => {
  const now = new Date(2026, 11, 19, 10, 0);
  const s1 = makeEvent({
    id: 'e1',
    title: 'Tuần lễ - Sáng ngày 1',
    groupId: 'grp_a',
    groupTitle: 'Tuần lễ',
    sessionLabel: 'Sáng ngày 1',
    sessionOrder: 1,
    eventDate: new Date(2026, 11, 19, 8, 0), // ongoing since <= now
    status: 'upcoming',
  });
  const s2 = makeEvent({
    id: 'e2',
    title: 'Tuần lễ - Chiều ngày 1',
    groupId: 'grp_a',
    groupTitle: 'Tuần lễ',
    sessionLabel: 'Chiều ngày 1',
    sessionOrder: 2,
    eventDate: new Date(2026, 11, 21, 14, 0),
    status: 'upcoming',
  });
  const single = makeEvent({
    id: 'e_solo',
    title: 'Sự kiện 1 buổi',
    eventDate: new Date(2026, 11, 15, 8, 0),
    status: 'finalized',
  });

  const grouped = groupEventsByGroupId([s2, single, s1], now);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].isMultiSession, true);
  assert.equal(grouped[0].groupId, 'grp_a');
  assert.equal(grouped[0].displayTitle, 'Tuần lễ');
  assert.deepEqual(
    grouped[0].sessions.map((s) => s.id),
    ['e1', 'e2']
  );
  assert.equal(grouped[0].aggregatedStatus, 'ongoing');

  assert.equal(grouped[1].isMultiSession, false);
  assert.equal(grouped[1].primaryEvent.id, 'e_solo');
  assert.equal(grouped[1].aggregatedStatus, 'finalized');

  assert.equal(computeGroupAggregatedStatus([single], now), 'finalized');
});

test('sanitizeExcelSheetName strips forbidden Excel characters, enforces 31-char limit, and deduplicates', () => {
  const used = new Set<string>();

  const n1 = sanitizeExcelSheetName('Sáng: 20/12?*[2026]\\A', used, 1);
  assert.equal(/[\\/?*[\]:]/.test(n1), false);
  assert.equal(n1.length <= 31, true);

  // Duplicate case-insensitive names get (2), (3)
  const usedDup = new Set<string>();
  assert.equal(sanitizeExcelSheetName('Sáng ngày 1', usedDup, 1), 'Sáng ngày 1');
  assert.equal(sanitizeExcelSheetName('sáng ngày 1', usedDup, 2), 'sáng ngày 1 (2)');
  assert.equal(sanitizeExcelSheetName('Sáng ngày 1', usedDup, 3), 'Sáng ngày 1 (3)');

  // Very long duplicate names stay <= 31 chars even with suffix
  const usedLong = new Set<string>();
  const longName = 'Buổi sinh hoạt chuyên đề công nghệ thông tin mở rộng';
  const l1 = sanitizeExcelSheetName(longName, usedLong, 1);
  const l2 = sanitizeExcelSheetName(longName, usedLong, 2);
  assert.equal(l1.length <= 31, true);
  assert.equal(l2.length <= 31, true);
  assert.notEqual(l1.toLowerCase(), l2.toLowerCase());
  assert.ok(l2.endsWith(' (2)'));

  // Empty or apostrophe-only falls back to Buổi N
  const usedEmpty = new Set<string>();
  assert.equal(sanitizeExcelSheetName("'''", usedEmpty, 4), 'Buổi 4');
});

test('collectParticipationsForSessions filters participations belonging to session list', () => {
  const parts = [
    { id: 'e1_A', eventId: 'e1' },
    { id: 'e2_B', eventId: 'e2' },
    { id: 'e9_C', eventId: 'e9' },
  ] as ParticipationDoc[];

  const collected = collectParticipationsForSessions([{ id: 'e1' }, { id: 'e2' }], parts);
  assert.deepEqual(
    collected.map((p) => p.id),
    ['e1_A', 'e2_B']
  );
});

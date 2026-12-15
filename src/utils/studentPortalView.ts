import { AppealDoc, EventDoc, ParticipationDoc } from '../types/models';
import {
  evaluateStudentEventAppealState,
  getShortAttendanceLevelLabel,
  StudentEventAppealActionState,
} from './appeals';
import {
  cleanDecimalPoints,
  getParticipationResultSummary,
  toDateObject,
} from './logic';
import {
  getGroupDisplayTitle,
  getSessionDisplayLabel,
  GroupedEventListItem,
  isGroupedEvent,
} from './multiSessionEvents';

export interface PartitionedStudentEventCards {
  registeredCards: GroupedEventListItem[];
  unregisteredCards: GroupedEventListItem[];
}

/**
 * Chia danh sách sự kiện đã gom nhóm thành 2 nhóm không trùng lặp (mỗi sự kiện chỉ xuất hiện đúng 1 thẻ):
 * - registeredCards: sinh viên đã đăng ký ít nhất 1 buổi trong sự kiện
 * - unregisteredCards: sinh viên chưa đăng ký buổi nào
 */
export function partitionStudentEventCards(params: {
  groupedItems: GroupedEventListItem[];
  participationByEventId: Record<string, ParticipationDoc>;
}): PartitionedStudentEventCards {
  const { groupedItems, participationByEventId } = params;
  const registeredCards: GroupedEventListItem[] = [];
  const unregisteredCards: GroupedEventListItem[] = [];

  for (const item of groupedItems) {
    const hasAnyRegistered = item.sessions.some((session) =>
      Boolean(participationByEventId[session.id])
    );
    if (hasAnyRegistered) {
      registeredCards.push(item);
    } else {
      unregisteredCards.push(item);
    }
  }

  return { registeredCards, unregisteredCards };
}

export interface CardAppealBadge {
  label: string;
  tone: 'amber' | 'red' | 'green';
  state: Exclude<StudentEventAppealActionState, 'hidden'>;
}

/**
 * Tổng hợp tối đa 1 nhãn nhỏ gọn cho thẻ tóm tắt bên ngoài nếu có buổi đang phúc khảo / mở phúc khảo.
 * Độ ưu tiên: Đang phúc khảo > Phúc khảo lại > Mở phúc khảo > Đã chấp nhận > Đã từ chối.
 */
export function summarizeCardAppealBadge(params: {
  sessions: EventDoc[];
  participationByEventId: Record<string, ParticipationDoc>;
  appealsByEventId: Record<string, AppealDoc[]>;
  now: Date;
}): CardAppealBadge | null {
  const { sessions, participationByEventId, appealsByEventId, now } = params;
  const states: StudentEventAppealActionState[] = [];

  for (const session of sessions) {
    const part = participationByEventId[session.id];
    if (!part) continue;
    const evaluation = evaluateStudentEventAppealState({
      event: session,
      participation: part,
      eventAppeals: appealsByEventId[session.id] || [],
      now,
    });
    if (evaluation.actionState !== 'hidden') {
      states.push(evaluation.actionState);
    }
  }

  if (states.length === 0) return null;
  if (states.includes('pending')) {
    return { label: 'Đang phúc khảo', tone: 'amber', state: 'pending' };
  }
  if (states.includes('can_submit_2')) {
    return { label: 'Mở phúc khảo', tone: 'red', state: 'can_submit_2' };
  }
  if (states.includes('can_submit_1')) {
    return { label: 'Mở phúc khảo', tone: 'red', state: 'can_submit_1' };
  }
  if (states.includes('approved')) {
    return { label: 'Đã chấp nhận', tone: 'green', state: 'approved' };
  }
  return { label: 'Đã từ chối', tone: 'red', state: 'rejected_final' };
}

export interface EventPointsSessionBreakdown {
  event: EventDoc;
  participation: ParticipationDoc;
  sessionLabel: string;
  earnedPoints: number;
  attendanceShortLabel: 'Đủ buổi' | 'Nửa buổi' | 'Vắng';
  resultLabel: string;
}

export interface GroupedEventPointsItem {
  key: string;
  groupId: string | null;
  isMultiSession: boolean;
  displayTitle: string;
  totalEarnedPoints: number;
  latestEventDateMs: number;
  sessions: EventPointsSessionBreakdown[];
}

/**
 * Gom nhóm lịch sử điểm rèn luyện theo sự kiện (cùng groupId gộp thành 1 sự kiện duy nhất).
 * - Danh sách bên ngoài chỉ hiển thị `displayTitle` (tên sự kiện).
 * - Chi tiết bên trong hiển thị tổng điểm sự kiện và đầy đủ từng buổi sinh viên đã đăng ký (Đủ buổi / Nửa buổi / Vắng + điểm từng buổi).
 * - Chỉ đưa sự kiện vào danh sách điểm rèn luyện khi tổng điểm ghi nhận > 0.
 */
export function buildGroupedEventPointsSummary(params: {
  participations: ParticipationDoc[];
  eventsById: Record<string, EventDoc>;
  semesterId: string;
}): GroupedEventPointsItem[] {
  const { participations, eventsById, semesterId } = params;

  const groupedMap = new Map<
    string,
    {
      key: string;
      groupId: string | null;
      isMultiSession: boolean;
      displayTitle: string;
      totalEarnedPoints: number;
      latestEventDateMs: number;
      sessions: EventPointsSessionBreakdown[];
    }
  >();

  for (const part of participations) {
    if (semesterId && part.semesterId !== semesterId) continue;
    const evt = eventsById[part.eventId];
    if (!evt) continue;

    const summary = getParticipationResultSummary(part, evt.points);
    const earnedPoints = cleanDecimalPoints(summary.earnedPoints);
    const attendanceShortLabel = getShortAttendanceLevelLabel(
      summary.attendanceLevel,
      earnedPoints
    );

    const grouped = isGroupedEvent(evt) && Boolean(evt.groupId);
    const key = grouped && evt.groupId ? evt.groupId : evt.id;
    const displayTitle = grouped ? getGroupDisplayTitle(evt) : evt.title;
    const sessionLabel = grouped ? getSessionDisplayLabel(evt) : evt.title;
    const eventTimeMs = toDateObject(evt.eventDate)?.getTime() || 0;

    const existing = groupedMap.get(key);
    const sessionItem: EventPointsSessionBreakdown = {
      event: evt,
      participation: part,
      sessionLabel,
      earnedPoints,
      attendanceShortLabel,
      resultLabel: summary.resultLabel,
    };

    if (existing) {
      existing.sessions.push(sessionItem);
      existing.totalEarnedPoints = cleanDecimalPoints(
        existing.totalEarnedPoints + earnedPoints
      );
      existing.latestEventDateMs = Math.max(existing.latestEventDateMs, eventTimeMs);
    } else {
      groupedMap.set(key, {
        key,
        groupId: grouped ? evt.groupId || null : null,
        isMultiSession: grouped,
        displayTitle,
        totalEarnedPoints: earnedPoints,
        latestEventDateMs: eventTimeMs,
        sessions: [sessionItem],
      });
    }
  }

  const results: GroupedEventPointsItem[] = [];

  groupedMap.forEach((group) => {
    if (group.totalEarnedPoints <= 0) return;

    group.sessions.sort((a, b) => {
      const orderA =
        typeof a.event.sessionOrder === 'number'
          ? a.event.sessionOrder
          : Number.MAX_SAFE_INTEGER;
      const orderB =
        typeof b.event.sessionOrder === 'number'
          ? b.event.sessionOrder
          : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      const da = toDateObject(a.event.eventDate)?.getTime() || 0;
      const db = toDateObject(b.event.eventDate)?.getTime() || 0;
      return da - db;
    });

    results.push(group);
  });

  return results.sort((a, b) => b.latestEventDateMs - a.latestEventDateMs);
}

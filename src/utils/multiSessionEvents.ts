import { EventDoc, EventStatus, ParticipationDoc } from '../types/models';
import { getEffectiveEventStatus, toDateObject } from './logic';

const MAX_EVENT_TITLE_LEN = 200;
const MAX_EXCEL_SHEET_NAME_LEN = 31;

/**
 * Sinh groupId hợp lệ khớp regex ^[a-zA-Z0-9_-]{1,128}$ cho sự kiện nhiều buổi
 */
export function generateEventGroupId(nowMs: number = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8).replace(/[^a-zA-Z0-9]/g, '0');
  return `grp_${Math.floor(nowMs)}_${rand || '000001'}`.slice(0, 128);
}

/**
 * Ghép tên hiển thị độc lập cho từng buổi: "<groupTitle> - <sessionLabel>" (tối đa 200 ký tự)
 */
export function composeSessionEventTitle(groupTitle: string, sessionLabel: string): string {
  const cleanGroup = groupTitle.trim();
  const cleanSession = sessionLabel.trim();
  if (!cleanGroup) return cleanSession.slice(0, MAX_EVENT_TITLE_LEN);
  if (!cleanSession) return cleanGroup.slice(0, MAX_EVENT_TITLE_LEN);

  const separator = ' - ';
  const combined = `${cleanGroup}${separator}${cleanSession}`;
  if (combined.length <= MAX_EVENT_TITLE_LEN) {
    return combined;
  }
  const maxGroupLen = Math.max(1, MAX_EVENT_TITLE_LEN - separator.length - cleanSession.length);
  return `${cleanGroup.slice(0, maxGroupLen).trimEnd()}${separator}${cleanSession}`.slice(
    0,
    MAX_EVENT_TITLE_LEN
  );
}

/**
 * Kiểm tra sự kiện có thuộc nhóm nhiều buổi hay không
 */
export function isGroupedEvent(event: Pick<EventDoc, 'groupId'> | null | undefined): boolean {
  return Boolean(event?.groupId && typeof event.groupId === 'string' && event.groupId.trim().length > 0);
}

/**
 * Lấy danh sách các buổi cùng groupId theo thứ tự sessionOrder tăng dần (fallback theo ngày tổ chức)
 */
export function getGroupSessions(
  events: EventDoc[],
  target: Pick<EventDoc, 'id' | 'groupId'> | string | null | undefined
): EventDoc[] {
  if (!target) return [];
  const groupId = typeof target === 'string' ? target : target.groupId;
  if (!groupId || !groupId.trim()) {
    if (typeof target !== 'string') {
      const found = events.find((e) => e.id === target.id);
      return found ? [found] : [];
    }
    return [];
  }

  return events
    .filter((e) => e.groupId === groupId)
    .sort((a, b) => {
      const orderA = typeof a.sessionOrder === 'number' ? a.sessionOrder : Number.MAX_SAFE_INTEGER;
      const orderB = typeof b.sessionOrder === 'number' ? b.sessionOrder : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      const dateA = toDateObject(a.eventDate)?.getTime() || 0;
      const dateB = toDateObject(b.eventDate)?.getTime() || 0;
      return dateA - dateB;
    });
}

/**
 * Lấy nhãn hiển thị ngắn của 1 buổi
 */
export function getSessionDisplayLabel(event: Pick<EventDoc, 'sessionLabel' | 'sessionOrder' | 'title'>): string {
  const cleanLabel = event.sessionLabel?.trim();
  if (cleanLabel) return cleanLabel;
  if (typeof event.sessionOrder === 'number' && event.sessionOrder >= 1) {
    return `Buổi ${event.sessionOrder}`;
  }
  return event.title.trim() || 'Buổi 1';
}

/**
 * Lấy tên nhóm chung (fallback về title nếu thiếu)
 */
export function getGroupDisplayTitle(event: Pick<EventDoc, 'groupTitle' | 'title'>): string {
  return event.groupTitle?.trim() || event.title.trim();
}

export interface GroupedEventListItem {
  key: string;
  isMultiSession: boolean;
  groupId: string | null;
  displayTitle: string;
  primaryEvent: EventDoc;
  sessions: EventDoc[];
  sortTimeMs: number;
  aggregatedStatus: EventStatus;
}

/**
 * Tổng hợp trạng thái hiển thị đại diện cho 1 nhóm sự kiện nhiều buổi:
 * - Nếu có buổi đang diễn ra -> ongoing
 * - Nếu có buổi sắp diễn ra -> upcoming
 * - Nếu có buổi đang đối soát -> reviewing
 * - Nếu tất cả đã chốt -> finalized
 */
export function computeGroupAggregatedStatus(sessions: EventDoc[], now: Date): EventStatus {
  if (sessions.length === 0) return 'upcoming';
  const statuses = sessions.map((s) => getEffectiveEventStatus(s, now));
  if (statuses.includes('ongoing')) return 'ongoing';
  if (statuses.includes('upcoming')) return 'upcoming';
  if (statuses.includes('reviewing')) return 'reviewing';
  return 'finalized';
}

/**
 * Gom nhóm danh sách sự kiện cùng groupId thành 1 mục duy nhất (dùng cho Admin & màn hình đăng ký SV).
 * Sự kiện 1 buổi (groupId == null) giữ nguyên thành 1 mục riêng biệt.
 */
export function groupEventsByGroupId(events: EventDoc[], now: Date): GroupedEventListItem[] {
  const groupedById = new Map<string, EventDoc[]>();
  const standalone: EventDoc[] = [];

  for (const evt of events) {
    if (isGroupedEvent(evt) && evt.groupId) {
      const list = groupedById.get(evt.groupId) || [];
      list.push(evt);
      groupedById.set(evt.groupId, list);
    } else {
      standalone.push(evt);
    }
  }

  const items: GroupedEventListItem[] = [];

  standalone.forEach((evt) => {
    items.push({
      key: evt.id,
      isMultiSession: false,
      groupId: null,
      displayTitle: evt.title,
      primaryEvent: evt,
      sessions: [evt],
      sortTimeMs: toDateObject(evt.eventDate)?.getTime() || 0,
      aggregatedStatus: getEffectiveEventStatus(evt, now),
    });
  });

  groupedById.forEach((rawSessions, groupId) => {
    const sessions = [...rawSessions].sort((a, b) => {
      const orderA = typeof a.sessionOrder === 'number' ? a.sessionOrder : Number.MAX_SAFE_INTEGER;
      const orderB = typeof b.sessionOrder === 'number' ? b.sessionOrder : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      const dateA = toDateObject(a.eventDate)?.getTime() || 0;
      const dateB = toDateObject(b.eventDate)?.getTime() || 0;
      return dateA - dateB;
    });

    const primaryEvent = sessions[0];
    const latestDateMs = sessions.reduce(
      (max, s) => Math.max(max, toDateObject(s.eventDate)?.getTime() || 0),
      0
    );

    items.push({
      key: groupId,
      isMultiSession: sessions.length > 1,
      groupId,
      displayTitle: getGroupDisplayTitle(primaryEvent),
      primaryEvent,
      sessions,
      sortTimeMs: latestDateMs,
      aggregatedStatus: computeGroupAggregatedStatus(sessions, now),
    });
  });

  return items.sort((a, b) => b.sortTimeMs - a.sortTimeMs);
}

/**
 * Chuẩn hóa tên Sheet Excel an toàn:
 * - Thay thế các ký tự cấm của Excel (\ / ? * [ ] :) bằng dấu -
 * - Giới hạn tối đa 31 ký tự
 * - Tự động thêm hậu tố (2), (3)... nếu trùng tên sheet trong cùng workbook (không phân biệt hoa/thường)
 */
export function sanitizeExcelSheetName(
  sessionLabel: string | null | undefined,
  usedLowerNames: Set<string>,
  fallbackOrder: number = 1
): string {
  const fallbackBase = `Buổi ${Math.max(1, Math.floor(fallbackOrder))}`;
  let base = String(sessionLabel || '')
    .replace(/[\\/?*[\]:]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  // Excel cũng không cho phép tên sheet bắt đầu hoặc kết thúc bằng dấu nháy đơn '
  base = base.replace(/^'+|'+$/g, '').trim();
  if (!base) {
    base = fallbackBase;
  }

  let candidate = base.slice(0, MAX_EXCEL_SHEET_NAME_LEN).trim();
  if (!candidate) {
    candidate = fallbackBase.slice(0, MAX_EXCEL_SHEET_NAME_LEN);
  }

  if (!usedLowerNames.has(candidate.toLowerCase())) {
    usedLowerNames.add(candidate.toLowerCase());
    return candidate;
  }

  let suffixIndex = 2;
  while (suffixIndex < 1000) {
    const suffix = ` (${suffixIndex})`;
    const maxBaseLen = Math.max(1, MAX_EXCEL_SHEET_NAME_LEN - suffix.length);
    const trimmedBase = base.slice(0, maxBaseLen).trimEnd();
    const nextCandidate = `${trimmedBase || fallbackBase.slice(0, maxBaseLen)}${suffix}`;
    if (!usedLowerNames.has(nextCandidate.toLowerCase())) {
      usedLowerNames.add(nextCandidate.toLowerCase());
      return nextCandidate;
    }
    suffixIndex++;
  }

  const emergency = `${fallbackBase}_${Date.now()}`.slice(0, MAX_EXCEL_SHEET_NAME_LEN);
  usedLowerNames.add(emergency.toLowerCase());
  return emergency;
}

/**
 * Lọc toàn bộ participations thuộc danh sách các buổi của 1 nhóm
 */
export function collectParticipationsForSessions(
  sessions: Pick<EventDoc, 'id'>[],
  allParticipations: ParticipationDoc[]
): ParticipationDoc[] {
  const idSet = new Set(sessions.map((s) => s.id));
  return allParticipations.filter((p) => idSet.has(p.eventId));
}

/**
 * Bản chuyển thể firestore.rules sang TypeScript, chạy trên máy chủ.
 * Mỗi hàm tương ứng 1:1 với hàm cùng tên trong firestore.rules để dễ đối chiếu.
 * Thời gian lưu dạng {"__ts": epochMs}; "request.time" = ctx.now (dùng chung cho cả 1 lần commit).
 */
import { getDocument, isCollectionName, type CollectionName, type DocData, type Queryable } from './db.js';
import { isAdminCode, type Caller } from './auth.js';

export interface RuleContext {
  db: Queryable;
  caller: Caller;
  now: number;
  isAdmin: () => Promise<boolean>;
}

export function createRuleContext(db: Queryable, caller: Caller, now: number): RuleContext {
  let cached: Promise<boolean> | null = null;
  return {
    db,
    caller,
    now,
    isAdmin: () => {
      if (!cached) cached = isAdminCode(db, caller.studentCode);
      return cached;
    },
  };
}

// ---------- Kiểu dữ liệu ----------
type Ts = { __ts: number };

export function isTs(v: unknown): v is Ts {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof (v as Ts).__ts === 'number' &&
    Number.isFinite((v as Ts).__ts) &&
    Object.keys(v as object).length === 1
  );
}
const isStr = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const strLen = (v: unknown, min: number, max: number) => isStr(v) && v.length >= min && v.length <= max;
const isNowTs = (v: unknown, now: number) => isTs(v) && v.__ts === now;

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v as object).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as DocData)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
export const deepEqual = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** d.get(key, default) của Firestore rules */
const g = (d: DocData, key: string, def: unknown = null) => (key in d ? d[key] : def);
const oneOf = (v: unknown, list: unknown[]) => list.some((x) => x === v);

function hasExactly(d: DocData, required: string[], optional: string[] = []): boolean {
  const keys = Object.keys(d);
  const allowed = new Set([...required, ...optional]);
  return required.every((k) => k in d) && keys.every((k) => allowed.has(k));
}

/** request.resource.data.diff(resource.data).affectedKeys() */
function affectedKeys(next: DocData, prev: DocData): string[] {
  const keys = new Set([...Object.keys(next), ...Object.keys(prev)]);
  return Array.from(keys).filter(
    (k) => !(k in next) || !(k in prev) || !deepEqual(next[k], prev[k])
  );
}
const onlyAffects = (next: DocData, prev: DocData, allowed: string[]) =>
  affectedKeys(next, prev).every((k) => allowed.includes(k));

// ---------- Helpers ----------
export function isValidId(id: unknown): boolean {
  return isStr(id) && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}
export function isValidStudentCode(code: unknown): boolean {
  return isStr(code) && code.length >= 2 && code.length <= 32 && /^[A-Z0-9_-]+$/.test(code);
}
const isOwnCode = (ctx: RuleContext, code: unknown) =>
  isValidStudentCode(code) && code === ctx.caller.studentCode;

function isValidStringListMax2(arr: unknown, maxLen: number): boolean {
  return Array.isArray(arr) && arr.length <= 2 && arr.every((x) => isStr(x) && x.length <= maxLen);
}
const optTs = (d: DocData, k: string) => g(d, k) === null || isTs(d[k]);
const optNumRange = (d: DocData, k: string, min: number, max: number) =>
  g(d, k) === null || (isNum(d[k]) && (d[k] as number) >= min && (d[k] as number) <= max);
const optStrMax = (d: DocData, k: string, max: number) =>
  g(d, k) === null || (isStr(d[k]) && (d[k] as string).length <= max);

// ---------- Validation blueprints ----------
export function isValidSemester(d: DocData): boolean {
  return (
    hasExactly(d, ['name', 'isCurrent', 'createdAt']) &&
    strLen(d.name, 1, 120) &&
    isBool(d.isCurrent) &&
    isTs(d.createdAt)
  );
}

export function isValidUser(d: DocData): boolean {
  return (
    hasExactly(d, ['uid', 'email', 'fullName', 'className', 'role', 'promotedBy', 'updatedAt']) &&
    (d.uid === null || strLen(d.uid, 1, 128)) &&
    strLen(d.email, 13, 150) &&
    /^.*@actvn\.edu\.vn$/.test(d.email as string) &&
    strLen(d.fullName, 1, 120) &&
    strLen(d.className, 1, 50) &&
    oneOf(d.role, ['student', 'admin']) &&
    (d.promotedBy === null || strLen(d.promotedBy, 1, 64)) &&
    isTs(d.updatedAt)
  );
}

const EVENT_REQUIRED = [
  'title', 'semesterId', 'eventDate', 'points', 'description', 'status',
  'isCheckInOpen', 'isCheckOutOpen', 'finalizedAt', 'imagesExpireAt', 'imagesPurgedAt', 'createdAt',
];
const EVENT_OPTIONAL = [
  'isRegistrationOpen', 'registrationStartAt', 'registrationEndAt',
  'checkInStartAt', 'checkInEndAt', 'checkInDurationMinutes',
  'checkOutStartAt', 'checkOutEndAt', 'checkOutDurationMinutes',
  'groupId', 'groupTitle', 'sessionLabel', 'sessionOrder',
];

export function isValidEvent(d: DocData): boolean {
  return (
    hasExactly(d, EVENT_REQUIRED, EVENT_OPTIONAL) &&
    strLen(d.title, 1, 200) &&
    isValidId(d.semesterId) &&
    isTs(d.eventDate) &&
    isNum(d.points) && d.points >= 0 && d.points <= 1000 &&
    isStr(d.description) && d.description.length <= 3000 &&
    oneOf(d.status, ['upcoming', 'ongoing', 'reviewing', 'finalized']) &&
    isBool(g(d, 'isRegistrationOpen', false)) &&
    optTs(d, 'registrationStartAt') &&
    optTs(d, 'registrationEndAt') &&
    isBool(d.isCheckInOpen) &&
    isBool(d.isCheckOutOpen) &&
    optTs(d, 'checkInStartAt') &&
    optTs(d, 'checkInEndAt') &&
    optNumRange(d, 'checkInDurationMinutes', 1, 1440) &&
    optTs(d, 'checkOutStartAt') &&
    optTs(d, 'checkOutEndAt') &&
    optNumRange(d, 'checkOutDurationMinutes', 1, 1440) &&
    (d.finalizedAt === null || isTs(d.finalizedAt)) &&
    (d.imagesExpireAt === null || isTs(d.imagesExpireAt)) &&
    (d.imagesPurgedAt === null || isTs(d.imagesPurgedAt)) &&
    isTs(d.createdAt) &&
    (g(d, 'groupId') === null || isValidId(d.groupId)) &&
    (g(d, 'groupTitle') === null || strLen(d.groupTitle, 1, 200)) &&
    (g(d, 'sessionLabel') === null || strLen(d.sessionLabel, 1, 100)) &&
    (g(d, 'sessionOrder') === null ||
      (isInt(d.sessionOrder) && (d.sessionOrder as number) >= 1 && (d.sessionOrder as number) <= 100))
  );
}

const PART_REQUIRED = ['eventId', 'semesterId', 'studentCode', 'fullName', 'className', 'note', 'source', 'status'];
const PART_OPTIONAL = [
  'registeredAt',
  'checkInPhotoPath', 'checkInPhotoUrl', 'checkInPhotoPublicId', 'checkInAt', 'checkInStatus',
  'checkOutPhotoPath', 'checkOutPhotoUrl', 'checkOutPhotoPublicId', 'checkOutAt', 'checkOutStatus',
  'attendanceLevel', 'customMaxPoints', 'earnedPoints', 'reviewedBy', 'reviewedAt',
];
const MILESTONE_STATUSES = [null, 'none', 'pending_review', 'approved', 'rejected'];

export function isValidParticipation(d: DocData): boolean {
  return (
    hasExactly(d, PART_REQUIRED, PART_OPTIONAL) &&
    isValidId(d.eventId) &&
    isValidId(d.semesterId) &&
    isValidStudentCode(d.studentCode) &&
    strLen(d.fullName, 1, 120) &&
    strLen(d.className, 1, 50) &&
    isStr(d.note) && d.note.length <= 500 &&
    oneOf(d.source, ['excel_import', 'manual', 'web_checkin']) &&
    oneOf(d.status, ['registered', 'pending_review', 'approved', 'rejected']) &&
    optTs(d, 'registeredAt') &&
    optStrMax(d, 'checkInPhotoPath', 500) &&
    optStrMax(d, 'checkInPhotoUrl', 2000) &&
    optStrMax(d, 'checkInPhotoPublicId', 500) &&
    optTs(d, 'checkInAt') &&
    oneOf(g(d, 'checkInStatus'), MILESTONE_STATUSES) &&
    optStrMax(d, 'checkOutPhotoPath', 500) &&
    optStrMax(d, 'checkOutPhotoUrl', 2000) &&
    optStrMax(d, 'checkOutPhotoPublicId', 500) &&
    optTs(d, 'checkOutAt') &&
    oneOf(g(d, 'checkOutStatus'), MILESTONE_STATUSES) &&
    oneOf(g(d, 'attendanceLevel'), [null, 'none', 'half', 'full']) &&
    optNumRange(d, 'customMaxPoints', 0, 1000) &&
    optNumRange(d, 'earnedPoints', 0, 1000) &&
    optStrMax(d, 'reviewedBy', 64) &&
    optTs(d, 'reviewedAt')
  );
}

const APPEAL_REQUIRED = [
  'eventId', 'semesterId', 'eventTitle', 'studentCode', 'fullName', 'className',
  'attemptNumber', 'category', 'reason', 'evidencePhotoUrls', 'status',
  'adminResponse', 'resolvedAttendanceLevel', 'resolvedEarnedPoints',
  'reviewedBy', 'reviewedAt', 'createdAt',
];
const APPEAL_OPTIONAL = ['evidencePhotoPublicIds', 'evidencePhotoPaths'];

export function isValidAppeal(d: DocData): boolean {
  return (
    hasExactly(d, APPEAL_REQUIRED, APPEAL_OPTIONAL) &&
    isValidId(d.eventId) &&
    isValidId(d.semesterId) &&
    strLen(d.eventTitle, 1, 200) &&
    isValidStudentCode(d.studentCode) &&
    strLen(d.fullName, 1, 120) &&
    strLen(d.className, 1, 50) &&
    oneOf(d.attemptNumber, [1, 2]) &&
    oneOf(d.category, ['missing_checkin_checkout', 'wrong_attendance_level', 'photo_rejected', 'wrong_points', 'other']) &&
    strLen(d.reason, 1, 1000) &&
    isValidStringListMax2(d.evidencePhotoUrls, 2000) &&
    isValidStringListMax2(g(d, 'evidencePhotoPublicIds', []), 500) &&
    isValidStringListMax2(g(d, 'evidencePhotoPaths', []), 500) &&
    oneOf(d.status, ['pending', 'approved', 'rejected']) &&
    (d.adminResponse === null || (isStr(d.adminResponse) && d.adminResponse.length <= 1000)) &&
    oneOf(d.resolvedAttendanceLevel, [null, 'none', 'half', 'full']) &&
    (d.resolvedEarnedPoints === null ||
      (isNum(d.resolvedEarnedPoints) && d.resolvedEarnedPoints >= 0 && d.resolvedEarnedPoints <= 1000)) &&
    (d.reviewedBy === null || (isStr(d.reviewedBy) && d.reviewedBy.length <= 64)) &&
    (d.reviewedAt === null || isTs(d.reviewedAt)) &&
    isTs(d.createdAt)
  );
}

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

function isWithinAppealWindow(ctx: RuleContext, ev: DocData): boolean {
  return ev.status === 'finalized' && isTs(ev.finalizedAt) && ctx.now <= ev.finalizedAt.__ts + TWO_DAYS_MS;
}

async function isStudentCreateAppeal(ctx: RuleContext, appealId: string, d: DocData): Promise<boolean> {
  if (!isOwnCode(ctx, d.studentCode)) return false;
  const eventId = String(d.eventId);
  const code = String(d.studentCode);
  const ev = await getDocument(ctx.db, 'events', eventId);
  const part = await getDocument(ctx.db, 'participations', `${eventId}_${code}`);
  if (!ev || !part) return false;
  if (!isWithinAppealWindow(ctx, ev)) return false;
  if (d.semesterId !== ev.semesterId) return false;
  if (
    d.status !== 'pending' ||
    d.adminResponse !== null ||
    d.resolvedAttendanceLevel !== null ||
    d.resolvedEarnedPoints !== null ||
    d.reviewedBy !== null ||
    d.reviewedAt !== null ||
    !isNowTs(d.createdAt, ctx.now)
  ) {
    return false;
  }
  if (d.attemptNumber === 1) return appealId === `${eventId}_${code}_1`;
  if (d.attemptNumber === 2 && appealId === `${eventId}_${code}_2`) {
    const first = await getDocument(ctx.db, 'appeals', `${eventId}_${code}_1`);
    return !!first && first.status === 'rejected';
  }
  return false;
}

function isStudentCreateParticipation(ctx: RuleContext, d: DocData): boolean {
  return (
    isOwnCode(ctx, d.studentCode) &&
    d.source === 'web_checkin' &&
    d.status === 'registered' &&
    g(d, 'customMaxPoints') === null &&
    oneOf(g(d, 'earnedPoints'), [null, 0]) &&
    oneOf(g(d, 'attendanceLevel'), [null, 'none']) &&
    oneOf(g(d, 'checkInStatus'), [null, 'none']) &&
    oneOf(g(d, 'checkOutStatus'), [null, 'none']) &&
    [
      'checkInPhotoPath', 'checkInPhotoUrl', 'checkInPhotoPublicId', 'checkInAt',
      'checkOutPhotoPath', 'checkOutPhotoUrl', 'checkOutPhotoPublicId', 'checkOutAt',
      'reviewedBy', 'reviewedAt',
    ].every((k) => g(d, k) === null)
  );
}

function isGateOpenAtServerTime(ctx: RuleContext, isOpen: unknown, startAt: unknown, endAt: unknown): boolean {
  return (
    isOpen === true ||
    (isTs(startAt) &&
      ctx.now >= startAt.__ts &&
      (endAt === null || endAt === undefined || (isTs(endAt) && ctx.now <= endAt.__ts)))
  );
}

async function isStudentUpdateParticipation(ctx: RuleContext, d: DocData, ex: DocData): Promise<boolean> {
  const ev = await getDocument(ctx.db, 'events', String(ex.eventId));
  if (!ev) return false;
  const changed = (k: string) => !deepEqual(g(d, k), g(ex, k));
  const ciChanged = changed('checkInPhotoUrl') || changed('checkInAt') || changed('checkInStatus');
  const coChanged = changed('checkOutPhotoUrl') || changed('checkOutAt') || changed('checkOutStatus');
  return (
    isOwnCode(ctx, ex.studentCode) &&
    ev.status !== 'finalized' &&
    (ciChanged || coChanged) &&
    (!ciChanged ||
      (isGateOpenAtServerTime(ctx, ev.isCheckInOpen, g(ev, 'checkInStartAt'), g(ev, 'checkInEndAt')) &&
        isNowTs(d.checkInAt, ctx.now))) &&
    (!coChanged ||
      (isGateOpenAtServerTime(ctx, ev.isCheckOutOpen, g(ev, 'checkOutStartAt'), g(ev, 'checkOutEndAt')) &&
        isNowTs(d.checkOutAt, ctx.now))) &&
    (oneOf(d.status, ['registered', 'pending_review']) || d.status === ex.status) &&
    (oneOf(g(d, 'checkInStatus'), [null, 'none', 'pending_review']) || g(d, 'checkInStatus') === g(ex, 'checkInStatus')) &&
    (oneOf(g(d, 'checkOutStatus'), [null, 'none', 'pending_review']) || g(d, 'checkOutStatus') === g(ex, 'checkOutStatus')) &&
    onlyAffects(d, ex, [
      'status', 'note', 'registeredAt',
      'checkInPhotoPath', 'checkInPhotoUrl', 'checkInPhotoPublicId', 'checkInAt', 'checkInStatus',
      'checkOutPhotoPath', 'checkOutPhotoUrl', 'checkOutPhotoPublicId', 'checkOutAt', 'checkOutStatus',
    ])
  );
}

// ---------- Quyền đọc ----------
export async function canGet(
  ctx: RuleContext,
  collection: CollectionName,
  id: string,
  existing: DocData | null
): Promise<boolean> {
  switch (collection) {
    case 'semesters':
    case 'events':
      return isValidId(id);
    case 'users':
      return isValidStudentCode(id) && (isOwnCode(ctx, id) || (await ctx.isAdmin()));
    case 'participations':
    case 'appeals':
      return (
        isValidId(id) &&
        (existing === null || existing.studentCode === ctx.caller.studentCode || (await ctx.isAdmin()))
      );
  }
}

/**
 * Quyền list: giống Firestore, truy vấn phải tự giới hạn đúng phạm vi được đọc,
 * nếu không sẽ bị từ chối toàn bộ (không âm thầm lọc bớt).
 */
export async function canList(
  ctx: RuleContext,
  collection: CollectionName,
  filters: Array<{ field: string; op: string; value: unknown }>
): Promise<boolean> {
  const has = (field: string, value: unknown) =>
    filters.some((f) => f.field === field && f.op === '==' && f.value === value);
  switch (collection) {
    case 'semesters':
    case 'events':
      return true;
    case 'users':
      return (await ctx.isAdmin()) || has('uid', ctx.caller.uid);
    case 'participations':
    case 'appeals':
      return has('studentCode', ctx.caller.studentCode) || (await ctx.isAdmin());
  }
}

// ---------- Quyền ghi ----------
export async function canCreate(
  ctx: RuleContext,
  collection: CollectionName,
  id: string,
  d: DocData
): Promise<boolean> {
  switch (collection) {
    case 'semesters':
      return isValidId(id) && isValidSemester(d) && isNowTs(d.createdAt, ctx.now) && (await ctx.isAdmin());

    case 'users': {
      if (!isValidStudentCode(id) || !isValidUser(d) || !isNowTs(d.updatedAt, ctx.now)) return false;
      const selfCreate =
        isOwnCode(ctx, id) &&
        d.uid === ctx.caller.uid &&
        String(d.email).toLowerCase() === ctx.caller.email.toLowerCase() &&
        d.role === 'student' &&
        d.promotedBy === null;
      if (selfCreate) return true;
      return d.uid === null && d.role === 'student' && d.promotedBy === null && (await ctx.isAdmin());
    }

    case 'events':
      return (
        isValidId(id) &&
        isValidEvent(d) &&
        isNowTs(d.createdAt, ctx.now) &&
        (await getDocument(ctx.db, 'semesters', String(d.semesterId))) !== null &&
        (await ctx.isAdmin())
      );

    case 'participations':
      return (
        isValidId(id) &&
        id === `${d.eventId}_${d.studentCode}` &&
        isValidParticipation(d) &&
        (await getDocument(ctx.db, 'events', String(d.eventId))) !== null &&
        ((await ctx.isAdmin()) || isStudentCreateParticipation(ctx, d))
      );

    case 'appeals':
      return isValidId(id) && isValidAppeal(d) && (await isStudentCreateAppeal(ctx, id, d));
  }
}

export async function canUpdate(
  ctx: RuleContext,
  collection: CollectionName,
  id: string,
  d: DocData,
  ex: DocData
): Promise<boolean> {
  switch (collection) {
    case 'semesters':
      return (
        isValidId(id) &&
        isValidSemester(d) &&
        deepEqual(d.createdAt, ex.createdAt) &&
        onlyAffects(d, ex, ['name', 'isCurrent']) &&
        (await ctx.isAdmin())
      );

    case 'users': {
      if (!isValidStudentCode(id) || !isValidUser(d) || !isNowTs(d.updatedAt, ctx.now)) return false;
      const linkOwn =
        isOwnCode(ctx, id) &&
        ex.uid === null &&
        d.uid === ctx.caller.uid &&
        d.role === ex.role &&
        d.promotedBy === ex.promotedBy &&
        onlyAffects(d, ex, ['uid', 'email', 'updatedAt']);
      if (linkOwn) return true;
      if (!(await ctx.isAdmin())) return false;
      const adminEditProfile =
        d.uid === ex.uid &&
        d.role === ex.role &&
        d.promotedBy === ex.promotedBy &&
        onlyAffects(d, ex, ['fullName', 'className', 'email', 'updatedAt']);
      const adminChangeRole =
        id !== ctx.caller.studentCode &&
        d.uid === ex.uid &&
        d.email === ex.email &&
        d.fullName === ex.fullName &&
        d.className === ex.className &&
        onlyAffects(d, ex, ['role', 'promotedBy', 'updatedAt']);
      return adminEditProfile || adminChangeRole;
    }

    case 'events':
      return (
        isValidId(id) &&
        isValidEvent(d) &&
        deepEqual(d.createdAt, ex.createdAt) &&
        onlyAffects(d, ex, [...EVENT_REQUIRED.filter((k) => k !== 'createdAt'), ...EVENT_OPTIONAL]) &&
        (await ctx.isAdmin())
      );

    case 'participations':
      if (
        !isValidId(id) ||
        d.eventId !== ex.eventId ||
        d.studentCode !== ex.studentCode ||
        !isValidParticipation(d)
      ) {
        return false;
      }
      if (
        (await ctx.isAdmin()) &&
        onlyAffects(d, ex, [
          'semesterId', 'fullName', 'className', 'note', 'source', 'status', 'registeredAt',
          'checkInPhotoPath', 'checkInPhotoUrl', 'checkInPhotoPublicId', 'checkInAt', 'checkInStatus',
          'checkOutPhotoPath', 'checkOutPhotoUrl', 'checkOutPhotoPublicId', 'checkOutAt', 'checkOutStatus',
          'attendanceLevel', 'customMaxPoints', 'earnedPoints', 'reviewedBy', 'reviewedAt',
        ])
      ) {
        return true;
      }
      return isStudentUpdateParticipation(ctx, d, ex);

    case 'appeals':
      return (
        isValidId(id) &&
        (await ctx.isAdmin()) &&
        isValidAppeal(d) &&
        oneOf(d.status, ['approved', 'rejected']) &&
        d.reviewedBy === ctx.caller.studentCode &&
        isNowTs(d.reviewedAt, ctx.now) &&
        onlyAffects(d, ex, [
          'status', 'adminResponse', 'resolvedAttendanceLevel', 'resolvedEarnedPoints',
          'reviewedBy', 'reviewedAt', 'evidencePhotoUrls', 'evidencePhotoPublicIds', 'evidencePhotoPaths',
        ])
      );
  }
}

export async function canDelete(ctx: RuleContext, collection: CollectionName, id: string): Promise<boolean> {
  if (collection === 'users') return false;
  return isValidId(id) && (await ctx.isAdmin());
}

export { isCollectionName };

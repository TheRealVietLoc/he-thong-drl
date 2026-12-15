/**
 * Lớp dữ liệu thay thế Firestore SDK, gọi API PostgreSQL trên VPS (/api/db/*).
 * Giữ cùng tên hàm và cách dùng như 'firebase/firestore' (doc, collection, query, where,
 * getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, serverTimestamp, Timestamp...)
 * để AppContext chỉ cần đổi dòng import.
 */
import { auth } from '../firebase/config';

export type DocumentData = Record<string, any>;

// ---------------- Timestamp ----------------
export class Timestamp {
  constructor(
    public readonly seconds: number,
    public readonly nanoseconds: number
  ) {}

  static fromMillis(ms: number): Timestamp {
    const seconds = Math.floor(ms / 1000);
    return new Timestamp(seconds, Math.round((ms - seconds * 1000) * 1e6));
  }
  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }
  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }
  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
  }
  toDate(): Date {
    return new Date(this.toMillis());
  }
  isEqual(other: Timestamp): boolean {
    return other instanceof Timestamp && other.toMillis() === this.toMillis();
  }
  valueOf(): string {
    return String(this.toMillis()).padStart(16, '0');
  }
  toJSON() {
    return { seconds: this.seconds, nanoseconds: this.nanoseconds };
  }
}

class ServerTimestampSentinel {
  readonly __sentinel = 'serverTimestamp';
}

export function serverTimestamp(): any {
  return new ServerTimestampSentinel();
}

function encode(value: unknown): unknown {
  if (value instanceof ServerTimestampSentinel) return { __sv: 'serverTimestamp' };
  if (value instanceof Timestamp) return { __ts: value.toMillis() };
  if (value instanceof Date) return { __ts: value.getTime() };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = encode(v);
    }
    return out;
  }
  return value;
}

function decode(value: unknown): any {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.__ts === 'number' && Object.keys(obj).length === 1) return Timestamp.fromMillis(obj.__ts);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = decode(v);
    return out;
  }
  return value;
}

// ---------------- Lỗi ----------------
export class FirestoreError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = 'FirebaseError';
  }
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new FirestoreError('unauthenticated', 'Chưa đăng nhập.');
  return user.getIdToken();
}

async function callApi<T>(path: string, body: unknown): Promise<T> {
  const token = await getIdToken();
  let response: Response;
  try {
    response = await fetch(`/api/db/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new FirestoreError('unavailable', 'Không kết nối được máy chủ (Failed to fetch).');
  }
  const payload = (await response.json().catch(() => null)) as
    | ({ ok?: boolean; code?: string; error?: string } & T)
    | null;
  if (!response.ok || !payload || payload.ok === false) {
    throw new FirestoreError(
      payload?.code || (response.status === 403 ? 'permission-denied' : 'internal'),
      payload?.error || `Lỗi máy chủ (${response.status}).`
    );
  }
  return payload;
}

// ---------------- Tham chiếu & truy vấn ----------------
export interface Firestore {
  readonly type: 'vps-db';
}
export const vpsDb: Firestore = { type: 'vps-db' };

export class DocumentReference<T = DocumentData> {
  readonly type = 'document';
  constructor(
    public readonly collectionId: string,
    public readonly id: string
  ) {}
  get path() {
    return `${this.collectionId}/${this.id}`;
  }
  /** chỉ để giữ tham số kiểu */
  protected _t?: T;
}

export class CollectionReference {
  readonly type = 'collection';
  constructor(public readonly id: string) {}
}

const DOCUMENT_ID = '__name__';
export function documentId(): string {
  return DOCUMENT_ID;
}

type Constraint =
  | { kind: 'where'; field: string; op: string; value: unknown }
  | { kind: 'orderBy'; field: string }
  | { kind: 'limit'; n: number }
  | { kind: 'startAfter'; id: string };

export class Query {
  readonly type = 'query';
  constructor(
    public readonly collectionId: string,
    public readonly constraints: Constraint[]
  ) {}
}

export function collection(_db: Firestore, name: string): CollectionReference {
  return new CollectionReference(name);
}

export function doc(_db: Firestore, ...segments: string[]): DocumentReference {
  const parts = segments.join('/').split('/').filter(Boolean);
  if (parts.length !== 2) throw new FirestoreError('invalid-argument', `Đường dẫn tài liệu không hợp lệ: ${parts.join('/')}`);
  return new DocumentReference(parts[0], parts[1]);
}

export function where(field: string, op: string, value: unknown): Constraint {
  return { kind: 'where', field, op, value };
}
export function orderBy(field: string): Constraint {
  return { kind: 'orderBy', field };
}
export function limit(n: number): Constraint {
  return { kind: 'limit', n };
}
export function startAfter(cursor: QueryDocumentSnapshot | string): Constraint {
  return { kind: 'startAfter', id: typeof cursor === 'string' ? cursor : cursor.id };
}

export function query(base: CollectionReference | Query, ...constraints: Constraint[]): Query {
  if (base instanceof Query) return new Query(base.collectionId, [...base.constraints, ...constraints]);
  return new Query(base.id, constraints);
}

function toQueryBody(q: Query | CollectionReference) {
  const constraints = q instanceof Query ? q.constraints : [];
  const filters: Array<{ field: string; op: string; value: unknown }> = [];
  let limitN: number | null = null;
  let startAfterId: string | null = null;
  for (const c of constraints) {
    if (c.kind === 'where') filters.push({ field: c.field, op: c.op, value: encode(c.value) });
    else if (c.kind === 'limit') limitN = c.n;
    else if (c.kind === 'startAfter') startAfterId = c.id;
    else if (c.kind === 'orderBy' && c.field !== DOCUMENT_ID) {
      // Máy chủ luôn sắp theo document ID (giống mặc định của Firestore)
      console.warn(`orderBy('${c.field}') không được hỗ trợ, dùng thứ tự theo ID.`);
    }
  }
  return {
    collection: q instanceof Query ? q.collectionId : q.id,
    filters,
    limit: limitN,
    startAfterId,
  };
}

// ---------------- Snapshot ----------------
export class DocumentSnapshot<T = DocumentData> {
  constructor(
    public readonly ref: DocumentReference<T>,
    private readonly raw: Record<string, unknown> | null
  ) {}
  get id() {
    return this.ref.id;
  }
  exists(): boolean {
    return this.raw !== null;
  }
  data(): T | undefined {
    return this.raw === null ? undefined : (decode(this.raw) as T);
  }
  get(field: string): any {
    return this.raw === null ? undefined : decode(this.raw[field]);
  }
}

export class QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> {
  data(): T {
    return super.data() as T;
  }
}

export class QuerySnapshot<T = DocumentData> {
  constructor(public readonly docs: QueryDocumentSnapshot<T>[]) {}
  get size() {
    return this.docs.length;
  }
  get empty() {
    return this.docs.length === 0;
  }
  forEach(cb: (d: QueryDocumentSnapshot<T>) => void) {
    this.docs.forEach(cb);
  }
}

// ---------------- Đọc ----------------
export async function getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  const res = await callApi<{ exists: boolean; data: Record<string, unknown> | null }>('get', {
    collection: ref.collectionId,
    id: ref.id,
  });
  return new DocumentSnapshot(ref, res.exists ? res.data : null);
}

export async function getDocs(q: Query | CollectionReference): Promise<QuerySnapshot> {
  const body = toQueryBody(q);
  const res = await callApi<{ docs: Array<{ id: string; data: Record<string, unknown> }> }>('query', body);
  return new QuerySnapshot(
    res.docs.map((d) => new QueryDocumentSnapshot(new DocumentReference(body.collection, d.id), d.data))
  );
}

// ---------------- Ghi ----------------
type WriteOp = {
  type: 'set' | 'update' | 'delete';
  collection: string;
  id: string;
  data?: unknown;
  merge?: boolean;
};

async function commitWrites(writes: WriteOp[]): Promise<void> {
  if (writes.length === 0) return;
  await callApi('commit', { writes });
  notifyLocalChange(writes);
}

export function setDoc(ref: DocumentReference, data: DocumentData, options?: { merge?: boolean }) {
  return commitWrites([
    { type: 'set', collection: ref.collectionId, id: ref.id, data: encode(data), merge: !!options?.merge },
  ]);
}

export function updateDoc(ref: DocumentReference, data: DocumentData) {
  return commitWrites([{ type: 'update', collection: ref.collectionId, id: ref.id, data: encode(data) }]);
}

export function deleteDoc(ref: DocumentReference) {
  return commitWrites([{ type: 'delete', collection: ref.collectionId, id: ref.id }]);
}

export interface WriteBatch {
  set(ref: DocumentReference, data: DocumentData, options?: { merge?: boolean }): WriteBatch;
  update(ref: DocumentReference, data: DocumentData): WriteBatch;
  delete(ref: DocumentReference): WriteBatch;
  commit(): Promise<void>;
}

export function writeBatch(_db: Firestore): WriteBatch {
  const writes: WriteOp[] = [];
  const batch: WriteBatch = {
    set(ref, data, options) {
      writes.push({ type: 'set', collection: ref.collectionId, id: ref.id, data: encode(data), merge: !!options?.merge });
      return batch;
    },
    update(ref, data) {
      writes.push({ type: 'update', collection: ref.collectionId, id: ref.id, data: encode(data) });
      return batch;
    },
    delete(ref) {
      writes.push({ type: 'delete', collection: ref.collectionId, id: ref.id });
      return batch;
    },
    commit() {
      return commitWrites(writes.splice(0));
    },
  };
  return batch;
}

// ---------------- Realtime (onSnapshot) ----------------
interface ChangeNotice {
  collection: string;
  ids: string[];
  studentCodes: string[];
}

interface Listener {
  collection: string;
  /** mã sinh viên mà truy vấn đang lọc theo (để bỏ qua thay đổi không liên quan) */
  studentCode: string | null;
  docId: string | null;
  refresh: () => void;
}

const listeners = new Set<Listener>();
let streamAbort: AbortController | null = null;
let streamRetryTimer: number | null = null;
let fallbackTimer: number | null = null;
const FALLBACK_REFRESH_MS = 120_000;

function listenerMatches(l: Listener, n: ChangeNotice): boolean {
  if (l.collection !== n.collection) return false;
  if (l.docId && !n.ids.includes(l.docId)) return false;
  if (l.studentCode && n.studentCodes.length > 0 && !n.studentCodes.includes(l.studentCode)) return false;
  return true;
}

function dispatchChange(n: ChangeNotice) {
  listeners.forEach((l) => {
    if (listenerMatches(l, n)) l.refresh();
  });
}

function notifyLocalChange(writes: WriteOp[]) {
  // Cập nhật ngay cho chính trình duyệt này, không cần chờ kênh realtime
  const byCollection = new Map<string, string[]>();
  writes.forEach((w) => byCollection.set(w.collection, [...(byCollection.get(w.collection) || []), w.id]));
  byCollection.forEach((ids, col) => dispatchChange({ collection: col, ids, studentCodes: [] }));
}

async function openStream() {
  if (streamAbort || listeners.size === 0) return;
  const controller = new AbortController();
  streamAbort = controller;
  try {
    const token = await getIdToken();
    const response = await fetch('/api/db/stream', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok || !response.body) throw new Error(`stream ${response.status}`);
    // Kết nối lại thành công: làm mới toàn bộ dữ liệu phòng khi lỡ thay đổi lúc mất kết nối
    listeners.forEach((l) => l.refresh());

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const dataLine = chunk.split('\n').find((line) => line.startsWith('data: '));
        if (!dataLine) continue;
        try {
          dispatchChange(JSON.parse(dataLine.slice(6)) as ChangeNotice);
        } catch {
          // bỏ qua gói tin lỗi
        }
      }
    }
  } catch {
    // mất kết nối: thử lại bên dưới
  } finally {
    if (streamAbort === controller) streamAbort = null;
    if (!controller.signal.aborted && listeners.size > 0 && streamRetryTimer === null) {
      streamRetryTimer = window.setTimeout(() => {
        streamRetryTimer = null;
        void openStream();
      }, 3000);
    }
  }
}

function ensureRealtime() {
  void openStream();
  if (fallbackTimer === null) {
    fallbackTimer = window.setInterval(() => listeners.forEach((l) => l.refresh()), FALLBACK_REFRESH_MS);
  }
}

function stopRealtimeIfIdle() {
  if (listeners.size > 0) return;
  streamAbort?.abort();
  streamAbort = null;
  if (streamRetryTimer !== null) window.clearTimeout(streamRetryTimer);
  streamRetryTimer = null;
  if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
  fallbackTimer = null;
}

export function onSnapshot(
  target: DocumentReference,
  onNext: (snap: DocumentSnapshot) => void,
  onError?: (err: FirestoreError) => void
): () => void;
export function onSnapshot(
  target: Query | CollectionReference,
  onNext: (snap: QuerySnapshot) => void,
  onError?: (err: FirestoreError) => void
): () => void;
export function onSnapshot(
  target: Query | CollectionReference | DocumentReference,
  onNext: (snap: any) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  let active = true;
  let inFlight = false;
  let pending = false;
  let debounce: number | null = null;

  const run = async () => {
    if (!active) return;
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    try {
      const snap = target instanceof DocumentReference ? await getDoc(target) : await getDocs(target);
      if (active) onNext(snap);
    } catch (err) {
      if (active && onError) {
        onError(err instanceof FirestoreError ? err : new FirestoreError('unknown', String(err)));
      }
    } finally {
      inFlight = false;
      if (pending && active) {
        pending = false;
        void run();
      }
    }
  };

  let studentCode: string | null = null;
  if (target instanceof Query) {
    const f = target.constraints.find(
      (c): c is Extract<Constraint, { kind: 'where' }> =>
        c.kind === 'where' && c.field === 'studentCode' && c.op === '=='
    );
    studentCode = f && typeof f.value === 'string' ? f.value : null;
  }

  const listener: Listener = {
    collection: target instanceof DocumentReference ? target.collectionId : target instanceof Query ? target.collectionId : target.id,
    studentCode,
    docId: target instanceof DocumentReference ? target.id : null,
    refresh: () => {
      if (debounce !== null) window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        debounce = null;
        void run();
      }, 300);
    },
  };

  listeners.add(listener);
  void run();
  ensureRealtime();

  return () => {
    active = false;
    if (debounce !== null) window.clearTimeout(debounce);
    listeners.delete(listener);
    stopRealtimeIfIdle();
  };
}

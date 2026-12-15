export const ADMIN_USERS_FIRESTORE_PAGE_SIZE = 1000;
export const ADMIN_USERS_MAX_PAGES = 50;
export const DEFAULT_USERS_TABLE_PAGE_SIZE = 50;
export const USERS_TABLE_PAGE_SIZE_OPTIONS = [50, 100, 200] as const;

export interface PaginatedListResult<T> {
  items: T[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startItem: number;
  endItem: number;
  hasPrev: boolean;
  hasNext: boolean;
}

/**
 * Cắt danh sách theo trang hiển thị trên giao diện Admin để tránh render hàng nghìn dòng DOM cùng lúc.
 */
export function paginateList<T>(
  items: readonly T[],
  page: number,
  pageSize: number = DEFAULT_USERS_TABLE_PAGE_SIZE
): PaginatedListResult<T> {
  const safePageSize = Math.max(1, Math.floor(Number.isFinite(pageSize) ? pageSize : DEFAULT_USERS_TABLE_PAGE_SIZE));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const rawPage = Number.isFinite(page) ? Math.floor(page) : 1;
  const currentPage = Math.min(totalPages, Math.max(1, rawPage));

  if (totalItems === 0) {
    return {
      items: [],
      currentPage: 1,
      totalPages: 1,
      totalItems: 0,
      startItem: 0,
      endItem: 0,
      hasPrev: false,
      hasNext: false,
    };
  }

  const startIndex = (currentPage - 1) * safePageSize;
  const endIndex = Math.min(totalItems, startIndex + safePageSize);

  return {
    items: items.slice(startIndex, endIndex),
    currentPage,
    totalPages,
    totalItems,
    startItem: startIndex + 1,
    endItem: endIndex,
    hasPrev: currentPage > 1,
    hasNext: currentPage < totalPages,
  };
}

export interface CursorPageFetchResult<TItem, TCursor> {
  items: TItem[];
  lastCursor: TCursor | null;
  rawCount: number;
}

/**
 * Tải tuần tự toàn bộ các trang Firestore có giới hạn kích thước mỗi trang (`limit(pageSize)` + `startAfter(cursor)`),
 * đảm bảo tuân thủ truy vấn có chặn giới hạn trên Firestore Enterprise và không bị cắt mất bản ghi sau mốc 1.000.
 */
export async function collectAllCursorPages<TItem, TCursor>(params: {
  pageSize?: number;
  maxPages?: number;
  isCancelled?: () => boolean;
  fetchPage: (cursor: TCursor | null, pageSize: number) => Promise<CursorPageFetchResult<TItem, TCursor>>;
}): Promise<TItem[]> {
  const pageSize = Math.max(1, Math.floor(params.pageSize ?? ADMIN_USERS_FIRESTORE_PAGE_SIZE));
  const maxPages = Math.max(1, Math.floor(params.maxPages ?? ADMIN_USERS_MAX_PAGES));
  const isCancelled = params.isCancelled ?? (() => false);

  const collected: TItem[] = [];
  let cursor: TCursor | null = null;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    if (isCancelled()) break;

    const { items, lastCursor, rawCount } = await params.fetchPage(cursor, pageSize);
    if (isCancelled()) break;

    if (items.length > 0) {
      collected.push(...items);
    }

    if (rawCount < pageSize || lastCursor === null) {
      break;
    }

    cursor = lastCursor;
  }

  return collected;
}

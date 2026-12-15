import { StudentWebNotificationItem } from './logic';

export const BANNER_AUTO_HIDE_MS = 5000;
export const MAX_FLOATING_BANNERS = 4;

/**
 * Tính thời gian còn lại (ms) của một banner khi người dùng di chuột hoặc chạm giữ để tạm dừng
 */
export function computeRemainingBannerMs(
  previousRemainingMs: number,
  startedAtMs: number,
  pausedAtMs: number
): number {
  const safePrev = Number.isFinite(previousRemainingMs) ? Math.max(0, previousRemainingMs) : 0;
  const elapsed = Math.max(0, pausedAtMs - startedAtMs);
  return Math.max(0, safePrev - elapsed);
}

/**
 * Chèn các banner mới nhất lên phía trên cùng của hàng đợi hiển thị (mới nhất nằm trên cùng),
 * chống trùng key và giới hạn số lượng hiển thị đồng thời để không che khuất màn hình.
 */
export function enqueueFloatingBanners(
  currentStack: StudentWebNotificationItem[],
  incomingUnread: StudentWebNotificationItem[],
  maxVisible: number = MAX_FLOATING_BANNERS
): StudentWebNotificationItem[] {
  if (incomingUnread.length === 0) return currentStack;

  const existingKeys = new Set(currentStack.map((item) => item.key));
  const sortedIncoming = [...incomingUnread]
    .filter((item) => !item.isRead && !existingKeys.has(item.key))
    .sort((a, b) => b.createdAt - a.createdAt);

  if (sortedIncoming.length === 0) return currentStack;

  const limit = Math.max(1, maxVisible);
  return [...sortedIncoming, ...currentStack].slice(0, limit);
}

/**
 * Ẩn một banner nổi khỏi màn hình theo key (không tác động tới trạng thái isRead)
 */
export function removeFloatingBannerByKey(
  currentStack: StudentWebNotificationItem[],
  targetKey: string
): StudentWebNotificationItem[] {
  return currentStack.filter((item) => item.key !== targetKey);
}

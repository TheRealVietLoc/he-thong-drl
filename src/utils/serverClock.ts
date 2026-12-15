import { useEffect, useState } from 'react';

let currentServerOffsetMs = 0;
let isSyncInFlight = false;
const offsetListeners = new Set<(offsetMs: number) => void>();

export function getServerOffsetMs(): number {
  return currentServerOffsetMs;
}

export function setServerOffsetMsForTest(offsetMs: number): void {
  currentServerOffsetMs = offsetMs;
  offsetListeners.forEach((listener) => listener(currentServerOffsetMs));
}

export function getServerNow(): Date {
  return new Date(Date.now() + currentServerOffsetMs);
}

/**
 * Đồng bộ độ lệch thời gian giữa máy chủ và thiết bị:
 * 1. Ưu tiên gọi GET /api/time ({ serverTime: number })
 * 2. Nếu môi trường dev không chạy serverless API thì fallback đọc HTTP Date header từ response
 */
export async function syncServerClockOffset(): Promise<number> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return currentServerOffsetMs;
  }
  if (isSyncInFlight) {
    return currentServerOffsetMs;
  }

  isSyncInFlight = true;
  try {
    const reqStartMs = Date.now();
    const response = await fetch(`/api/time?_t=${reqStartMs}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
      },
    });
    const reqEndMs = Date.now();
    const midpointClientMs = Math.round((reqStartMs + reqEndMs) / 2);

    let resolvedServerTimeMs: number | null = null;
    const contentType = response.headers.get('content-type') || '';

    if (response.ok && contentType.includes('application/json')) {
      const data = (await response.json().catch(() => null)) as { serverTime?: unknown } | null;
      if (
        data &&
        typeof data.serverTime === 'number' &&
        Number.isFinite(data.serverTime) &&
        data.serverTime > 0
      ) {
        resolvedServerTimeMs = data.serverTime;
      }
    }

    if (resolvedServerTimeMs === null) {
      const dateHeader = response.headers.get('date') || response.headers.get('Date');
      if (dateHeader) {
        const parsedHeaderMs = Date.parse(dateHeader);
        if (!Number.isNaN(parsedHeaderMs) && parsedHeaderMs > 0) {
          resolvedServerTimeMs = parsedHeaderMs;
        }
      }
    }

    if (resolvedServerTimeMs !== null) {
      currentServerOffsetMs = resolvedServerTimeMs - midpointClientMs;
      offsetListeners.forEach((listener) => listener(currentServerOffsetMs));
    }
  } catch {
    // Giữ nguyên độ lệch hiện tại nếu mất mạng tạm thời
  } finally {
    isSyncInFlight = false;
  }

  return currentServerOffsetMs;
}

let globalSyncInitialized = false;

function ensureGlobalServerClockSync(): void {
  if (globalSyncInitialized || typeof window === 'undefined') return;
  globalSyncInitialized = true;

  void syncServerClockOffset();

  const handleVisibilityOrFocus = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void syncServerClockOffset();
    }
  };

  window.addEventListener('focus', handleVisibilityOrFocus);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  }

  // Tự động đồng bộ lại định kỳ mỗi 5 phút
  window.setInterval(() => {
    void syncServerClockOffset();
  }, 5 * 60 * 1000);
}

/**
 * Hook đồng hồ thời gian thực từ máy chủ dùng chung cho cả Admin và Sinh viên.
 * Cập nhật mỗi giây (mặc định 1000ms) để tự động mở/đóng cổng và chuyển trạng thái sự kiện không cần F5.
 */
export function useServerClock(tickIntervalMs: number = 1000): Date {
  const [serverNow, setServerNow] = useState<Date>(() => getServerNow());

  useEffect(() => {
    ensureGlobalServerClockSync();
    setServerNow(getServerNow());

    const handleOffsetUpdate = () => {
      setServerNow(getServerNow());
    };
    offsetListeners.add(handleOffsetUpdate);

    const timer = window.setInterval(() => {
      setServerNow(getServerNow());
    }, tickIntervalMs);

    return () => {
      offsetListeners.delete(handleOffsetUpdate);
      window.clearInterval(timer);
    };
  }, [tickIntervalMs]);

  return serverNow;
}

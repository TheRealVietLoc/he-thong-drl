import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { formatDateVN, StudentWebNotificationItem } from '../../utils/logic';
import {
  BANNER_AUTO_HIDE_MS,
  computeRemainingBannerMs,
} from '../../utils/notificationBannerStack';

interface FloatingBannerItemProps {
  item: StudentWebNotificationItem;
  autoHideMs?: number;
  onHide: (key: string) => void;
}

const EXIT_ANIMATION_MS = 200;

const FloatingNotificationBannerItem: React.FC<FloatingBannerItemProps> = ({
  item,
  autoHideMs = BANNER_AUTO_HIDE_MS,
  onHide,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const remainingMsRef = useRef<number>(autoHideMs);
  const startedAtRef = useRef<number>(Date.now());
  const isPausedRef = useRef<boolean>(false);
  const isHoveredRef = useRef<boolean>(false);
  const isPressedRef = useRef<boolean>(false);
  const dismissedRef = useRef<boolean>(false);
  const timerIdRef = useRef<number | null>(null);
  const exitTimerIdRef = useRef<number | null>(null);

  const clearCountdownTimer = useCallback(() => {
    if (timerIdRef.current !== null) {
      window.clearTimeout(timerIdRef.current);
      timerIdRef.current = null;
    }
  }, []);

  const triggerDismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    clearCountdownTimer();
    setIsExiting(true);
    exitTimerIdRef.current = window.setTimeout(() => {
      onHide(item.key);
    }, EXIT_ANIMATION_MS);
  }, [clearCountdownTimer, item.key, onHide]);

  const startCountdown = useCallback(
    (durationMs: number) => {
      if (dismissedRef.current) return;
      clearCountdownTimer();
      if (durationMs <= 0) {
        triggerDismiss();
        return;
      }
      startedAtRef.current = Date.now();
      timerIdRef.current = window.setTimeout(() => {
        remainingMsRef.current = 0;
        triggerDismiss();
      }, durationMs);
    },
    [clearCountdownTimer, triggerDismiss]
  );

  const syncPauseState = useCallback(() => {
    if (dismissedRef.current) return;
    const shouldPause = isHoveredRef.current || isPressedRef.current;

    if (shouldPause && !isPausedRef.current) {
      isPausedRef.current = true;
      clearCountdownTimer();
      remainingMsRef.current = computeRemainingBannerMs(
        remainingMsRef.current,
        startedAtRef.current,
        Date.now()
      );
    } else if (!shouldPause && isPausedRef.current) {
      isPausedRef.current = false;
      startCountdown(remainingMsRef.current);
    }
  }, [clearCountdownTimer, startCountdown]);

  const handleMouseEnter = useCallback(() => {
    isHoveredRef.current = true;
    syncPauseState();
  }, [syncPauseState]);

  const handleMouseLeave = useCallback(() => {
    isHoveredRef.current = false;
    isPressedRef.current = false;
    syncPauseState();
  }, [syncPauseState]);

  const handlePressStart = useCallback(() => {
    isPressedRef.current = true;
    syncPauseState();
  }, [syncPauseState]);

  const handlePressEnd = useCallback(() => {
    isPressedRef.current = false;
    syncPauseState();
  }, [syncPauseState]);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      setIsVisible(true);
    });
    startCountdown(remainingMsRef.current);

    return () => {
      window.cancelAnimationFrame(rafId);
      clearCountdownTimer();
      if (exitTimerIdRef.current !== null) {
        window.clearTimeout(exitTimerIdRef.current);
        exitTimerIdRef.current = null;
      }
    };
  }, [clearCountdownTimer, startCountdown]);

  return (
    <div
      role="status"
      data-testid="floating-notification-banner"
      data-notification-key={item.key}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onTouchStart={handlePressStart}
      onTouchEnd={handlePressEnd}
      onTouchCancel={handlePressEnd}
      onPointerDown={handlePressStart}
      onPointerUp={handlePressEnd}
      onPointerCancel={handlePressEnd}
      className={`pointer-events-auto bg-[#FFFFFF] border border-[#FECACA] shadow-lg rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5 transition-all duration-200 ease-out ${
        isVisible && !isExiting
          ? 'opacity-100 translate-y-0 scale-100'
          : 'opacity-0 -translate-y-2 scale-[0.98]'
      }`}
    >
      <div className="w-7 h-7 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-center shrink-0 mt-0.5">
        <Bell className="w-3.5 h-3.5 text-[#DC2626]" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="text-xs font-bold text-[#1C1917] leading-snug">{item.title}</div>
          <span className="font-mono text-[10px] text-[#78716C] shrink-0 tabular-nums pt-0.5">
            {formatDateVN(item.createdAt, true)}
          </span>
        </div>
        <p className="text-xs text-[#78716C] mt-0.5 leading-snug">{item.body}</p>
      </div>

      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={triggerDismiss}
        aria-label={`Đóng thông báo ${item.title}`}
        className="w-6 h-6 -mr-1 -mt-0.5 rounded-lg hover:bg-[#FEE2E2] text-[#78716C] hover:text-[#DC2626] flex items-center justify-center transition-colors cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

interface StudentNotificationBannersProps {
  banners: StudentWebNotificationItem[];
  onDismissBanner: (key: string) => void;
}

export const StudentNotificationBanners: React.FC<StudentNotificationBannersProps> = ({
  banners,
  onDismissBanner,
}) => {
  if (banners.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Thông báo mới"
      aria-live="polite"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-lg flex flex-col gap-2 pointer-events-none"
    >
      {banners.map((item) => (
        <FloatingNotificationBannerItem
          key={item.key}
          item={item}
          onHide={onDismissBanner}
        />
      ))}
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  LayoutDashboard,
  LogOut,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AppealDoc, EventDoc, EventStatus, ParticipationDoc } from '../../types/models';
import {
  collectAppealNotificationCandidates,
  evaluateStudentEventAppealState,
} from '../../utils/appeals';
import {
  calculateApprovedPointsForSemester,
  evaluateEventRegistrationWindow,
  formatDateVN,
  formatPoints,
  formatUserFacingErrorMessage,
  getEffectiveEventPointsForParticipation,
  getEffectiveEventStatus,
  getParticipationResultSummary,
  loadStudentWebNotifications,
  markAllStudentWebNotificationsRead,
  removeDefaultPasswordReminderNotification,
  StudentWebNotificationItem,
  syncStudentWebNotifications,
  toDateObject,
} from '../../utils/logic';
import {
  GroupedEventListItem,
  groupEventsByGroupId,
} from '../../utils/multiSessionEvents';
import {
  enqueueFloatingBanners,
  removeFloatingBannerByKey,
} from '../../utils/notificationBannerStack';
import { useServerClock } from '../../utils/serverClock';
import {
  buildGroupedEventPointsSummary,
  partitionStudentEventCards,
  summarizeCardAppealBadge,
} from '../../utils/studentPortalView';
import { CameraCaptureModal, CapturedWatermarkPhoto } from './CameraCaptureModal';
import { StudentAppealModal, StudentAppealModalState } from './StudentAppealModal';
import { StudentEventDetailModal } from './StudentEventDetailModal';
import { StudentNotificationBanners } from './StudentNotificationBanners';
import { StudentPointsDetailModal } from './StudentPointsDetailModal';

type StudentTab = 'events' | 'points' | 'notifications' | 'profile';
type EventFilterStatus = 'all' | 'upcoming' | 'ended';

const EVENT_STATUS_LABELS: Record<EventStatus, { text: string; colorClass: string }> = {
  upcoming: { text: 'Sắp diễn ra', colorClass: 'text-[#B45309]' },
  ongoing: { text: 'Đang diễn ra', colorClass: 'text-[#15803D]' },
  reviewing: { text: 'Đang đối soát', colorClass: 'text-[#B45309]' },
  finalized: { text: 'Đã kết thúc', colorClass: 'text-[#78716C]' },
};

export const StudentPortal: React.FC = () => {
  const {
    currentUser,
    semesters,
    selectedSemesterId,
    setSelectedSemesterId,
    events,
    participations,
    appeals,
    setViewMode,
    registerForEvent,
    registerForEvents,
    submitStudentMilestonePhoto,
    submitStudentAppeal,
    changePasswordOnWeb,
    logout,
  } = useApp();
  const serverNow = useServerClock();

  const [activeTab, setActiveTab] = useState<StudentTab>('events');
  const [statusFilter, setStatusFilter] = useState<EventFilterStatus>('all');
  const [selectedEventGroupKey, setSelectedEventGroupKey] = useState<string | null>(null);
  const [selectedPointsGroupKey, setSelectedPointsGroupKey] = useState<string | null>(null);
  const [detailPhotoFeedback, setDetailPhotoFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [submittingPhoto, setSubmittingPhoto] = useState(false);

  // Camera & Lightbox & Appeal Modals
  const [cameraModalState, setCameraModalState] = useState<{
    eventId: string;
    eventTitle: string;
    milestone: 'checkin' | 'checkout';
  } | null>(null);
  const [previewPhotoModal, setPreviewPhotoModal] = useState<{
    url: string;
    title: string;
    timestamp: string;
  } | null>(null);
  const [appealModalState, setAppealModalState] = useState<StudentAppealModalState | null>(null);

  // Đổi mật khẩu trực tiếp trên web
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmNewPw, setShowConfirmNewPw] = useState(false);
  const [pwChanging, setPwChanging] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const studentCode = currentUser?.studentCode || '';

  const [webNotifications, setWebNotifications] = useState<StudentWebNotificationItem[]>(() =>
    loadStudentWebNotifications(studentCode)
  );
  const [floatingBanners, setFloatingBanners] = useState<StudentWebNotificationItem[]>([]);
  const shownBannerKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    shownBannerKeysRef.current = new Set();
    setFloatingBanners([]);
    setWebNotifications(loadStudentWebNotifications(studentCode));
  }, [studentCode]);

  const eventsById = useMemo(() => {
    const map: Record<string, EventDoc> = {};
    events.forEach((e) => {
      map[e.id] = e;
    });
    return map;
  }, [events]);

  const myParticipations = useMemo(
    () => participations.filter((p) => p.studentCode === studentCode),
    [participations, studentCode]
  );

  const myParticipationByEventId = useMemo(() => {
    const map: Record<string, ParticipationDoc> = {};
    myParticipations.forEach((p) => {
      map[p.eventId] = p;
    });
    return map;
  }, [myParticipations]);

  const myAppeals = useMemo(() => {
    return appeals
      .filter((a) => a.studentCode === studentCode && Boolean(myParticipationByEventId[a.eventId]))
      .sort((a, b) => {
        const da = toDateObject(a.createdAt)?.getTime() || 0;
        const db = toDateObject(b.createdAt)?.getTime() || 0;
        if (db !== da) return db - da;
        return b.attemptNumber - a.attemptNumber;
      });
  }, [appeals, studentCode, myParticipationByEventId]);

  const myAppealsByEventId = useMemo(() => {
    const map: Record<string, AppealDoc[]> = {};
    myAppeals.forEach((a) => {
      if (!map[a.eventId]) map[a.eventId] = [];
      map[a.eventId].push(a);
    });
    return map;
  }, [myAppeals]);

  const notifSyncBucket = Math.floor(serverNow.getTime() / 5000);

  useEffect(() => {
    if (!studentCode) return;
    setWebNotifications((prev) => {
      const existingKeys = new Set(prev.map((item) => item.key));
      const appealCandidates = collectAppealNotificationCandidates({
        appeals: myAppeals,
        eventsById,
        alreadyNotifiedKeys: existingKeys,
        now: serverNow,
      });
      const synced = syncStudentWebNotifications({
        studentCode,
        events,
        myParticipations,
        currentSemesterId: selectedSemesterId,
        existingItems: prev,
        now: serverNow,
        extraCandidates: appealCandidates,
      });
      if (synced.hasNewItems || synced.items !== prev) {
        return synced.items;
      }
      return prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    studentCode,
    events,
    eventsById,
    myParticipations,
    myAppeals,
    selectedSemesterId,
    notifSyncBucket,
  ]);

  const unreadNotifications = useMemo(
    () => webNotifications.filter((item) => !item.isRead),
    [webNotifications]
  );
  const hasUnreadNotifications = unreadNotifications.length > 0;

  useEffect(() => {
    if (!studentCode) return;

    const unreadKeySet = new Set(unreadNotifications.map((item) => item.key));
    const unseenUnread = unreadNotifications.filter(
      (item) => !shownBannerKeysRef.current.has(item.key)
    );

    if (unseenUnread.length > 0) {
      unseenUnread.forEach((item) => shownBannerKeysRef.current.add(item.key));
    }

    setFloatingBanners((prev) => {
      const stillUnread = prev.filter((item) => unreadKeySet.has(item.key));
      return enqueueFloatingBanners(stillUnread, unseenUnread);
    });
  }, [studentCode, unreadNotifications]);

  const handleDismissFloatingBanner = useCallback((targetKey: string) => {
    setFloatingBanners((prev) => removeFloatingBannerByKey(prev, targetKey));
  }, []);

  const handleMarkAllNotificationsRead = () => {
    if (!studentCode) return;
    setWebNotifications((prev) => markAllStudentWebNotificationsRead(studentCode, prev));
    setFloatingBanners([]);
  };

  useEffect(() => {
    if (activeTab === 'notifications' && hasUnreadNotifications && studentCode) {
      setWebNotifications((prev) => markAllStudentWebNotificationsRead(studentCode, prev));
      setFloatingBanners([]);
    }
  }, [activeTab, hasUnreadNotifications, studentCode]);

  const semesterEvents = useMemo(
    () => events.filter((e) => !selectedSemesterId || e.semesterId === selectedSemesterId),
    [events, selectedSemesterId]
  );

  // Toàn bộ sự kiện đã gom nhóm trong học kỳ (dùng để giữ modal chi tiết luôn sống theo state mới nhất)
  const allGroupedSemesterEvents = useMemo(
    () => groupEventsByGroupId(semesterEvents, serverNow),
    [semesterEvents, serverNow]
  );

  // Áp dụng bộ lọc trạng thái hiện có (Tất cả / Sắp diễn ra / Đã kết thúc)
  const filteredGroupedEvents = useMemo(() => {
    return allGroupedSemesterEvents.filter((item) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'upcoming') {
        return item.aggregatedStatus === 'upcoming' || item.aggregatedStatus === 'ongoing';
      }
      return item.aggregatedStatus === 'reviewing' || item.aggregatedStatus === 'finalized';
    });
  }, [allGroupedSemesterEvents, statusFilter]);

  // Chia thành 2 nhóm không bao giờ trùng lặp thẻ: ĐÃ ĐĂNG KÝ vs Chưa đăng ký
  const { registeredCards, unregisteredCards } = useMemo(
    () =>
      partitionStudentEventCards({
        groupedItems: filteredGroupedEvents,
        participationByEventId: myParticipationByEventId,
      }),
    [filteredGroupedEvents, myParticipationByEventId]
  );

  const selectedEventGroup = useMemo(
    () =>
      selectedEventGroupKey
        ? allGroupedSemesterEvents.find((g) => g.key === selectedEventGroupKey) || null
        : null,
    [allGroupedSemesterEvents, selectedEventGroupKey]
  );

  // Điểm rèn luyện gom theo sự kiện (danh sách ngoài chỉ hiện tên sự kiện)
  const totalApprovedPoints = useMemo(
    () =>
      calculateApprovedPointsForSemester(myParticipations, eventsById, selectedSemesterId),
    [myParticipations, eventsById, selectedSemesterId]
  );

  const groupedPointsItems = useMemo(
    () =>
      buildGroupedEventPointsSummary({
        participations: myParticipations,
        eventsById,
        semesterId: selectedSemesterId,
      }),
    [myParticipations, eventsById, selectedSemesterId]
  );

  const selectedPointsGroup = useMemo(
    () =>
      selectedPointsGroupKey
        ? groupedPointsItems.find((g) => g.key === selectedPointsGroupKey) || null
        : null,
    [groupedPointsItems, selectedPointsGroupKey]
  );

  if (!currentUser) return null;

  const currentSemesterName =
    semesters.find((s) => s.id === selectedSemesterId)?.name || 'Học kỳ hiện tại';

  const openSubmitAppealModal = (evt: EventDoc, attemptNumber: 1 | 2) => {
    const myPart = myParticipationByEventId[evt.id];
    if (!myPart) return;
    const appealEval = evaluateStudentEventAppealState({
      event: evt,
      participation: myPart,
      eventAppeals: myAppealsByEventId[evt.id] || [],
      now: serverNow,
    });
    setAppealModalState({
      mode: 'submit',
      event: evt,
      participation: myPart,
      attemptNumber,
      attempt1Appeal: appealEval.attempt1Appeal,
      deadline: appealEval.deadline,
    });
  };

  const openViewAppealModal = (evt: EventDoc, appeal: AppealDoc) => {
    const myPart = myParticipationByEventId[evt.id];
    if (!myPart) return;
    const appealEval = evaluateStudentEventAppealState({
      event: evt,
      participation: myPart,
      eventAppeals: myAppealsByEventId[evt.id] || [],
      now: serverNow,
    });
    setAppealModalState({
      mode: 'view',
      event: evt,
      participation: myPart,
      appeal,
      attempt1Appeal: appealEval.attempt1Appeal,
      canResubmitAttempt2: appealEval.actionState === 'can_submit_2',
      deadline: appealEval.deadline,
    });
  };

  const handleConfirmMilestonePhoto = async (
    eventId: string,
    milestone: 'checkin' | 'checkout',
    captured: CapturedWatermarkPhoto
  ) => {
    setDetailPhotoFeedback(null);
    setSubmittingPhoto(true);
    try {
      await submitStudentMilestonePhoto({
        eventId,
        milestone,
        blob: captured.blob,
        dataUrl: captured.dataUrl,
      });
      setDetailPhotoFeedback({
        type: 'success',
        text:
          milestone === 'checkin'
            ? 'Đã gửi ảnh Check-in (Chờ duyệt).'
            : 'Đã gửi ảnh Check-out (Chờ duyệt).',
      });
      setCameraModalState(null);
    } finally {
      setSubmittingPhoto(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (!currentPassword) {
      setPwError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 6) {
      setPwError('Mật khẩu mới phải có tối thiểu 6 ký tự.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('Xác nhận mật khẩu mới không khớp.');
      return;
    }

    setPwChanging(true);
    try {
      await changePasswordOnWeb(currentPassword, newPassword);
      if (studentCode) {
        setWebNotifications((prev) =>
          removeDefaultPasswordReminderNotification(studentCode, prev)
        );
      }
      setPwSuccess('Đổi mật khẩu thành công!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err: unknown) {
      setPwError(formatUserFacingErrorMessage(err));
    } finally {
      setPwChanging(false);
    }
  };

  // Render 1 thẻ tóm tắt duy nhất (Kiểu A) cho cả sự kiện 1 buổi và nhiều buổi
  const renderEventSummaryCard = (item: GroupedEventListItem, isRegisteredCard: boolean) => {
    const primaryEvt = item.primaryEvent;
    const regWindow = evaluateEventRegistrationWindow(primaryEvt, serverNow);
    const statusMeta = EVENT_STATUS_LABELS[item.aggregatedStatus];
    const registeredCount = item.sessions.filter((s) =>
      Boolean(myParticipationByEventId[s.id])
    ).length;

    const singlePart = !item.isMultiSession
      ? myParticipationByEventId[primaryEvt.id]
      : undefined;

    const pointsLabel = item.isMultiSession
      ? `+${formatPoints(primaryEvt.points)} điểm/buổi`
      : `+${formatPoints(getEffectiveEventPointsForParticipation(singlePart, primaryEvt.points))} điểm`;

    // Trạng thái hiển thị ở dòng metadata
    const primaryStatusText =
      !isRegisteredCard && item.aggregatedStatus === 'upcoming' && regWindow.isOpen
        ? 'Đang mở đăng ký'
        : statusMeta.text;
    const primaryStatusColor =
      !isRegisteredCard && item.aggregatedStatus === 'upcoming' && regWindow.isOpen
        ? 'text-[#15803D]'
        : statusMeta.colorClass;

    // 1 dòng tóm tắt trạng thái gọn ở chân thẻ
    let summaryIcon: React.ReactNode = <Calendar className="w-4 h-4 text-[#9A3412] shrink-0" />;
    let summaryLabel = 'Chưa đăng ký';
    let summaryTone = 'text-[#9A3412] font-medium';

    if (item.isMultiSession) {
      if (registeredCount > 0) {
        summaryIcon = <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />;
        summaryLabel = `Đã đăng ký ${registeredCount}/${item.sessions.length} buổi`;
        summaryTone = 'text-[#15803D] font-semibold';
      } else if (
        item.aggregatedStatus === 'finalized' ||
        item.aggregatedStatus === 'reviewing'
      ) {
        summaryIcon = <XCircle className="w-4 h-4 text-[#A8A29E] shrink-0" />;
        summaryLabel = 'Không tham gia';
        summaryTone = 'text-[#78716C] font-medium';
      }
    } else if (singlePart) {
      const partSummary = getParticipationResultSummary(singlePart, primaryEvt.points);
      if (partSummary.earnedPoints > 0) {
        summaryIcon = <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />;
        summaryLabel = `${partSummary.resultLabel} · +${formatPoints(partSummary.earnedPoints)} điểm`;
        summaryTone = 'text-[#15803D] font-semibold';
      } else if (
        singlePart.checkInStatus === 'pending_review' ||
        singlePart.checkOutStatus === 'pending_review' ||
        singlePart.status === 'pending_review'
      ) {
        summaryIcon = <Clock className="w-4 h-4 text-[#B45309] shrink-0" />;
        summaryLabel = 'Chờ duyệt ảnh';
        summaryTone = 'text-[#B45309] font-semibold';
      } else if (
        singlePart.checkInStatus === 'rejected' ||
        singlePart.checkOutStatus === 'rejected'
      ) {
        summaryIcon = <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />;
        summaryLabel = 'Ảnh bị từ chối';
        summaryTone = 'text-[#DC2626] font-semibold';
      } else if (getEffectiveEventStatus(primaryEvt, serverNow) === 'finalized') {
        summaryIcon = <XCircle className="w-4 h-4 text-[#A8A29E] shrink-0" />;
        summaryLabel = 'Vắng';
        summaryTone = 'text-[#78716C] font-medium';
      } else {
        summaryIcon = <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />;
        summaryLabel = 'Đã đăng ký';
        summaryTone = 'text-[#15803D] font-semibold';
      }
    } else if (
      item.aggregatedStatus === 'finalized' ||
      item.aggregatedStatus === 'reviewing'
    ) {
      summaryIcon = <XCircle className="w-4 h-4 text-[#A8A29E] shrink-0" />;
      summaryLabel = 'Không tham gia';
      summaryTone = 'text-[#78716C] font-medium';
    }

    const appealBadge = isRegisteredCard
      ? summarizeCardAppealBadge({
          sessions: item.sessions,
          participationByEventId: myParticipationByEventId,
          appealsByEventId: myAppealsByEventId,
          now: serverNow,
        })
      : null;

    const appealBadgeClass =
      appealBadge?.tone === 'amber'
        ? 'bg-[#FEF3C7] text-[#B45309]'
        : appealBadge?.tone === 'green'
        ? 'bg-[#DCFCE7] text-[#15803D]'
        : 'bg-[#FEF2F2] text-[#DC2626]';

    return (
      <button
        key={item.key}
        type="button"
        onClick={() => {
          setDetailPhotoFeedback(null);
          setSelectedEventGroupKey(item.key);
        }}
        className={`w-full h-full text-left bg-[#FFFFFF] hover:bg-[#FAF7F5]/75 rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer flex flex-col justify-between gap-3.5 border shadow-xs ${
          isRegisteredCard ? 'border-[#FECACA]' : 'border-[#EFE6E0]'
        }`}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[15px] font-bold text-[#1C1917] leading-snug line-clamp-2">
              {item.displayTitle}
            </h3>
            <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-[#15803D] shrink-0 whitespace-nowrap">
              {pointsLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#78716C]">
            {item.isMultiSession && (
              <>
                <span className="font-semibold text-[#9A3412]">
                  {item.sessions.length} buổi
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-mono tabular-nums">
              {formatDateVN(primaryEvt.eventDate, !item.isMultiSession)}
            </span>
            <span aria-hidden="true">·</span>
            <span className={`font-semibold ${primaryStatusColor}`}>
              {primaryStatusText}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-[#EFE6E0] flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {summaryIcon}
              <span className={`truncate ${summaryTone}`}>{summaryLabel}</span>
            </div>
            {appealBadge && (
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 whitespace-nowrap ${appealBadgeClass}`}
              >
                {appealBadge.label}
              </span>
            )}
          </div>
          <ChevronRight className="w-4 h-4 text-[#A8A29E] shrink-0" />
        </div>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#FAF7F5] pb-24 flex flex-col">
      {/* Sticky Top App Bar */}
      <header className="sticky top-0 z-30 h-14 bg-scarlet-header text-white shadow-sm px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-white/95 p-1 flex items-center justify-center shrink-0 shadow-xs">
            <img
              src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
              alt="Logo Học viện Kỹ thuật mật mã"
              className="w-full h-full object-contain"
            />
          </div>
          <span className="text-sm font-bold text-white tracking-tight truncate whitespace-nowrap">
            Hệ thống sự kiện - KMA
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={() => setViewMode('admin')}
              className="min-h-[36px] px-3 py-1.5 btn-header-glass text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Quay lại Admin</span>
            </button>
          )}
          <span className="font-mono text-xs font-semibold text-white hidden sm:inline whitespace-nowrap">
            {currentUser.studentCode}
          </span>
        </div>
      </header>

      {/* Banner thông báo nổi tự ẩn sau 5 giây (Ý tưởng C - không đánh dấu đã đọc, không điều hướng) */}
      {activeTab !== 'notifications' && (
        <StudentNotificationBanners
          banners={floatingBanners}
          onDismissBanner={handleDismissFloatingBanner}
        />
      )}

      {/* Main Content Container (Responsive Mobile / Tablet / Laptop) */}
      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 pt-5 flex-1">
        {/* TAB 1: SỰ KIỆN */}
        {activeTab === 'events' && (
          <div className="space-y-6">
            {/* Bộ lọc Học kỳ & Trạng thái */}
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-6">
                <label
                  htmlFor="student-semester-select"
                  className="block text-xs font-semibold text-[#78716C] mb-1.5"
                >
                  Học kỳ
                </label>
                <select
                  id="student-semester-select"
                  value={selectedSemesterId}
                  onChange={(e) => setSelectedSemesterId(e.target.value)}
                  className="w-full h-11 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                >
                  {semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.isCurrent ? '(Học kỳ hiện tại)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-6">
                <div
                  role="group"
                  aria-label="Bộ lọc trạng thái sự kiện"
                  className="grid grid-cols-3 gap-1 p-1 bg-[#F5EFEA] border border-[#EFE6E0] rounded-xl"
                >
                  {(
                    [
                      { id: 'all', label: 'Tất cả' },
                      { id: 'upcoming', label: 'Sắp diễn ra' },
                      { id: 'ended', label: 'Đã kết thúc' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        statusFilter === tab.id
                          ? 'bg-[#DC2626] text-white shadow-xs'
                          : 'text-[#57534E] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Khu vực ĐÃ ĐĂNG KÝ (Mỗi sự kiện đúng 1 thẻ duy nhất, không lặp lại bên dưới) */}
            {registeredCards.length > 0 && (
              <section aria-label="Đã đăng ký" className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-bold tracking-wide text-[#9A3412]">
                    ĐÃ ĐĂNG KÝ ({registeredCards.length})
                  </h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                  {registeredCards.map((item) => renderEventSummaryCard(item, true))}
                </div>
              </section>
            )}

            {/* Danh sách các sự kiện chưa đăng ký */}
            {registeredCards.length === 0 && unregisteredCards.length === 0 ? (
              <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-10 text-center">
                <Calendar className="w-8 h-8 text-[#78716C] mx-auto mb-2" />
                <p className="text-sm font-semibold text-[#1C1917]">
                  Không có sự kiện nào phù hợp
                </p>
              </div>
            ) : (
              unregisteredCards.length > 0 && (
                <section aria-label="Danh sách sự kiện" className="space-y-3">
                  {registeredCards.length > 0 && (
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-xs font-bold tracking-wide text-[#78716C]">
                        SỰ KIỆN KHÁC ({unregisteredCards.length})
                      </h2>
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                    {unregisteredCards.map((item) => renderEventSummaryCard(item, false))}
                  </div>
                </section>
              )
            )}
          </div>
        )}

        {/* TAB 2: ĐIỂM RÈN LUYỆN (Bên ngoài chỉ hiển thị tên sự kiện, bấm Chi tiết để xem điểm từng buổi) */}
        {activeTab === 'points' && (
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-4">
              <label
                htmlFor="points-semester-select"
                className="block text-xs font-semibold text-[#78716C] mb-1.5"
              >
                Học kỳ tra cứu
              </label>
              <select
                id="points-semester-select"
                value={selectedSemesterId}
                onChange={(e) => setSelectedSemesterId(e.target.value)}
                className="w-full h-11 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
              >
                {semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.isCurrent ? '(Học kỳ hiện tại)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="bg-scarlet-header text-white rounded-2xl p-6 shadow-xs">
              <div className="text-xs font-medium text-white/90">
                Tổng điểm rèn luyện sự kiện ({currentSemesterName})
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-4xl font-bold tabular-nums tracking-tight">
                  {formatPoints(totalApprovedPoints)}
                </span>
                <span className="text-sm text-white/90 font-medium">điểm được duyệt</span>
              </div>
              <div className="mt-3 pt-3 border-t border-white/20 flex items-center justify-between text-xs text-white/90">
                <span>Số sự kiện đã ghi nhận điểm</span>
                <span className="tabular-nums font-bold text-white">
                  {groupedPointsItems.length} sự kiện
                </span>
              </div>
            </div>

            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#EFE6E0] flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#1C1917]">
                  Danh sách sự kiện ghi nhận điểm
                </h2>
                <span className="text-xs text-[#78716C] tabular-nums">
                  {groupedPointsItems.length} sự kiện
                </span>
              </div>

              {groupedPointsItems.length === 0 ? (
                <div className="p-10 text-center">
                  <Award className="w-8 h-8 text-[#78716C] mx-auto mb-2" />
                  <p className="text-sm font-semibold text-[#1C1917]">
                    Chưa có điểm sự kiện nào trong học kỳ này
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#EFE6E0]">
                  {groupedPointsItems.map((groupItem) => (
                    <button
                      key={groupItem.key}
                      type="button"
                      onClick={() => setSelectedPointsGroupKey(groupItem.key)}
                      className="w-full min-h-[56px] text-left px-4 sm:px-5 py-3.5 hover:bg-[#FAF7F5] transition-colors flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <span className="text-sm font-semibold text-[#1C1917] leading-snug">
                        {groupItem.displayTitle}
                      </span>
                      <span className="text-xs font-semibold text-[#DC2626] inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap">
                        <span>Chi tiết</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: THÔNG BÁO (CHỈ ĐỂ ĐỌC — TUYỆT ĐỐI KHÔNG ĐIỀU HƯỚNG) */}
        {activeTab === 'notifications' && (
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#EFE6E0] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#DC2626]" />
                  <h2 className="text-sm font-bold text-[#1C1917]">Thông báo</h2>
                </div>
                {hasUnreadNotifications && (
                  <button
                    type="button"
                    onClick={handleMarkAllNotificationsRead}
                    className="min-h-[34px] px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-lg transition-colors cursor-pointer"
                  >
                    Đã đọc
                  </button>
                )}
              </div>

              {webNotifications.length === 0 ? (
                <div className="p-10 text-center">
                  <Bell className="w-8 h-8 text-[#78716C] mx-auto mb-2" />
                  <p className="text-sm font-semibold text-[#1C1917]">Chưa có thông báo</p>
                </div>
              ) : (
                <ul className="divide-y divide-[#EFE6E0]">
                  {webNotifications.map((item) => (
                    <li key={item.key} className="px-4 sm:px-5 py-3.5 bg-[#FFFFFF]">
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-sm font-semibold text-[#1C1917] leading-snug">
                          {item.title}
                        </div>
                        <span className="font-mono text-[11px] text-[#78716C] shrink-0 tabular-nums">
                          {formatDateVN(item.createdAt, true)}
                        </span>
                      </div>
                      <p className="text-xs text-[#78716C] mt-1 leading-snug">{item.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: CÁ NHÂN */}
        {activeTab === 'profile' && (
          <div className="max-w-2xl mx-auto space-y-4">
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5">
              <div className="flex items-center gap-3.5 pb-4 border-b border-[#EFE6E0]">
                <div className="w-12 h-12 rounded-2xl bg-[#DC2626] text-white flex items-center justify-center font-bold text-base shrink-0">
                  {currentUser.fullName.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-[#1C1917] truncate">
                    {currentUser.fullName}
                  </h2>
                  <p className="text-xs font-mono text-[#78716C] truncate">
                    {currentUser.email}
                  </p>
                </div>
              </div>

              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between py-1.5 border-b border-[#EFE6E0]">
                  <dt className="text-[#78716C] text-xs">Họ và tên</dt>
                  <dd className="font-semibold text-[#1C1917]">{currentUser.fullName}</dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-[#EFE6E0]">
                  <dt className="text-[#78716C] text-xs">Mã sinh viên</dt>
                  <dd className="font-mono font-bold text-[#1C1917]">
                    {currentUser.studentCode}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-[#EFE6E0]">
                  <dt className="text-[#78716C] text-xs">Lớp quản lý</dt>
                  <dd className="font-mono font-semibold text-[#1C1917]">
                    {currentUser.className}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1">
                  <dt className="text-[#78716C] text-xs">Vai trò hệ thống</dt>
                  <dd className="font-medium text-[#1C1917]">
                    {currentUser.role === 'admin' ? 'Quản trị viên (Admin)' : 'Sinh viên'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#78716C]" />
                <h3 className="text-sm font-bold text-[#1C1917]">Đổi mật khẩu</h3>
              </div>

              {pwError && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3 flex items-start gap-2 text-[#DC2626] text-xs"
                >
                  <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <span>{pwError}</span>
                </div>
              )}

              {pwSuccess && (
                <div
                  role="status"
                  className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl p-3 flex items-start gap-2 text-[#15803D] text-xs font-medium"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                  <span>{pwSuccess}</span>
                </div>
              )}

              <form onSubmit={handleChangePasswordSubmit} noValidate className="space-y-3.5">
                <div>
                  <label
                    htmlFor="profile-current-pw"
                    className="block text-xs font-semibold text-[#1C1917] mb-1"
                  >
                    Mật khẩu hiện tại <span className="text-[#DC2626]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="profile-current-pw"
                      type={showCurrentPw ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        setPwError(null);
                      }}
                      placeholder="Nhập mật khẩu hiện tại"
                      className="w-full h-11 pl-3.5 pr-11 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw((prev) => !prev)}
                      aria-label={
                        showCurrentPw ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'
                      }
                      className="min-h-[44px] min-w-[44px] absolute right-0 top-0 flex items-center justify-center text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      {showCurrentPw ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="profile-new-pw"
                    className="block text-xs font-semibold text-[#1C1917] mb-1"
                  >
                    Mật khẩu mới (tối thiểu 6 ký tự) <span className="text-[#DC2626]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="profile-new-pw"
                      type={showNewPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        setPwError(null);
                      }}
                      placeholder="Nhập mật khẩu mới"
                      className="w-full h-11 pl-3.5 pr-11 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw((prev) => !prev)}
                      aria-label={showNewPw ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                      className="min-h-[44px] min-w-[44px] absolute right-0 top-0 flex items-center justify-center text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="profile-confirm-new-pw"
                    className="block text-xs font-semibold text-[#1C1917] mb-1"
                  >
                    Xác nhận mật khẩu mới <span className="text-[#DC2626]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="profile-confirm-new-pw"
                      type={showConfirmNewPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmNewPassword}
                      onChange={(e) => {
                        setConfirmNewPassword(e.target.value);
                        setPwError(null);
                      }}
                      placeholder="Nhập lại mật khẩu mới"
                      className="w-full h-11 pl-3.5 pr-11 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPw((prev) => !prev)}
                      aria-label={
                        showConfirmNewPw
                          ? 'Ẩn xác nhận mật khẩu mới'
                          : 'Hiện xác nhận mật khẩu mới'
                      }
                      className="min-h-[44px] min-w-[44px] absolute right-0 top-0 flex items-center justify-center text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      {showConfirmNewPw ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={pwChanging}
                  className="w-full min-h-[46px] px-4 py-2.5 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{pwChanging ? 'Đang cập nhật...' : 'Cập nhật mật khẩu'}</span>
                </button>
              </form>
            </div>

            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5">
              <button
                type="button"
                onClick={logout}
                className="w-full min-h-[46px] px-4 py-2.5 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Chi tiết Sự kiện thống nhất (Đăng ký / Điểm danh / Phúc khảo gói gọn bên trong) */}
      {selectedEventGroup && (
        <StudentEventDetailModal
          item={selectedEventGroup}
          studentCode={currentUser.studentCode}
          serverNow={serverNow}
          myParticipationByEventId={myParticipationByEventId}
          myAppealsByEventId={myAppealsByEventId}
          externalSuccessMessage={
            detailPhotoFeedback?.type === 'success' ? detailPhotoFeedback.text : null
          }
          externalErrorMessage={
            detailPhotoFeedback?.type === 'error' ? detailPhotoFeedback.text : null
          }
          onClearExternalFeedback={() => setDetailPhotoFeedback(null)}
          onClose={() => {
            setDetailPhotoFeedback(null);
            setSelectedEventGroupKey(null);
          }}
          onRegisterSingle={registerForEvent}
          onRegisterMultiple={registerForEvents}
          onOpenCamera={(params) => setCameraModalState(params)}
          onPreviewPhoto={(params) => setPreviewPhotoModal(params)}
          onOpenSubmitAppeal={openSubmitAppealModal}
          onOpenViewAppeal={openViewAppealModal}
        />
      )}

      {/* Chi tiết Điểm rèn luyện từng buổi của sự kiện */}
      {selectedPointsGroup && (
        <StudentPointsDetailModal
          item={selectedPointsGroup}
          onClose={() => setSelectedPointsGroupKey(null)}
        />
      )}

      {/* Modal Phúc khảo (Gửi mới / Xem chi tiết đơn) */}
      {appealModalState && (
        <StudentAppealModal
          modalState={appealModalState}
          onClose={() => setAppealModalState(null)}
          onSubmitAppeal={submitStudentAppeal}
          onSwitchToAttempt2={
            appealModalState.canResubmitAttempt2
              ? () =>
                  setAppealModalState((prev) =>
                    prev
                      ? {
                          ...prev,
                          mode: 'submit',
                          attemptNumber: 2,
                        }
                      : null
                  )
              : undefined
          }
        />
      )}

      {/* Modal Chụp ảnh Camera trực tiếp với Watermark */}
      {cameraModalState && (
        <CameraCaptureModal
          isOpen={true}
          onClose={() => setCameraModalState(null)}
          studentName={currentUser.fullName}
          studentCode={currentUser.studentCode}
          eventTitle={cameraModalState.eventTitle}
          milestone={cameraModalState.milestone}
          isSubmitting={submittingPhoto}
          onConfirmSubmit={(captured) =>
            handleConfirmMilestonePhoto(
              cameraModalState.eventId,
              cameraModalState.milestone,
              captured
            )
          }
        />
      )}

      {/* Lightbox xem ảnh đã nộp */}
      {previewPhotoModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-white">
              <div>
                <h3 className="text-sm font-bold">{previewPhotoModal.title}</h3>
                <p className="text-xs text-slate-400 font-mono">
                  Ghi nhận lúc: {previewPhotoModal.timestamp}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhotoModal(null)}
                aria-label="Đóng ảnh xem trước"
                className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 bg-black flex items-center justify-center">
              <img
                src={previewPhotoModal.url}
                alt={previewPhotoModal.title}
                className="max-h-[75vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Navigation */}
      <nav
        aria-label="Điều hướng phân hệ sinh viên"
        className="fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#FFFFFF] border-t border-[#EFE6E0]"
      >
        <div className="max-w-xl mx-auto h-full grid grid-cols-4">
          <button
            type="button"
            onClick={() => setActiveTab('events')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              activeTab === 'events'
                ? 'text-[#DC2626] font-bold'
                : 'text-[#78716C] hover:text-[#DC2626] font-medium'
            }`}
          >
            {activeTab === 'events' && (
              <span className="absolute top-0 inset-x-5 h-0.5 bg-[#DC2626] rounded-b-full" />
            )}
            <Calendar className="w-5 h-5" />
            <span className="text-[11px] mt-1 whitespace-nowrap">Sự kiện</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('points')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              activeTab === 'points'
                ? 'text-[#DC2626] font-bold'
                : 'text-[#78716C] hover:text-[#DC2626] font-medium'
            }`}
          >
            {activeTab === 'points' && (
              <span className="absolute top-0 inset-x-5 h-0.5 bg-[#DC2626] rounded-b-full" />
            )}
            <Award className="w-5 h-5" />
            <span className="text-[11px] mt-1 whitespace-nowrap">Điểm rèn luyện</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('notifications')}
            aria-label="Thông báo"
            className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              activeTab === 'notifications'
                ? 'text-[#DC2626] font-bold'
                : 'text-[#78716C] hover:text-[#DC2626] font-medium'
            }`}
          >
            {activeTab === 'notifications' && (
              <span className="absolute top-0 inset-x-5 h-0.5 bg-[#DC2626] rounded-b-full" />
            )}
            <span className="relative inline-flex">
              <Bell className="w-5 h-5" />
              {hasUnreadNotifications && (
                <span
                  aria-label="Có thông báo chưa đọc"
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#DC2626] ring-2 ring-[#FFFFFF]"
                />
              )}
            </span>
            <span className="text-[11px] mt-1 whitespace-nowrap">Thông báo</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
              activeTab === 'profile'
                ? 'text-[#DC2626] font-bold'
                : 'text-[#78716C] hover:text-[#DC2626] font-medium'
            }`}
          >
            {activeTab === 'profile' && (
              <span className="absolute top-0 inset-x-5 h-0.5 bg-[#DC2626] rounded-b-full" />
            )}
            <User className="w-5 h-5" />
            <span className="text-[11px] mt-1 whitespace-nowrap">Cá nhân</span>
          </button>
        </div>
      </nav>
    </div>
  );
};

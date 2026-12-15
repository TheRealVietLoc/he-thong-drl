import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { AppealDoc, EventDoc, EventStatus, ParticipationDoc } from '../../types/models';
import {
  evaluateStudentEventAppealState,
  formatShortDeadlineVN,
  getShortAttendanceLevelLabel,
} from '../../utils/appeals';
import {
  evaluateCheckInWindow,
  evaluateCheckOutWindow,
  evaluateEventRegistrationWindow,
  formatDateVN,
  formatPoints,
  formatUserFacingErrorMessage,
  getEffectiveEventPointsForParticipation,
  getEffectiveEventStatus,
  getOptimizedCloudinaryThumbnailUrl,
  getParticipationResultSummary,
} from '../../utils/logic';
import {
  getSessionDisplayLabel,
  GroupedEventListItem,
} from '../../utils/multiSessionEvents';

const EVENT_STATUS_LABELS: Record<EventStatus, { text: string; colorClass: string }> = {
  upcoming: { text: 'Sắp diễn ra', colorClass: 'text-[#B45309]' },
  ongoing: { text: 'Đang diễn ra', colorClass: 'text-[#15803D]' },
  reviewing: { text: 'Đang đối soát', colorClass: 'text-[#B45309]' },
  finalized: { text: 'Đã kết thúc', colorClass: 'text-[#78716C]' },
};

interface StudentEventDetailModalProps {
  item: GroupedEventListItem;
  studentCode: string;
  serverNow: Date;
  myParticipationByEventId: Record<string, ParticipationDoc>;
  myAppealsByEventId: Record<string, AppealDoc[]>;
  externalSuccessMessage: string | null;
  externalErrorMessage: string | null;
  onClearExternalFeedback: () => void;
  onClose: () => void;
  onRegisterSingle: (eventId: string) => Promise<void>;
  onRegisterMultiple: (eventIds: string[]) => Promise<{ registeredCount: number }>;
  onOpenCamera: (params: {
    eventId: string;
    eventTitle: string;
    milestone: 'checkin' | 'checkout';
  }) => void;
  onPreviewPhoto: (params: { url: string; title: string; timestamp: string }) => void;
  onOpenSubmitAppeal: (event: EventDoc, attemptNumber: 1 | 2) => void;
  onOpenViewAppeal: (event: EventDoc, appeal: AppealDoc) => void;
}

export const StudentEventDetailModal: React.FC<StudentEventDetailModalProps> = ({
  item,
  studentCode,
  serverNow,
  myParticipationByEventId,
  myAppealsByEventId,
  externalSuccessMessage,
  externalErrorMessage,
  onClearExternalFeedback,
  onClose,
  onRegisterSingle,
  onRegisterMultiple,
  onOpenCamera,
  onPreviewPhoto,
  onOpenSubmitAppeal,
  onOpenViewAppeal,
}) => {
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [submittingReg, setSubmittingReg] = useState(false);
  const [localFeedback, setLocalFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [expandedAttendanceId, setExpandedAttendanceId] = useState<string | null>(() => {
    if (!item.isMultiSession) {
      const evt = item.primaryEvent;
      const isReg = Boolean(myParticipationByEventId[evt.id]);
      const eff = getEffectiveEventStatus(evt, serverNow);
      return isReg && eff !== 'finalized' ? evt.id : null;
    }
    return null;
  });

  useEffect(() => {
    setSelectedSessionIds([]);
    setLocalFeedback(null);
    if (!item.isMultiSession) {
      const evt = item.primaryEvent;
      const isReg = Boolean(myParticipationByEventId[evt.id]);
      const eff = getEffectiveEventStatus(evt, serverNow);
      setExpandedAttendanceId(isReg && eff !== 'finalized' ? evt.id : null);
    } else {
      setExpandedAttendanceId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.key]);

  const primaryEvt = item.primaryEvent;
  const regWindow = evaluateEventRegistrationWindow(primaryEvt, serverNow);
  const statusMeta = EVENT_STATUS_LABELS[item.aggregatedStatus];

  const registeredCount = item.sessions.filter((s) =>
    Boolean(myParticipationByEventId[s.id])
  ).length;
  const unregisteredSessions = item.sessions.filter(
    (s) => !myParticipationByEventId[s.id]
  );
  const validSelectedIds = selectedSessionIds.filter((id) =>
    unregisteredSessions.some((s) => s.id === id)
  );

  const displayError = localFeedback?.type === 'error' ? localFeedback.text : externalErrorMessage;
  const displaySuccess =
    localFeedback?.type === 'success' ? localFeedback.text : externalSuccessMessage;

  const handleToggleSessionSelection = (sessionId: string) => {
    if (myParticipationByEventId[sessionId]) return;
    setLocalFeedback(null);
    onClearExternalFeedback();
    setSelectedSessionIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId]
    );
  };

  const handleRegisterSingleClick = async () => {
    setLocalFeedback(null);
    onClearExternalFeedback();
    setSubmittingReg(true);
    try {
      await onRegisterSingle(primaryEvt.id);
      setLocalFeedback({ type: 'success', text: 'Đã đăng ký tham gia.' });
      setExpandedAttendanceId(primaryEvt.id);
    } catch (err: unknown) {
      setLocalFeedback({ type: 'error', text: formatUserFacingErrorMessage(err) });
    } finally {
      setSubmittingReg(false);
    }
  };

  const handleRegisterSelectedSessions = async () => {
    if (validSelectedIds.length === 0) return;
    setLocalFeedback(null);
    onClearExternalFeedback();
    setSubmittingReg(true);
    try {
      const { registeredCount: added } = await onRegisterMultiple(validSelectedIds);
      setSelectedSessionIds([]);
      setLocalFeedback({
        type: 'success',
        text: added > 0 ? `Đã đăng ký ${added} buổi.` : 'Đã đăng ký.',
      });
    } catch (err: unknown) {
      setLocalFeedback({ type: 'error', text: formatUserFacingErrorMessage(err) });
    } finally {
      setSubmittingReg(false);
    }
  };

  const renderMilestoneStatusText = (status: string) => {
    if (status === 'approved') {
      return <span className="text-[11px] font-bold text-[#15803D]">Đã duyệt</span>;
    }
    if (status === 'pending_review') {
      return <span className="text-[11px] font-bold text-[#B45309]">Chờ duyệt</span>;
    }
    if (status === 'rejected') {
      return <span className="text-[11px] font-bold text-[#DC2626]">Bị từ chối</span>;
    }
    return <span className="text-[11px] font-medium text-[#78716C]">Chưa chụp</span>;
  };

  const getSessionStatusDisplay = (evt: EventDoc, myPart: ParticipationDoc) => {
    const summary = getParticipationResultSummary(myPart, evt.points);
    const effStatus = getEffectiveEventStatus(evt, serverNow);

    if (summary.earnedPoints > 0) {
      const shortLevel = getShortAttendanceLevelLabel(
        summary.attendanceLevel,
        summary.earnedPoints
      );
      return {
        label: shortLevel === 'Đủ buổi' ? 'Tham gia đủ' : 'Tham gia một nửa',
        pointsText: `+${formatPoints(summary.earnedPoints)} điểm`,
        toneClass: 'text-[#15803D]',
      };
    }

    const hasPending =
      myPart.checkInStatus === 'pending_review' ||
      myPart.checkOutStatus === 'pending_review' ||
      myPart.status === 'pending_review';
    if (hasPending) {
      return {
        label: 'Chờ duyệt',
        pointsText: '0 điểm',
        toneClass: 'text-[#B45309]',
      };
    }

    if (myPart.checkInStatus === 'rejected' || myPart.checkOutStatus === 'rejected') {
      return {
        label: 'Ảnh bị từ chối',
        pointsText: '0 điểm',
        toneClass: 'text-[#DC2626]',
      };
    }

    if (effStatus === 'finalized') {
      return {
        label: 'Vắng',
        pointsText: '0 điểm',
        toneClass: 'text-[#78716C]',
      };
    }

    return {
      label: 'Đã đăng ký',
      pointsText: `+${formatPoints(getEffectiveEventPointsForParticipation(myPart, evt.points))} điểm`,
      toneClass: 'text-[#15803D]',
    };
  };

  const renderAttendanceControls = (evt: EventDoc, myPart: ParticipationDoc) => {
    const ciWindow = evaluateCheckInWindow(evt, serverNow);
    const coWindow = evaluateCheckOutWindow(evt, serverNow);
    const ciStatus = myPart.checkInStatus || (myPart.checkInAt ? 'pending_review' : 'none');
    const coStatus = myPart.checkOutStatus || (myPart.checkOutAt ? 'pending_review' : 'none');

    const milestones: Array<{
      key: 'checkin' | 'checkout';
      label: string;
      status: string;
      windowState: ReturnType<typeof evaluateCheckInWindow>;
      photoUrl: string | null | undefined;
      at: ParticipationDoc['checkInAt'];
    }> = [
      {
        key: 'checkin',
        label: 'Check-in',
        status: ciStatus,
        windowState: ciWindow,
        photoUrl: myPart.checkInPhotoUrl,
        at: myPart.checkInAt,
      },
      {
        key: 'checkout',
        label: 'Check-out',
        status: coStatus,
        windowState: coWindow,
        photoUrl: myPart.checkOutPhotoUrl,
        at: myPart.checkOutAt,
      },
    ];

    return (
      <div className="pt-3 border-t border-[#EFE6E0] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {milestones.map((m) => (
          <div
            key={m.key}
            className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3 flex flex-col justify-between gap-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#1C1917]">{m.label}</span>
                  <span aria-hidden="true" className="text-[#D6D3D1]">
                    ·
                  </span>
                  {renderMilestoneStatusText(m.status)}
                </div>
                <div className="mt-1 text-[11px] text-[#78716C]">
                  <span
                    className={
                      m.windowState.isOpen
                        ? 'font-semibold text-[#15803D]'
                        : 'font-medium text-[#78716C]'
                    }
                  >
                    {m.windowState.label}
                  </span>
                  {m.windowState.detail && (
                    <span className="block font-mono text-[10px] mt-0.5">
                      {m.windowState.detail}
                    </span>
                  )}
                </div>
              </div>

              {m.photoUrl && (
                <button
                  type="button"
                  onClick={() =>
                    onPreviewPhoto({
                      url: m.photoUrl!,
                      title: `Ảnh ${m.label} · ${studentCode}`,
                      timestamp: formatDateVN(m.at, true),
                    })
                  }
                  className="group relative w-14 h-11 rounded-lg overflow-hidden border border-[#E7E5E4] shrink-0 cursor-pointer bg-slate-900"
                  title={`Xem ảnh ${m.label}`}
                >
                  <img
                    src={getOptimizedCloudinaryThumbnailUrl(m.photoUrl)}
                    alt={`Ảnh ${m.label}`}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                </button>
              )}
            </div>

            {m.status !== 'approved' &&
              (m.windowState.isOpen ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenCamera({
                      eventId: evt.id,
                      eventTitle: evt.title,
                      milestone: m.key,
                    })
                  }
                  className={`w-full min-h-[38px] px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    m.status === 'none'
                      ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                      : 'bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA]'
                  }`}
                >
                  {m.status === 'none' ? (
                    <>
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>Chụp {m.label}</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                      <span>Chụp lại</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="min-h-[34px] px-2.5 bg-[#F5F5F4] text-[#78716C] border border-[#E7E5E4] text-[11px] font-medium rounded-lg flex items-center justify-center gap-1.5">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Cổng đang đóng</span>
                </div>
              ))}
          </div>
        ))}
      </div>
    );
  };

  const renderSessionAppealBar = (evt: EventDoc, myPart: ParticipationDoc) => {
    const appealEval = evaluateStudentEventAppealState({
      event: evt,
      participation: myPart,
      eventAppeals: myAppealsByEventId[evt.id] || [],
      now: serverNow,
    });

    if (appealEval.actionState === 'hidden') return null;

    return (
      <div className="pt-2.5 border-t border-[#EFE6E0] flex flex-wrap items-center justify-between gap-2 text-xs">
        {appealEval.actionState === 'can_submit_1' && (
          <>
            <span className="font-mono text-[11px] text-[#9A3412]">
              Hạn phúc khảo: {formatShortDeadlineVN(appealEval.deadline)}
            </span>
            <button
              type="button"
              onClick={() => onOpenSubmitAppeal(evt, 1)}
              className="min-h-[36px] px-3.5 py-1.5 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Phúc khảo
            </button>
          </>
        )}

        {appealEval.actionState === 'pending' && appealEval.latestAppeal && (
          <>
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309]">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Đang phúc khảo (Lần {appealEval.latestAppeal.attemptNumber}/2)</span>
            </span>
            <button
              type="button"
              onClick={() => onOpenViewAppeal(evt, appealEval.latestAppeal!)}
              className="min-h-[36px] px-3 py-1.5 bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#B45309] border border-[#FDE68A] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Xem đơn
            </button>
          </>
        )}

        {appealEval.actionState === 'approved' && appealEval.latestAppeal && (
          <>
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#15803D]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Đã chấp nhận</span>
            </span>
            <button
              type="button"
              onClick={() => onOpenViewAppeal(evt, appealEval.latestAppeal!)}
              className="min-h-[36px] px-3 py-1.5 bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#15803D] border border-[#BBF7D0] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Xem đơn
            </button>
          </>
        )}

        {appealEval.actionState === 'can_submit_2' && appealEval.latestAppeal && (
          <>
            <span className="font-mono text-[11px] text-[#DC2626]">
              Từ chối Lần 1 · Hạn: {formatShortDeadlineVN(appealEval.deadline)}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenViewAppeal(evt, appealEval.latestAppeal!)}
                className="min-h-[36px] px-3 py-1.5 bg-[#FFFFFF] hover:bg-[#FAF7F5] text-[#57534E] border border-[#E7E5E4] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Xem đơn
              </button>
              <button
                type="button"
                onClick={() => onOpenSubmitAppeal(evt, 2)}
                className="min-h-[36px] px-3.5 py-1.5 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Phúc khảo lại (Lần 2)
              </button>
            </div>
          </>
        )}

        {appealEval.actionState === 'rejected_final' && appealEval.latestAppeal && (
          <>
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#DC2626]">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Đã từ chối</span>
            </span>
            <button
              type="button"
              onClick={() => onOpenViewAppeal(evt, appealEval.latestAppeal!)}
              className="min-h-[36px] px-3 py-1.5 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Xem đơn
            </button>
          </>
        )}
      </div>
    );
  };

  const singlePart = !item.isMultiSession ? myParticipationByEventId[primaryEvt.id] : undefined;
  const headerPoints = item.isMultiSession
    ? `+${formatPoints(primaryEvt.points)} điểm/buổi`
    : `+${formatPoints(getEffectiveEventPointsForParticipation(singlePart, primaryEvt.points))} điểm`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-event-detail-title"
      className="fixed inset-0 z-50 bg-[#FFFFFF] sm:bg-black/50 sm:backdrop-blur-xs flex flex-col sm:items-center sm:justify-center sm:p-4"
    >
      <div className="bg-[#FFFFFF] w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[90vh] sm:rounded-2xl sm:border sm:border-[#EFE6E0] sm:shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar: Mobile Back Button + Desktop Close Button */}
        <div className="h-14 px-4 sm:px-5 border-b border-[#EFE6E0] flex items-center justify-between gap-3 shrink-0 bg-[#FFFFFF]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] -ml-1.5 px-2 rounded-xl hover:bg-[#FAF7F5] inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C1917] cursor-pointer sm:hidden"
          >
            <ArrowLeft className="w-4 h-4 text-[#DC2626]" />
            <span>Quay lại</span>
          </button>

          <span className="text-sm font-bold text-[#1C1917] hidden sm:inline">
            Chi tiết sự kiện
          </span>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết sự kiện"
            className="min-h-[40px] min-w-[40px] -mr-2 rounded-xl hover:bg-[#FAF7F5] hidden sm:flex items-center justify-center text-[#78716C] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Header Info */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#78716C]">
                {item.isMultiSession && (
                  <>
                    <span className="font-semibold text-[#9A3412]">
                      {item.sessions.length} buổi
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className={`font-semibold ${statusMeta.colorClass}`}>
                  {statusMeta.text}
                </span>
                {!item.isMultiSession && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDateVN(primaryEvt.eventDate, true)}
                    </span>
                  </>
                )}
              </div>
              <span className="font-mono tabular-nums text-sm font-bold text-[#15803D]">
                {headerPoints}
              </span>
            </div>

            <h2
              id="student-event-detail-title"
              className="text-lg sm:text-xl font-bold text-[#1C1917] leading-snug"
            >
              {item.displayTitle}
            </h2>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span
                className={
                  regWindow.isOpen
                    ? 'text-[#15803D] font-semibold'
                    : 'text-[#78716C] font-semibold'
                }
              >
                {regWindow.isOpen ? 'Đang mở đăng ký' : 'Đã đóng đăng ký'}
              </span>
              {regWindow.detail && (
                <>
                  <span className="text-[#D6D3D1]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-[#78716C]">
                    {regWindow.detail}
                  </span>
                </>
              )}
            </div>

            {primaryEvt.description && (
              <p className="text-sm text-[#57534E] leading-relaxed whitespace-pre-line pt-1">
                {primaryEvt.description}
              </p>
            )}
          </div>

          {displayError && (
            <div
              role="alert"
              className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5 text-xs text-[#DC2626] font-medium flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          {displaySuccess && (
            <div
              role="status"
              className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-3.5 py-2.5 text-xs text-[#15803D] font-medium flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{displaySuccess}</span>
            </div>
          )}

          {/* SINGLE-SESSION EVENT BODY */}
          {!item.isMultiSession ? (
            <div className="space-y-4">
              {!singlePart ? (
                <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-2xl p-4 flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-[#1C1917]">Chưa đăng ký</span>
                  {regWindow.isOpen ? (
                    <button
                      type="button"
                      disabled={submittingReg}
                      onClick={handleRegisterSingleClick}
                      className="min-h-[42px] px-5 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {submittingReg ? 'Đang xử lý...' : 'Đăng ký'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#78716C]">
                      <Lock className="w-3.5 h-3.5" />
                      Đã đóng đăng ký
                    </span>
                  )}
                </div>
              ) : (
                (() => {
                  const sInfo = getSessionStatusDisplay(primaryEvt, singlePart);
                  const isExpanded = expandedAttendanceId === primaryEvt.id;
                  return (
                    <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 text-sm">
                            <span className={`font-bold ${sInfo.toneClass}`}>{sInfo.label}</span>
                            <span aria-hidden="true" className="text-[#D6D3D1]">
                              ·
                            </span>
                            <span className="font-mono tabular-nums font-bold text-[#15803D]">
                              {sInfo.pointsText}
                            </span>
                          </div>
                          {singlePart.registeredAt && (
                            <div className="text-[11px] font-mono text-[#78716C]">
                              Đăng ký: {formatDateVN(singlePart.registeredAt, true)}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAttendanceId(isExpanded ? null : primaryEvt.id)
                          }
                          className="min-h-[38px] px-3.5 py-1.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>Điểm danh</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {isExpanded && renderAttendanceControls(primaryEvt, singlePart)}
                      {renderSessionAppealBar(primaryEvt, singlePart)}
                    </div>
                  );
                })()
              )}
            </div>
          ) : (
            /* MULTI-SESSION EVENT BODY */
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-[#78716C]">
                <span className="font-bold text-[#1C1917]">
                  Danh sách buổi ({registeredCount}/{item.sessions.length} đã đăng ký)
                </span>
              </div>

              <div className="space-y-3">
                {item.sessions.map((session) => {
                  const myPart = myParticipationByEventId[session.id];
                  const sessionLabel = getSessionDisplayLabel(session);
                  const sessionEffStatus = getEffectiveEventStatus(session, serverNow);
                  const sessionStatusMeta = EVENT_STATUS_LABELS[sessionEffStatus];

                  if (!myPart) {
                    const isChecked = validSelectedIds.includes(session.id);
                    const isDisabled = !regWindow.isOpen || submittingReg;

                    return (
                      <label
                        key={session.id}
                        className={`min-h-[56px] px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 transition-colors ${
                          isChecked
                            ? 'bg-[#FEF2F2] border-[#FECACA] cursor-pointer'
                            : isDisabled
                            ? 'bg-[#FAF7F5] border-[#EFE6E0] opacity-70 cursor-not-allowed'
                            : 'bg-[#FAF7F5] border-[#EFE6E0] hover:border-[#DC2626]/40 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isDisabled}
                            onChange={() => handleToggleSessionSelection(session.id)}
                            aria-label={`Chọn buổi ${sessionLabel}`}
                            className="w-4 h-4 rounded accent-[#DC2626] shrink-0 disabled:cursor-not-allowed"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#1C1917] truncate">
                              {sessionLabel}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#78716C]">
                              <span className="font-mono tabular-nums">
                                {formatDateVN(session.eventDate, true)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className={`font-semibold ${sessionStatusMeta.colorClass}`}>
                                {sessionStatusMeta.text}
                              </span>
                            </div>
                          </div>
                        </div>

                        <span className="font-mono tabular-nums text-xs font-bold text-[#15803D] shrink-0">
                          +{formatPoints(session.points)} điểm
                        </span>
                      </label>
                    );
                  }

                  // Registered session: locked + Điểm danh + Phúc khảo right inside
                  const sInfo = getSessionStatusDisplay(session, myPart);
                  const isExpanded = expandedAttendanceId === session.id;

                  return (
                    <div
                      key={session.id}
                      className="bg-[#FFFFFF] border border-[#FECACA] rounded-2xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#1C1917]">
                              {sessionLabel}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#15803D]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Đã đăng ký
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#78716C]">
                            <span className="font-mono tabular-nums">
                              {formatDateVN(session.eventDate, true)}
                            </span>
                            {sInfo.label !== 'Đã đăng ký' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className={`font-semibold ${sInfo.toneClass}`}>
                                  {sInfo.label}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums font-bold text-[#15803D]">
                              {sInfo.pointsText}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAttendanceId(isExpanded ? null : session.id)
                          }
                          className="min-h-[38px] px-3.5 py-1.5 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>Điểm danh</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {isExpanded && renderAttendanceControls(session, myPart)}
                      {renderSessionAppealBar(session, myPart)}
                    </div>
                  );
                })}
              </div>

              {/* Multi-session batch registration bar when unregistered sessions remain */}
              {unregisteredSessions.length > 0 && regWindow.isOpen && (
                <div className="pt-2 flex items-center justify-between gap-3">
                  <span className="text-xs text-[#78716C] tabular-nums">
                    {validSelectedIds.length > 0
                      ? `Đã chọn ${validSelectedIds.length} buổi`
                      : 'Chọn buổi để đăng ký'}
                  </span>
                  <button
                    type="button"
                    disabled={validSelectedIds.length === 0 || submittingReg}
                    onClick={handleRegisterSelectedSessions}
                    className="min-h-[42px] px-5 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {submittingReg
                      ? 'Đang xử lý...'
                      : registeredCount > 0
                      ? 'Đăng ký thêm'
                      : 'Đăng ký'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileCheck2,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AppealDoc, AppealStatus, EventDoc, ParticipationDoc } from '../../types/models';
import {
  APPEAL_CATEGORY_LABELS,
  APPEAL_STATUS_LABELS,
  getShortAttendanceLevelLabel,
  HalfMissingMilestone,
  MAX_APPEAL_REASON_LENGTH,
} from '../../utils/appeals';
import {
  cleanDecimalPoints,
  formatDateVN,
  formatPoints,
  formatUserFacingErrorMessage,
  getEffectiveEventPointsForParticipation,
  getOptimizedCloudinaryThumbnailUrl,
  getParticipationResultSummary,
  toDateObject,
} from '../../utils/logic';

type AppealStatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

const MILESTONE_LABELS: Record<string, { text: string; className: string }> = {
  approved: {
    text: 'Đã duyệt',
    className: 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]',
  },
  pending_review: {
    text: 'Chờ duyệt',
    className: 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]',
  },
  rejected: {
    text: 'Từ chối',
    className: 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]',
  },
  none: {
    text: 'Chưa có',
    className: 'bg-[#F5F5F4] text-[#78716C] border-[#E7E5E4]',
  },
};

export const AdminAppealsPage: React.FC = () => {
  const { semesters, events, participations, appeals, approveAppeal, rejectAppeal } = useApp();

  const [statusFilter, setStatusFilter] = useState<AppealStatusFilter>('pending');
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [eventFilter, setEventFilter] = useState<string>('all');

  const [selectedAppealId, setSelectedAppealId] = useState<string | null>(null);
  const [decisionMode, setDecisionMode] = useState<'approve' | 'reject'>('approve');
  const [resolvedLevel, setResolvedLevel] = useState<'full' | 'half'>('full');
  const [missingMilestone, setMissingMilestone] = useState<HalfMissingMilestone>('checkout');
  const [resolvedPointsInput, setResolvedPointsInput] = useState<string>('0');
  const [adminResponse, setAdminResponse] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; label: string } | null>(null);

  const eventsById = useMemo(() => {
    const map: Record<string, EventDoc> = {};
    events.forEach((e) => {
      map[e.id] = e;
    });
    return map;
  }, [events]);

  const participationsById = useMemo(() => {
    const map: Record<string, ParticipationDoc> = {};
    participations.forEach((p) => {
      map[p.id] = p;
    });
    return map;
  }, [participations]);

  const filterableEvents = useMemo(() => {
    return events
      .filter((e) => semesterFilter === 'all' || e.semesterId === semesterFilter)
      .sort((a, b) => {
        const da = toDateObject(a.eventDate)?.getTime() || 0;
        const db = toDateObject(b.eventDate)?.getTime() || 0;
        return db - da;
      });
  }, [events, semesterFilter]);

  const statusCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    appeals.forEach((a) => {
      if (semesterFilter !== 'all' && a.semesterId !== semesterFilter) return;
      if (eventFilter !== 'all' && a.eventId !== eventFilter) return;
      if (a.status === 'pending') pending += 1;
      else if (a.status === 'approved') approved += 1;
      else if (a.status === 'rejected') rejected += 1;
    });
    return { pending, approved, rejected, all: pending + approved + rejected };
  }, [appeals, semesterFilter, eventFilter]);

  const filteredAppeals = useMemo(() => {
    return appeals
      .filter((a) => {
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        if (semesterFilter !== 'all' && a.semesterId !== semesterFilter) return false;
        if (eventFilter !== 'all' && a.eventId !== eventFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const da = toDateObject(a.createdAt)?.getTime() || 0;
        const db = toDateObject(b.createdAt)?.getTime() || 0;
        return db - da;
      });
  }, [appeals, statusFilter, semesterFilter, eventFilter]);

  const selectedAppeal = useMemo(
    () => appeals.find((a) => a.id === selectedAppealId) || null,
    [appeals, selectedAppealId]
  );

  const selectedEvent = selectedAppeal ? eventsById[selectedAppeal.eventId] || null : null;
  const selectedParticipation = selectedAppeal
    ? participationsById[`${selectedAppeal.eventId}_${selectedAppeal.studentCode}`] || null
    : null;

  const openAppealModal = (appeal: AppealDoc) => {
    const evt = eventsById[appeal.eventId];
    const part = participationsById[`${appeal.eventId}_${appeal.studentCode}`];
    const defaultMaxPoints = evt
      ? getEffectiveEventPointsForParticipation(part, evt.points)
      : 0;

    setSelectedAppealId(appeal.id);
    setDecisionMode('approve');
    setResolvedLevel('full');
    setMissingMilestone(
      part?.checkInStatus === 'approved' && part?.checkOutStatus !== 'approved'
        ? 'checkout'
        : part?.checkOutStatus === 'approved' && part?.checkInStatus !== 'approved'
        ? 'checkin'
        : 'checkout'
    );
    setResolvedPointsInput(String(cleanDecimalPoints(defaultMaxPoints)));
    setAdminResponse('');
    setModalError(null);
  };

  const handleSelectResolvedLevel = (nextLevel: 'full' | 'half') => {
    setResolvedLevel(nextLevel);
    const defaultMaxPoints = selectedEvent
      ? getEffectiveEventPointsForParticipation(selectedParticipation, selectedEvent.points)
      : 0;
    const suggested =
      nextLevel === 'full' ? defaultMaxPoints : cleanDecimalPoints(defaultMaxPoints / 2);
    setResolvedPointsInput(String(cleanDecimalPoints(suggested)));
    setModalError(null);
  };

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAppeal) return;
    setModalError(null);

    if (decisionMode === 'approve') {
      const parsedPoints = Number(resolvedPointsInput);
      if (!Number.isFinite(parsedPoints) || parsedPoints < 0 || parsedPoints > 1000) {
        setModalError('Điểm ghi nhận không hợp lệ.');
        return;
      }

      setSubmitting(true);
      try {
        await approveAppeal({
          appealId: selectedAppeal.id,
          attendanceLevel: resolvedLevel,
          missingMilestone: resolvedLevel === 'half' ? missingMilestone : undefined,
          earnedPoints: cleanDecimalPoints(parsedPoints),
          adminResponse: adminResponse.trim(),
        });
        setSelectedAppealId(null);
      } catch (err: unknown) {
        setModalError(formatUserFacingErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
    } else {
      const trimmedReason = adminResponse.trim();
      if (!trimmedReason) {
        setModalError('Vui lòng nhập lý do từ chối.');
        return;
      }

      setSubmitting(true);
      try {
        await rejectAppeal({
          appealId: selectedAppeal.id,
          adminResponse: trimmedReason,
        });
        setSelectedAppealId(null);
      } catch (err: unknown) {
        setModalError(formatUserFacingErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
    }
  };

  const renderStatusBadge = (status: AppealStatus) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] text-[11px] font-bold whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3" />
          {APPEAL_STATUS_LABELS[status]}
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] text-[11px] font-bold whitespace-nowrap">
          <XCircle className="w-3 h-3" />
          {APPEAL_STATUS_LABELS[status]}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] text-[11px] font-bold whitespace-nowrap">
        <Clock className="w-3 h-3" />
        {APPEAL_STATUS_LABELS[status]}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Bộ lọc trạng thái, học kỳ, buổi sự kiện */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'pending', label: 'Chờ xử lý', count: statusCounts.pending },
              { id: 'approved', label: 'Đã chấp nhận', count: statusCounts.approved },
              { id: 'rejected', label: 'Đã từ chối', count: statusCounts.rejected },
              { id: 'all', label: 'Tất cả', count: statusCounts.all },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'bg-[#DC2626] text-white shadow-xs'
                    : 'bg-[#FAF7F5] text-[#57534E] border border-[#EFE6E0] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.2 rounded-md ${
                    active ? 'bg-white/20 text-white' : 'bg-[#EFE6E0] text-[#57534E]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="admin-appeals-semester-filter"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Học kỳ
            </label>
            <select
              id="admin-appeals-semester-filter"
              value={semesterFilter}
              onChange={(e) => {
                setSemesterFilter(e.target.value);
                setEventFilter('all');
              }}
              className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              <option value="all">Tất cả học kỳ</option>
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="admin-appeals-event-filter"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Buổi sự kiện
            </label>
            <select
              id="admin-appeals-event-filter"
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              <option value="all">Tất cả buổi sự kiện</option>
              {filterableEvents.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Bảng danh sách đơn phúc khảo */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
        {filteredAppeals.length === 0 ? (
          <div className="p-10 text-center">
            <FileCheck2 className="w-8 h-8 text-[#78716C] mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#1C1917]">Không có đơn phúc khảo nào</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAF7F5] border-b border-[#EFE6E0] text-xs font-bold text-[#57534E]">
                  <th className="px-4 py-3 whitespace-nowrap">Mã SV</th>
                  <th className="px-4 py-3 whitespace-nowrap">Họ và tên</th>
                  <th className="px-4 py-3 whitespace-nowrap">Lớp</th>
                  <th className="px-4 py-3">Buổi sự kiện</th>
                  <th className="px-4 py-3 whitespace-nowrap">Lần gửi</th>
                  <th className="px-4 py-3 whitespace-nowrap">Trạng thái</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE6E0] text-sm">
                {filteredAppeals.map((appeal) => {
                  const evt = eventsById[appeal.eventId];
                  return (
                    <tr key={appeal.id} className="hover:bg-[#FAF7F5]/70 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-xs text-[#1C1917] whitespace-nowrap">
                        {appeal.studentCode}
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#1C1917] whitespace-nowrap">
                        {appeal.fullName}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#57534E] whitespace-nowrap">
                        {appeal.className}
                      </td>
                      <td className="px-4 py-3 min-w-[200px]">
                        <div className="font-semibold text-[#1C1917] text-xs sm:text-sm leading-snug">
                          {evt?.title || appeal.eventTitle}
                        </div>
                        <div className="text-[11px] text-[#78716C] mt-0.5">
                          {APPEAL_CATEGORY_LABELS[appeal.category]}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-[#57534E] whitespace-nowrap">
                        Lần {appeal.attemptNumber}/2
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {renderStatusBadge(appeal.status)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openAppealModal(appeal)}
                          className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                            appeal.status === 'pending'
                              ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                              : 'bg-[#FAF7F5] hover:bg-[#F5EFEA] text-[#57534E] border border-[#E7E5E4]'
                          }`}
                        >
                          {appeal.status === 'pending' ? 'Xử lý' : 'Xem'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal đối chiếu 2 cột & xử lý đơn phúc khảo */}
      {selectedAppeal && (() => {
        const partSummary = selectedParticipation
          ? getParticipationResultSummary(selectedParticipation, selectedEvent?.points || 0)
          : null;
        const currentLevelShort = getShortAttendanceLevelLabel(
          partSummary?.attendanceLevel,
          partSummary?.earnedPoints || 0
        );
        const ciStatus =
          selectedParticipation?.checkInStatus ||
          (selectedParticipation?.checkInAt ? 'pending_review' : 'none');
        const coStatus =
          selectedParticipation?.checkOutStatus ||
          (selectedParticipation?.checkOutAt ? 'pending_review' : 'none');

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-appeal-review-title"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div className="bg-[#FFFFFF] w-full max-w-4xl rounded-t-3xl sm:rounded-2xl border border-[#EFE6E0] max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              {/* Header */}
              <div className="px-5 py-4 border-b border-[#EFE6E0] flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h2
                    id="admin-appeal-review-title"
                    className="text-base font-bold text-[#1C1917] truncate"
                  >
                    Phúc khảo · {selectedAppeal.studentCode}
                  </h2>
                  {renderStatusBadge(selectedAppeal.status)}
                  <span className="text-xs font-semibold text-[#78716C]">
                    Lần {selectedAppeal.attemptNumber}/2
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAppealId(null)}
                  aria-label="Đóng hộp thoại xử lý phúc khảo"
                  className="min-h-[38px] min-w-[38px] -mr-1 rounded-xl hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="p-5 overflow-y-auto space-y-5">
                {/* 2 cột đối chiếu */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* CỘT TRÁI: Dữ liệu gốc trên hệ thống */}
                  <section
                    aria-label="Dữ liệu gốc trên hệ thống"
                    className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-2xl p-4 space-y-3.5"
                  >
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
                      Dữ liệu gốc trên hệ thống
                    </h3>

                    <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#78716C]">Sinh viên</span>
                        <span className="font-bold text-[#1C1917]">
                          {selectedAppeal.fullName} ({selectedAppeal.studentCode})
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#78716C]">Lớp</span>
                        <span className="font-mono font-semibold text-[#1C1917]">
                          {selectedAppeal.className}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EFE6E0]">
                        <span className="text-[#78716C]">Mức tham gia hiện tại</span>
                        <span className="font-bold text-[#1C1917]">{currentLevelShort}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#78716C]">Điểm hiện tại</span>
                        <span className="font-mono font-bold text-[#15803D]">
                          +{formatPoints(partSummary?.earnedPoints || 0)} điểm
                        </span>
                      </div>
                    </div>

                    {/* Ảnh Check-in / Check-out gốc */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-[#1C1917]">Check-in</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              (MILESTONE_LABELS[ciStatus] || MILESTONE_LABELS.none).className
                            }`}
                          >
                            {(MILESTONE_LABELS[ciStatus] || MILESTONE_LABELS.none).text}
                          </span>
                        </div>
                        {selectedParticipation?.checkInPhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomPhoto({
                                url: selectedParticipation.checkInPhotoUrl!,
                                label: `Ảnh Check-in · ${selectedAppeal.studentCode}`,
                              })
                            }
                            className="w-full aspect-[4/3] rounded-lg overflow-hidden border border-[#E7E5E4] bg-slate-900 cursor-pointer block"
                          >
                            <img
                              src={getOptimizedCloudinaryThumbnailUrl(
                                selectedParticipation.checkInPhotoUrl
                              )}
                              alt="Ảnh Check-in gốc"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-[#E7E5E4] bg-[#FAF7F5] flex items-center justify-center text-[11px] text-[#78716C]">
                            Chưa có ảnh
                          </div>
                        )}
                      </div>

                      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-[#1C1917]">Check-out</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              (MILESTONE_LABELS[coStatus] || MILESTONE_LABELS.none).className
                            }`}
                          >
                            {(MILESTONE_LABELS[coStatus] || MILESTONE_LABELS.none).text}
                          </span>
                        </div>
                        {selectedParticipation?.checkOutPhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomPhoto({
                                url: selectedParticipation.checkOutPhotoUrl!,
                                label: `Ảnh Check-out · ${selectedAppeal.studentCode}`,
                              })
                            }
                            className="w-full aspect-[4/3] rounded-lg overflow-hidden border border-[#E7E5E4] bg-slate-900 cursor-pointer block"
                          >
                            <img
                              src={getOptimizedCloudinaryThumbnailUrl(
                                selectedParticipation.checkOutPhotoUrl
                              )}
                              alt="Ảnh Check-out gốc"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-[#E7E5E4] bg-[#FAF7F5] flex items-center justify-center text-[11px] text-[#78716C]">
                            Chưa có ảnh
                          </div>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* CỘT PHẢI: Đơn phúc khảo sinh viên */}
                  <section
                    aria-label="Đơn phúc khảo"
                    className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-2xl p-4 space-y-3.5"
                  >
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">
                      Đơn phúc khảo
                    </h3>

                    <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-3 space-y-1.5 text-xs">
                      <div className="font-bold text-[#1C1917] text-sm leading-snug">
                        {selectedEvent?.title || selectedAppeal.eventTitle}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#78716C]">
                        <span className="font-semibold text-[#9A3412]">
                          {APPEAL_CATEGORY_LABELS[selectedAppeal.category]}
                        </span>
                        {selectedAppeal.createdAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {formatDateVN(selectedAppeal.createdAt, true)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-[#78716C] mb-1">Lý do sinh viên</div>
                      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-3 text-xs text-[#1C1917] leading-relaxed whitespace-pre-wrap">
                        {selectedAppeal.reason}
                      </div>
                    </div>

                    {(selectedAppeal.evidencePhotoUrls.length > 0 ||
                      selectedAppeal.status !== 'rejected') && (
                      <div>
                        <div className="text-xs font-semibold text-[#78716C] mb-1.5">
                          Ảnh minh chứng ({selectedAppeal.evidencePhotoUrls.length})
                        </div>
                        {selectedAppeal.evidencePhotoUrls.length === 0 ? (
                          <div className="bg-[#FFFFFF] border border-dashed border-[#E7E5E4] rounded-xl p-3 text-xs text-[#78716C] text-center">
                            Không đính kèm ảnh
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-2.5">
                            {selectedAppeal.evidencePhotoUrls.map((url, idx) => (
                              <button
                                key={`${selectedAppeal.id}_ev_${idx}`}
                                type="button"
                                onClick={() =>
                                  setZoomPhoto({
                                    url,
                                    label: `Ảnh minh chứng ${idx + 1} · ${selectedAppeal.studentCode}`,
                                  })
                                }
                                className="aspect-[4/3] rounded-xl overflow-hidden border border-[#E7E5E4] bg-slate-900 cursor-pointer block"
                              >
                                <img
                                  src={getOptimizedCloudinaryThumbnailUrl(url)}
                                  alt={`Ảnh minh chứng ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </div>

                {/* Khu vực xử lý (khi pending) hoặc kết quả đã xử lý */}
                {selectedAppeal.status === 'pending' ? (
                  <form
                    onSubmit={handleSubmitDecision}
                    className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-4 space-y-4"
                  >
                    <div className="grid grid-cols-2 gap-2 p-1 bg-[#F5EFEA] border border-[#EFE6E0] rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setDecisionMode('approve');
                          setModalError(null);
                        }}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                          decisionMode === 'approve'
                            ? 'bg-[#16A34A] text-white shadow-xs'
                            : 'text-[#57534E] hover:text-[#15803D]'
                        }`}
                      >
                        Chấp nhận
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDecisionMode('reject');
                          setModalError(null);
                        }}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                          decisionMode === 'reject'
                            ? 'bg-[#DC2626] text-white shadow-xs'
                            : 'text-[#57534E] hover:text-[#DC2626]'
                        }`}
                      >
                        Từ chối
                      </button>
                    </div>

                    {modalError && (
                      <div
                        role="alert"
                        className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3 text-xs text-[#DC2626] font-medium flex items-center gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{modalError}</span>
                      </div>
                    )}

                    {decisionMode === 'approve' ? (
                      <div className="space-y-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <span className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                              Mức tham gia ghi nhận
                            </span>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectResolvedLevel('full')}
                                className={`min-h-[40px] px-3 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                                  resolvedLevel === 'full'
                                    ? 'bg-[#F0FDF4] border-[#16A34A] text-[#15803D]'
                                    : 'bg-[#FAF7F5] border-[#E7E5E4] text-[#57534E]'
                                }`}
                              >
                                Đủ buổi
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectResolvedLevel('half')}
                                className={`min-h-[40px] px-3 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                                  resolvedLevel === 'half'
                                    ? 'bg-[#FFF7ED] border-[#EA580C] text-[#9A3412]'
                                    : 'bg-[#FAF7F5] border-[#E7E5E4] text-[#57534E]'
                                }`}
                              >
                                Nửa buổi
                              </button>
                            </div>
                          </div>

                          <div>
                            <label
                              htmlFor="admin-appeal-points-input"
                              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                            >
                              Điểm ghi nhận
                            </label>
                            <input
                              id="admin-appeal-points-input"
                              type="number"
                              step="0.5"
                              min={0}
                              max={1000}
                              required
                              value={resolvedPointsInput}
                              onChange={(e) => {
                                setResolvedPointsInput(e.target.value);
                                setModalError(null);
                              }}
                              className="w-full h-10 px-3 text-sm font-mono font-bold bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#16A34A] focus:ring-2 focus:ring-[#DCFCE7]"
                            />
                          </div>
                        </div>

                        {resolvedLevel === 'half' && (
                          <div>
                            <span className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                              Mốc bị thiếu
                            </span>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setMissingMilestone('checkout')}
                                className={`min-h-[38px] px-3 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                                  missingMilestone === 'checkout'
                                    ? 'bg-[#FFF7ED] border-[#EA580C] text-[#9A3412]'
                                    : 'bg-[#FAF7F5] border-[#E7E5E4] text-[#57534E]'
                                }`}
                              >
                                Thiếu check-out
                              </button>
                              <button
                                type="button"
                                onClick={() => setMissingMilestone('checkin')}
                                className={`min-h-[38px] px-3 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                                  missingMilestone === 'checkin'
                                    ? 'bg-[#FFF7ED] border-[#EA580C] text-[#9A3412]'
                                    : 'bg-[#FAF7F5] border-[#E7E5E4] text-[#57534E]'
                                }`}
                              >
                                Thiếu check-in
                              </button>
                            </div>
                          </div>
                        )}

                        <div>
                          <label
                            htmlFor="admin-appeal-approve-note"
                            className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                          >
                            Phản hồi sinh viên (tùy chọn)
                          </label>
                          <textarea
                            id="admin-appeal-approve-note"
                            rows={2}
                            maxLength={MAX_APPEAL_REASON_LENGTH}
                            value={adminResponse}
                            onChange={(e) => setAdminResponse(e.target.value)}
                            placeholder="Nhập phản hồi..."
                            className="w-full p-2.5 text-sm bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#16A34A] focus:ring-2 focus:ring-[#DCFCE7]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label
                          htmlFor="admin-appeal-reject-reason"
                          className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                        >
                          Lý do từ chối <span className="text-[#DC2626]">*</span>
                        </label>
                        <textarea
                          id="admin-appeal-reject-reason"
                          rows={3}
                          required
                          maxLength={MAX_APPEAL_REASON_LENGTH}
                          value={adminResponse}
                          onChange={(e) => {
                            setAdminResponse(e.target.value);
                            setModalError(null);
                          }}
                          placeholder="Nhập lý do từ chối..."
                          className="w-full p-2.5 text-sm bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                        />
                      </div>
                    )}

                    <div className="pt-2 border-t border-[#EFE6E0] flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedAppealId(null)}
                        disabled={submitting}
                        className="min-h-[40px] px-4 text-xs font-semibold text-[#57534E] bg-[#FAF7F5] hover:bg-[#F5EFEA] border border-[#E7E5E4] rounded-xl cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className={`min-h-[40px] px-4 text-xs font-semibold text-white rounded-xl cursor-pointer disabled:opacity-60 ${
                          decisionMode === 'approve'
                            ? 'bg-[#16A34A] hover:bg-[#15803D]'
                            : 'bg-[#DC2626] hover:bg-[#B91C1C]'
                        }`}
                      >
                        {submitting
                          ? decisionMode === 'reject' &&
                            selectedAppeal.evidencePhotoUrls.length > 0
                            ? 'Đang xóa ảnh...'
                            : 'Đang lưu...'
                          : decisionMode === 'approve'
                          ? 'Xác nhận chấp nhận'
                          : 'Xác nhận từ chối'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    className={`rounded-2xl border p-4 space-y-2 text-xs ${
                      selectedAppeal.status === 'approved'
                        ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                        : 'bg-[#FEF2F2] border-[#FECACA]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                      <span
                        className={
                          selectedAppeal.status === 'approved'
                            ? 'text-[#15803D]'
                            : 'text-[#DC2626]'
                        }
                      >
                        {APPEAL_STATUS_LABELS[selectedAppeal.status]}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[#57534E]">
                        {selectedAppeal.reviewedBy && <span>{selectedAppeal.reviewedBy}</span>}
                        {selectedAppeal.reviewedAt && (
                          <span>{formatDateVN(selectedAppeal.reviewedAt, true)}</span>
                        )}
                      </div>
                    </div>

                    {selectedAppeal.status === 'approved' && (
                      <div className="flex flex-wrap items-center gap-3 font-semibold text-[#15803D]">
                        <span>
                          Mức ghi nhận:{' '}
                          {selectedAppeal.resolvedAttendanceLevel === 'half'
                            ? 'Nửa buổi'
                            : 'Đủ buổi'}
                        </span>
                        {typeof selectedAppeal.resolvedEarnedPoints === 'number' && (
                          <span className="font-mono">
                            +{formatPoints(selectedAppeal.resolvedEarnedPoints)} điểm
                          </span>
                        )}
                      </div>
                    )}

                    {selectedAppeal.adminResponse && (
                      <p className="text-[#1C1917] leading-relaxed whitespace-pre-wrap">
                        {selectedAppeal.adminResponse}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Lightbox phóng to ảnh */}
      {zoomPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoomPhoto.label}
          onClick={() => setZoomPhoto(null)}
          className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4 gap-3 cursor-pointer"
        >
          <div className="text-xs font-semibold text-white/90">{zoomPhoto.label}</div>
          <img
            src={zoomPhoto.url}
            alt={zoomPhoto.label}
            className="max-w-full max-h-[82vh] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
};

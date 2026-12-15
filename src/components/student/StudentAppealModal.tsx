import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ImagePlus,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { AppealCategory, AppealDoc, EventDoc, ParticipationDoc } from '../../types/models';
import {
  APPEAL_CATEGORY_LABELS,
  APPEAL_CATEGORY_OPTIONS,
  APPEAL_STATUS_LABELS,
  formatShortDeadlineVN,
  getShortAttendanceLevelLabel,
  MAX_APPEAL_EVIDENCE_PHOTOS,
  MAX_APPEAL_REASON_LENGTH,
} from '../../utils/appeals';
import {
  formatDateVN,
  formatPoints,
  formatUserFacingErrorMessage,
  getParticipationResultSummary,
} from '../../utils/logic';

export interface StudentAppealModalState {
  mode: 'submit' | 'view';
  event: EventDoc;
  participation: ParticipationDoc;
  attemptNumber?: 1 | 2;
  appeal?: AppealDoc | null;
  attempt1Appeal?: AppealDoc | null;
  canResubmitAttempt2?: boolean;
  deadline?: Date | null;
}

interface StudentAppealModalProps {
  modalState: StudentAppealModalState;
  onClose: () => void;
  onSubmitAppeal: (params: {
    eventId: string;
    attemptNumber: 1 | 2;
    category: AppealCategory;
    reason: string;
    evidenceFiles: Array<{ file: File; previewDataUrl: string }>;
  }) => Promise<AppealDoc>;
  onSwitchToAttempt2?: () => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

export const StudentAppealModal: React.FC<StudentAppealModalProps> = ({
  modalState,
  onClose,
  onSubmitAppeal,
  onSwitchToAttempt2,
}) => {
  const {
    mode,
    event,
    participation,
    attemptNumber = 1,
    appeal,
    attempt1Appeal,
    canResubmitAttempt2,
    deadline,
  } = modalState;

  const [category, setCategory] = useState<AppealCategory>('missing_checkin_checkout');
  const [reason, setReason] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<
    Array<{ id: string; file: File; previewDataUrl: string }>
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);

  useEffect(() => {
    setCategory('missing_checkin_checkout');
    setReason('');
    setEvidenceFiles([]);
    setError(null);
  }, [mode, event.id, attemptNumber, appeal?.id]);

  const resultSummary = getParticipationResultSummary(participation, event.points);
  const currentAttendanceShort = getShortAttendanceLevelLabel(
    resultSummary.attendanceLevel,
    resultSummary.earnedPoints
  );

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (selected.length === 0) return;

    const remaining = MAX_APPEAL_EVIDENCE_PHOTOS - evidenceFiles.length;
    if (remaining <= 0) {
      setError('Tối đa 2 ảnh minh chứng.');
      return;
    }

    const toAdd = selected.slice(0, remaining);
    const nextItems: Array<{ id: string; file: File; previewDataUrl: string }> = [];

    for (const file of toAdd) {
      if (!file.type.startsWith('image/')) {
        setError('Chỉ hỗ trợ tệp hình ảnh.');
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        setError('Ảnh vượt quá giới hạn 10MB.');
        continue;
      }
      try {
        const previewDataUrl = await readFileAsDataUrl(file);
        nextItems.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewDataUrl,
        });
      } catch {
        setError('Không thể đọc ảnh đã chọn.');
      }
    }

    if (nextItems.length > 0) {
      setEvidenceFiles((prev) => [...prev, ...nextItems].slice(0, MAX_APPEAL_EVIDENCE_PHOTOS));
    }
  };

  const handleRemoveFile = (id: string) => {
    setEvidenceFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError('Vui lòng nhập lý do phúc khảo.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitAppeal({
        eventId: event.id,
        attemptNumber,
        category,
        reason: trimmedReason,
        evidenceFiles: evidenceFiles.map(({ file, previewDataUrl }) => ({
          file,
          previewDataUrl,
        })),
      });
      onClose();
    } catch (err: unknown) {
      setError(formatUserFacingErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusBadge = (status: AppealDoc['status']) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] text-xs font-bold">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {APPEAL_STATUS_LABELS[status]}
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] text-xs font-bold">
          <XCircle className="w-3.5 h-3.5" />
          {APPEAL_STATUS_LABELS[status]}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] text-xs font-bold">
        <Clock className="w-3.5 h-3.5" />
        {APPEAL_STATUS_LABELS[status]}
      </span>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-appeal-modal-title"
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-[#FFFFFF] w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#EFE6E0] max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-[#EFE6E0] flex items-center justify-between gap-2">
          <h2 id="student-appeal-modal-title" className="text-base font-bold text-[#1C1917]">
            {mode === 'submit'
              ? attemptNumber === 2
                ? 'Phúc khảo lại (Lần 2)'
                : 'Phúc khảo'
              : `Đơn phúc khảo (Lần ${appeal?.attemptNumber || 1}/2)`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại phúc khảo"
            className="min-h-[40px] min-w-[40px] -mr-2 rounded-xl hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {mode === 'submit' ? (
          <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
            {/* Thông tin buổi sự kiện tự điền sẵn (chỉ xem) */}
            <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3.5 space-y-2">
              <div className="text-sm font-bold text-[#1C1917] leading-snug">{event.title}</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="text-[#78716C]">
                  Trạng thái:{' '}
                  <strong className="text-[#1C1917]">{currentAttendanceShort}</strong>
                </span>
                <span className="text-[#78716C]">
                  Điểm hiện tại:{' '}
                  <strong className="font-mono text-[#15803D]">
                    +{formatPoints(resultSummary.earnedPoints)} điểm
                  </strong>
                </span>
                {deadline && (
                  <span className="text-[#9A3412] font-mono">
                    Hạn phúc khảo: {formatShortDeadlineVN(deadline)}
                  </span>
                )}
              </div>
            </div>

            {attemptNumber === 2 && attempt1Appeal?.adminResponse && (
              <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3 text-xs text-[#991B1B] space-y-1">
                <div className="font-bold">Lý do từ chối Lần 1</div>
                <p className="leading-relaxed">{attempt1Appeal.adminResponse}</p>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3 text-xs text-[#DC2626] flex items-center gap-2 font-medium"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="appeal-category-select"
                className="block text-xs font-semibold text-[#1C1917] mb-1.5"
              >
                Loại vấn đề <span className="text-[#DC2626]">*</span>
              </label>
              <select
                id="appeal-category-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as AppealCategory)}
                className="w-full h-11 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
              >
                {APPEAL_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="appeal-reason-input"
                  className="block text-xs font-semibold text-[#1C1917]"
                >
                  Lý do <span className="text-[#DC2626]">*</span>
                </label>
                <span className="text-[11px] font-mono text-[#78716C] tabular-nums">
                  {reason.length}/{MAX_APPEAL_REASON_LENGTH}
                </span>
              </div>
              <textarea
                id="appeal-reason-input"
                rows={4}
                required
                maxLength={MAX_APPEAL_REASON_LENGTH}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
                placeholder="Nhập lý do phúc khảo..."
                className="w-full p-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
              />
            </div>

            {/* Ảnh minh chứng (tối đa 2 ảnh) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1C1917]">
                  Ảnh minh chứng ({evidenceFiles.length}/{MAX_APPEAL_EVIDENCE_PHOTOS})
                </span>
                {evidenceFiles.length < MAX_APPEAL_EVIDENCE_PHOTOS && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg cursor-pointer transition-colors">
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>Thêm ảnh</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleSelectFiles}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {evidenceFiles.length > 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  {evidenceFiles.map((item, idx) => (
                    <div
                      key={item.id}
                      className="relative rounded-xl overflow-hidden border border-[#EFE6E0] bg-[#FAF7F5] aspect-[4/3]"
                    >
                      <img
                        src={item.previewDataUrl}
                        alt={`Ảnh minh chứng ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(item.id)}
                        aria-label={`Xóa ảnh minh chứng ${idx + 1}`}
                        className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/65 hover:bg-[#DC2626] text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[#EFE6E0] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] px-4 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-xl cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? 'Đang gửi...' : 'Gửi phúc khảo'}</span>
              </button>
            </div>
          </form>
        ) : appeal ? (
          <div className="p-5 overflow-y-auto space-y-4">
            <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm font-bold text-[#1C1917] leading-snug">
                  {event.title || appeal.eventTitle}
                </div>
                {renderStatusBadge(appeal.status)}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#78716C]">
                <span>Lần {appeal.attemptNumber}/2</span>
                {appeal.createdAt && (
                  <span className="font-mono">{formatDateVN(appeal.createdAt, true)}</span>
                )}
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              <div>
                <div className="text-xs font-semibold text-[#78716C] mb-0.5">Loại vấn đề</div>
                <div className="font-semibold text-[#1C1917]">
                  {APPEAL_CATEGORY_LABELS[appeal.category]}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-[#78716C] mb-0.5">Lý do đã gửi</div>
                <div className="text-xs text-[#1C1917] bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3 leading-relaxed whitespace-pre-wrap">
                  {appeal.reason}
                </div>
              </div>

              {appeal.evidencePhotoUrls.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-[#78716C] mb-1.5">
                    Ảnh minh chứng ({appeal.evidencePhotoUrls.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {appeal.evidencePhotoUrls.map((url, idx) => (
                      <button
                        key={`${appeal.id}_img_${idx}`}
                        type="button"
                        onClick={() => setZoomImageUrl(url)}
                        className="rounded-xl overflow-hidden border border-[#EFE6E0] bg-[#FAF7F5] aspect-[4/3] cursor-pointer"
                      >
                        <img
                          src={url}
                          alt={`Minh chứng ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(appeal.status === 'approved' || appeal.status === 'rejected') && (
                <div
                  className={`rounded-xl border p-3.5 space-y-1.5 ${
                    appeal.status === 'approved'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                      : 'bg-[#FEF2F2] border-[#FECACA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <span
                      className={
                        appeal.status === 'approved' ? 'text-[#15803D]' : 'text-[#DC2626]'
                      }
                    >
                      Phản hồi Admin
                    </span>
                    {appeal.status === 'approved' &&
                      typeof appeal.resolvedEarnedPoints === 'number' && (
                        <span className="font-mono text-[#15803D]">
                          +{formatPoints(appeal.resolvedEarnedPoints)} điểm
                        </span>
                      )}
                  </div>
                  <p className="text-xs text-[#1C1917] leading-relaxed">
                    {appeal.adminResponse ||
                      (appeal.status === 'approved'
                        ? 'Đã cập nhật điểm và trạng thái tham gia.'
                        : 'Đơn phúc khảo không được chấp nhận.')}
                  </p>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[#EFE6E0] flex items-center justify-end gap-2">
              {canResubmitAttempt2 && onSwitchToAttempt2 && (
                <button
                  type="button"
                  onClick={onSwitchToAttempt2}
                  className="min-h-[42px] px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl cursor-pointer"
                >
                  Phúc khảo lại (Lần 2)
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 text-xs font-semibold text-[#57534E] bg-[#FAF7F5] hover:bg-[#F5EFEA] border border-[#EFE6E0] rounded-xl cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Lightbox phóng to ảnh */}
      {zoomImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Phóng to ảnh minh chứng"
          onClick={() => setZoomImageUrl(null)}
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4 cursor-pointer"
        >
          <img
            src={zoomImageUrl}
            alt="Ảnh minh chứng phóng to"
            className="max-w-full max-h-[88vh] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
};

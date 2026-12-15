import React from 'react';
import { ArrowLeft, Award, X } from 'lucide-react';
import { formatDateVN, formatPoints } from '../../utils/logic';
import { GroupedEventPointsItem } from '../../utils/studentPortalView';

interface StudentPointsDetailModalProps {
  item: GroupedEventPointsItem;
  onClose: () => void;
}

export const StudentPointsDetailModal: React.FC<StudentPointsDetailModalProps> = ({
  item,
  onClose,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-points-detail-title"
      className="fixed inset-0 z-50 bg-[#FFFFFF] sm:bg-black/50 sm:backdrop-blur-xs flex flex-col sm:items-center sm:justify-center sm:p-4"
    >
      <div className="bg-[#FFFFFF] w-full h-full sm:h-auto sm:max-w-xl sm:max-h-[88vh] sm:rounded-2xl sm:border sm:border-[#EFE6E0] sm:shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar */}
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
            Chi tiết điểm rèn luyện
          </span>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết điểm rèn luyện"
            className="min-h-[40px] min-w-[40px] -mr-2 rounded-xl hover:bg-[#FAF7F5] hidden sm:flex items-center justify-center text-[#78716C] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Event title + total points */}
          <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-2xl p-4 space-y-3">
            <h2
              id="student-points-detail-title"
              className="text-base sm:text-lg font-bold text-[#1C1917] leading-snug"
            >
              {item.displayTitle}
            </h2>
            <div className="pt-2.5 border-t border-[#EFE6E0] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#57534E]">
                <Award className="w-4 h-4 text-[#DC2626]" />
                <span>Tổng điểm nhận được</span>
              </span>
              <span className="font-mono tabular-nums text-lg font-bold text-[#15803D]">
                +{formatPoints(item.totalEarnedPoints)} điểm
              </span>
            </div>
          </div>

          {/* Per-session / event breakdown */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold text-[#78716C]">
              {item.isMultiSession
                ? `Chi tiết từng buổi (${item.sessions.length} buổi)`
                : 'Chi tiết ghi nhận'}
            </h3>

            <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl divide-y divide-[#EFE6E0] overflow-hidden">
              {item.sessions.map((row) => {
                const statusColor =
                  row.attendanceShortLabel === 'Đủ buổi'
                    ? 'text-[#15803D]'
                    : row.attendanceShortLabel === 'Nửa buổi'
                    ? 'text-[#B45309]'
                    : 'text-[#78716C]';

                return (
                  <div
                    key={row.participation.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold text-[#1C1917] truncate">
                        {item.isMultiSession ? row.sessionLabel : item.displayTitle}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#78716C]">
                        <span className="font-mono tabular-nums">
                          {formatDateVN(row.event.eventDate, true)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${statusColor}`}>
                          {row.attendanceShortLabel}
                        </span>
                      </div>
                    </div>

                    <div
                      className={`font-mono tabular-nums text-sm font-bold shrink-0 ${
                        row.earnedPoints > 0 ? 'text-[#15803D]' : 'text-[#78716C]'
                      }`}
                    >
                      {row.earnedPoints > 0 ? `+${formatPoints(row.earnedPoints)}` : '0'} điểm
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

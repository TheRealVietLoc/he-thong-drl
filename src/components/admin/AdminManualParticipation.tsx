import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ParticipationDoc, UserDoc } from '../../types/models';
import {
  formatDateVN,
  isValidStudentCodeFormat,
  normalizeStudentCode,
} from '../../utils/logic';

interface Props {
  preselectedEventId?: string;
}

export const AdminManualParticipation: React.FC<Props> = ({ preselectedEventId }) => {
  const {
    events,
    selectedSemesterId,
    users,
    participations,
    upsertManualParticipation,
    removeParticipation,
  } = useApp();

  const semesterEvents = useMemo(() => {
    const list = events.filter(
      (e) => !selectedSemesterId || e.semesterId === selectedSemesterId
    );
    return list.length > 0 ? list : events;
  }, [events, selectedSemesterId]);

  const [targetEventId, setTargetEventId] = useState<string>(
    () => preselectedEventId || semesterEvents[0]?.id || ''
  );
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [noteByStudentCode, setNoteByStudentCode] = useState<Record<string, string>>({});
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // Form thêm nhanh sinh viên lẻ chưa có trong danh sách
  const [quickCode, setQuickCode] = useState('');
  const [quickName, setQuickName] = useState('');
  const [quickClass, setQuickClass] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);

  // Danh sách các Lớp hiện có
  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    users.forEach((u) => {
      if (u.className) set.add(u.className.toUpperCase());
    });
    return Array.from(set).sort();
  }, [users]);

  // Bản ghi tham gia của sự kiện đang chọn
  const eventParticipationsByCode = useMemo(() => {
    const map: Record<string, ParticipationDoc> = {};
    participations
      .filter((p) => p.eventId === targetEventId)
      .forEach((p) => {
        map[p.studentCode] = p;
      });
    return map;
  }, [participations, targetEventId]);

  // Lọc danh sách sinh viên theo Lớp & Mã SV / Họ tên
  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users
      .filter((u) => (classFilter === 'ALL' ? true : u.className.toUpperCase() === classFilter))
      .filter((u) => {
        if (!q) return true;
        return (
          u.studentCode.toLowerCase().includes(q) ||
          u.fullName.toLowerCase().includes(q) ||
          u.className.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.studentCode.localeCompare(b.studentCode));
  }, [users, classFilter, searchQuery]);

  const handleToggleStudent = async (student: UserDoc, currentlyApproved: boolean) => {
    setFeedbackMsg(null);
    if (!targetEventId) return;

    if (currentlyApproved) {
      await removeParticipation(targetEventId, student.studentCode);
      setFeedbackMsg(
        `Đã gỡ trạng thái tham gia của sinh viên ${student.fullName} (${student.studentCode}).`
      );
    } else {
      const noteValue =
        noteByStudentCode[student.studentCode] ??
        eventParticipationsByCode[student.studentCode]?.note ??
        '';
      await upsertManualParticipation({
        eventId: targetEventId,
        studentCode: student.studentCode,
        fullName: student.fullName,
        className: student.className,
        note: noteValue,
      });
      setFeedbackMsg(
        `Đã ghi nhận tham gia thủ công cho sinh viên ${student.fullName} (${student.studentCode}).`
      );
    }
  };

  const handleUpdateNoteOnly = async (student: UserDoc) => {
    if (!targetEventId) return;
    const noteValue =
      noteByStudentCode[student.studentCode] ??
      eventParticipationsByCode[student.studentCode]?.note ??
      '';
    await upsertManualParticipation({
      eventId: targetEventId,
      studentCode: student.studentCode,
      fullName: student.fullName,
      className: student.className,
      note: noteValue,
    });
    setFeedbackMsg(`Đã lưu ghi chú cho sinh viên ${student.studentCode}.`);
  };

  const handleQuickAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickError(null);
    setFeedbackMsg(null);

    if (!targetEventId) {
      setQuickError('Vui lòng chọn sự kiện.');
      return;
    }

    const code = normalizeStudentCode(quickCode);
    if (!code || !isValidStudentCodeFormat(code)) {
      setQuickError('Mã sinh viên không hợp lệ (ví dụ hợp lệ: CT110159).');
      return;
    }
    if (!quickName.trim() || !quickClass.trim()) {
      setQuickError('Vui lòng nhập đầy đủ Họ và tên và Lớp của sinh viên.');
      return;
    }

    await upsertManualParticipation({
      eventId: targetEventId,
      studentCode: code,
      fullName: quickName.trim(),
      className: quickClass.trim().toUpperCase(),
      note: quickNote.trim(),
    });

    setFeedbackMsg(
      `Đã thêm và duyệt tham gia lẻ cho sinh viên ${quickName.trim()} (${code}).`
    );
    setQuickCode('');
    setQuickName('');
    setQuickClass('');
    setQuickNote('');
  };

  const selectedEvent = events.find((e) => e.id === targetEventId);
  const approvedCount = Object.values(eventParticipationsByCode).filter(
    (p) => p.status === 'approved'
  ).length;

  return (
    <div className="space-y-6">
      {/* Chọn sự kiện & Tìm kiếm sinh viên */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#EFE6E0] pb-4">
          <div>
            <h2 className="text-base font-bold text-[#1C1917]">
              Cập nhật tham gia thủ công theo sự kiện
            </h2>
          </div>
          {selectedEvent && (
            <div className="text-xs font-mono tabular-nums text-[#78716C] bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl px-3.5 py-2 shrink-0">
              Đã ghi nhận:{' '}
              <strong className="text-[#1C1917]">{approvedCount} sinh viên</strong> · Điểm cộng:{' '}
              <strong className="text-[#15803D]">+{selectedEvent.points} điểm</strong>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="manual-event-select"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Sự kiện đang điểm danh
            </label>
            <select
              id="manual-event-select"
              value={targetEventId}
              onChange={(e) => setTargetEventId(e.target.value)}
              className="w-full h-10 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              {semesterEvents.map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.title} ({formatDateVN(evt.eventDate)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="manual-class-filter"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Lọc theo Lớp
            </label>
            <select
              id="manual-class-filter"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="w-full h-10 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              <option value="ALL">Tất cả các lớp ({users.length} SV)</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  Lớp {cls}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="manual-student-search"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Tìm theo Mã sinh viên / Họ tên
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="manual-student-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Nhập mã SV (VD: CT110159) hoặc tên..."
                className="w-full h-10 pl-9 pr-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
              />
            </div>
          </div>
        </div>

        {feedbackMsg && (
          <div
            role="status"
            className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-4 py-3 flex items-center gap-2 text-xs text-[#15803D] font-medium"
          >
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}
      </div>

      {/* Bảng tick thêm / gỡ tham gia và nhập ghi chú */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFE6E0] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1C1917]">
            Danh sách sinh viên ({filteredStudents.length})
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] text-[11px] font-bold text-[#78716C]">
                <th className="py-3 px-4 w-16 text-center">Có mặt</th>
                <th className="py-3 px-4">Mã sinh viên</th>
                <th className="py-3 px-4">Họ và tên</th>
                <th className="py-3 px-4">Lớp</th>
                <th className="py-3 px-4">Nguồn ghi nhận</th>
                <th className="py-3 px-4">Ghi chú tham gia</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE6E0] text-sm">
              {filteredStudents.map((stu) => {
                const part = eventParticipationsByCode[stu.studentCode];
                const isApproved = part?.status === 'approved';
                const currentNote =
                  noteByStudentCode[stu.studentCode] !== undefined
                    ? noteByStudentCode[stu.studentCode]
                    : part?.note || '';

                return (
                  <tr
                    key={stu.studentCode}
                    className={
                      isApproved ? 'bg-[#DCFCE7]/30 hover:bg-[#DCFCE7]/50' : 'hover:bg-[#FAF7F5]'
                    }
                  >
                    <td className="py-3 px-4 text-center">
                      <input
                        type="checkbox"
                        aria-label={`Đánh dấu tham gia cho ${stu.studentCode}`}
                        checked={isApproved}
                        onChange={() => handleToggleStudent(stu, isApproved)}
                        className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#DC2626] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-[#1C1917]">
                      {stu.studentCode}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#1C1917]">{stu.fullName}</td>
                    <td className="py-3 px-4 font-mono text-xs text-[#1C1917]">
                      {stu.className}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#78716C]">
                      {part ? (
                        <span className="font-mono font-medium">
                          {part.source} ({part.status})
                        </span>
                      ) : (
                        <span className="text-[#78716C]">Chưa tham gia</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <input
                        type="text"
                        aria-label={`Ghi chú cho ${stu.studentCode}`}
                        value={currentNote}
                        onChange={(e) =>
                          setNoteByStudentCode((prev) => ({
                            ...prev,
                            [stu.studentCode]: e.target.value,
                          }))
                        }
                        placeholder="Nhập ghi chú (VD: Ban tổ chức, bù điểm danh)..."
                        className="w-full min-w-[200px] h-8 px-2.5 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-lg focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                      />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {isApproved ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleUpdateNoteOnly(stu)}
                            className="h-8 px-2.5 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-lg cursor-pointer transition-colors"
                          >
                            Lưu ghi chú
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStudent(stu, true)}
                            className="h-8 px-2.5 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Gỡ</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleStudent(stu, false)}
                          className="h-8 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-lg inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Thêm tham gia</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Form bổ sung nhanh sinh viên lẻ chưa có trong danh sách */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-3">
          <UserPlus className="w-4 h-4 text-[#78716C]" />
          <h3 className="text-sm font-bold text-[#1C1917]">
            Bổ sung nhanh sinh viên mới
          </h3>
        </div>

        {quickError && (
          <div className="mb-4 bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
            {quickError}
          </div>
        )}

        <form
          onSubmit={handleQuickAddManual}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label
              htmlFor="quick-student-code"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Mã sinh viên <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="quick-student-code"
              type="text"
              value={quickCode}
              onChange={(e) => setQuickCode(e.target.value.toUpperCase())}
              placeholder="VD: CT110299"
              className="w-full h-10 px-3 text-xs font-mono uppercase bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            />
          </div>

          <div>
            <label
              htmlFor="quick-student-name"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Họ và tên <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="quick-student-name"
              type="text"
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              placeholder="VD: Đặng Quốc Huy"
              className="w-full h-10 px-3 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            />
          </div>

          <div>
            <label
              htmlFor="quick-student-class"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Lớp <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="quick-student-class"
              type="text"
              value={quickClass}
              onChange={(e) => setQuickClass(e.target.value.toUpperCase())}
              placeholder="VD: CT7B"
              className="w-full h-10 px-3 text-xs font-mono uppercase bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            />
          </div>

          <div>
            <label
              htmlFor="quick-student-note"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Ghi chú
            </label>
            <input
              id="quick-student-note"
              type="text"
              value={quickNote}
              onChange={(e) => setQuickNote(e.target.value)}
              placeholder="VD: Điểm danh bổ sung"
              className="w-full h-10 px-3 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            />
          </div>

          <button
            type="submit"
            className="h-10 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm & Duyệt</span>
          </button>
        </form>
      </div>
    </div>
  );
};

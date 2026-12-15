import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Layers,
  Lock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { EventDoc, EventStatus } from '../../types/models';
import {
  cleanDecimalPoints,
  computeDefaultRegistrationEndAt,
  computeImagesExpireAt,
  formatDateVN,
  formatPoints,
  getEffectiveEventStatus,
  toDateObject,
  toDatetimeLocalInputString,
} from '../../utils/logic';
import {
  GroupedEventListItem,
  groupEventsByGroupId,
} from '../../utils/multiSessionEvents';
import { useServerClock } from '../../utils/serverClock';
import { AdminEventRosterPage } from './AdminEventRosterPage';

const STATUS_NAMES: Record<EventStatus, { label: string; tone: string }> = {
  upcoming: { label: 'Sắp diễn ra', tone: 'text-blue-700 font-semibold' },
  ongoing: { label: 'Đang diễn ra', tone: 'text-emerald-700 font-semibold' },
  reviewing: { label: 'Đang đối soát', tone: 'text-amber-700 font-semibold' },
  finalized: { label: 'Đã chốt danh sách', tone: 'text-slate-600 font-semibold' },
};

interface SessionDraftRow {
  key: string;
  sessionLabel: string;
  eventDateStr: string;
}

export const AdminSemestersEvents: React.FC = () => {
  const {
    semesters,
    selectedSemesterId,
    setSelectedSemesterId,
    events,
    participations,
    createSemester,
    setCurrentSemester,
    createEvent,
    createMultiSessionEvent,
    updateEvent,
    updateEventGroupShared,
    deleteEvent,
    deleteEventGroup,
    finalizeEvent,
  } = useApp();
  const serverNow = useServerClock();

  // State mở trang toàn màn hình "Quản lý danh sách" cho sự kiện đang chọn
  const [rosterEventId, setRosterEventId] = useState<string | null>(null);

  // State tạo học kỳ mới
  const [showSemesterModal, setShowSemesterModal] = useState(false);
  const [newSemesterName, setNewSemesterName] = useState('');
  const [newSemesterIsCurrent, setNewSemesterIsCurrent] = useState(true);
  const [semesterError, setSemesterError] = useState<string | null>(null);

  // State thêm/sửa sự kiện (1 buổi hoặc nhiều buổi)
  const [editingEvent, setEditingEvent] = useState<EventDoc | null>(null);
  const [editingGroup, setEditingGroup] = useState<GroupedEventListItem | null>(null);
  const [showEventModal, setShowEventModal] = useState(false);
  const [createMode, setCreateMode] = useState<'single' | 'multi'>('single');
  const [eventTitle, setEventTitle] = useState('');
  const [eventSemesterId, setEventSemesterId] = useState('');
  const [eventDateStr, setEventDateStr] = useState('');
  const [eventPoints, setEventPoints] = useState<string>('5');
  const [eventStatus, setEventStatus] = useState<EventStatus>('upcoming');
  const [eventDescription, setEventDescription] = useState('');
  const [isRegistrationOpen, setIsRegistrationOpen] = useState<boolean>(true);
  const [regStartStr, setRegStartStr] = useState<string>('');
  const [regEndStr, setRegEndStr] = useState<string>('');
  const [sessionDrafts, setSessionDrafts] = useState<SessionDraftRow[]>([]);
  const [eventError, setEventError] = useState<string | null>(null);
  const [savingEvent, setSavingEvent] = useState<boolean>(false);
  const [confirmPointsChangeNeeded, setConfirmPointsChangeNeeded] = useState(false);

  // Hộp thoại xác nhận xóa sự kiện (1 buổi hoặc cả nhóm)
  const [itemToDelete, setItemToDelete] = useState<GroupedEventListItem | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Hộp thoại xác nhận chốt danh sách tham gia (sự kiện 1 buổi)
  const [eventToFinalize, setEventToFinalize] = useState<EventDoc | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Đếm số lượng sinh viên đã được duyệt tham gia theo từng sự kiện
  const approvedCountByEventId = useMemo(() => {
    const map: Record<string, number> = {};
    participations.forEach((p) => {
      if (
        p.status === 'approved' ||
        p.attendanceLevel === 'full' ||
        p.attendanceLevel === 'half'
      ) {
        map[p.eventId] = (map[p.eventId] || 0) + 1;
      }
    });
    return map;
  }, [participations]);

  const totalRecordCountByEventId = useMemo(() => {
    const map: Record<string, number> = {};
    participations.forEach((p) => {
      map[p.eventId] = (map[p.eventId] || 0) + 1;
    });
    return map;
  }, [participations]);

  const filteredEvents = useMemo(() => {
    return events.filter((e) => !selectedSemesterId || e.semesterId === selectedSemesterId);
  }, [events, selectedSemesterId]);

  const groupedEvents = useMemo(
    () => groupEventsByGroupId(filteredEvents, serverNow),
    [filteredEvents, serverNow]
  );

  // Nếu đang mở trang toàn màn hình "Quản lý danh sách", hiển thị trực tiếp trang đó
  if (rosterEventId) {
    return (
      <AdminEventRosterPage
        eventId={rosterEventId}
        onBack={() => setRosterEventId(null)}
      />
    );
  }

  const buildDefaultSessionDrafts = (baseDate: Date): SessionDraftRow[] => {
    const morning = new Date(baseDate.getTime());
    morning.setHours(8, 0, 0, 0);
    const afternoon = new Date(baseDate.getTime());
    afternoon.setHours(14, 0, 0, 0);
    return [
      {
        key: `s_${Date.now()}_1`,
        sessionLabel: 'Sáng ngày 1',
        eventDateStr: toDatetimeLocalInputString(morning),
      },
      {
        key: `s_${Date.now()}_2`,
        sessionLabel: 'Chiều ngày 1',
        eventDateStr: toDatetimeLocalInputString(afternoon),
      },
    ];
  };

  const openCreateEventModal = () => {
    setEditingEvent(null);
    setEditingGroup(null);
    setCreateMode('single');
    setEventTitle('');
    setEventSemesterId(selectedSemesterId || semesters[0]?.id || '');
    const tomorrow = new Date(serverNow.getTime() + 24 * 60 * 60 * 1000);
    tomorrow.setHours(8, 0, 0, 0);
    setEventDateStr(toDatetimeLocalInputString(tomorrow));
    setSessionDrafts(buildDefaultSessionDrafts(tomorrow));
    setEventPoints('5');
    setEventStatus('upcoming');
    setEventDescription('');
    setIsRegistrationOpen(true);
    setRegStartStr(toDatetimeLocalInputString(serverNow));
    setRegEndStr(
      toDatetimeLocalInputString(computeDefaultRegistrationEndAt(tomorrow))
    );
    setEventError(null);
    setConfirmPointsChangeNeeded(false);
    setShowEventModal(true);
  };

  const openEditItemModal = (item: GroupedEventListItem) => {
    const evt = item.primaryEvent;
    const d = toDateObject(evt.eventDate) || serverNow;
    setEventSemesterId(evt.semesterId);
    setEventPoints(String(evt.points));
    setEventDescription(evt.description);
    setIsRegistrationOpen(
      evt.isRegistrationOpen !== undefined ? evt.isRegistrationOpen : true
    );
    setRegStartStr(toDatetimeLocalInputString(evt.registrationStartAt));
    setRegEndStr(
      toDatetimeLocalInputString(
        evt.registrationEndAt || computeDefaultRegistrationEndAt(d)
      )
    );
    setEventError(null);
    setConfirmPointsChangeNeeded(false);

    if (item.isMultiSession && item.groupId) {
      setEditingGroup(item);
      setEditingEvent(null);
      setEventTitle(item.displayTitle);
    } else {
      setEditingGroup(null);
      setEditingEvent(evt);
      setEventTitle(evt.title);
      setEventDateStr(toDatetimeLocalInputString(d));
      setEventStatus(getEffectiveEventStatus(evt, serverNow));
    }

    setShowEventModal(true);
  };

  const handleAddSessionDraft = () => {
    const last = sessionDrafts[sessionDrafts.length - 1];
    const lastDate = last?.eventDateStr ? new Date(last.eventDateStr) : null;
    const nextDate =
      lastDate && !Number.isNaN(lastDate.getTime())
        ? new Date(lastDate.getTime() + 24 * 60 * 60 * 1000)
        : new Date(serverNow.getTime() + 48 * 60 * 60 * 1000);
    const nextIndex = sessionDrafts.length + 1;
    setSessionDrafts((prev) => [
      ...prev,
      {
        key: `s_${Date.now()}_${nextIndex}`,
        sessionLabel: `Buổi ${nextIndex}`,
        eventDateStr: toDatetimeLocalInputString(nextDate),
      },
    ]);
  };

  const handleRemoveSessionDraft = (key: string) => {
    if (sessionDrafts.length <= 2) return;
    setSessionDrafts((prev) => prev.filter((item) => item.key !== key));
  };

  const handleUpdateSessionDraft = (
    key: string,
    field: 'sessionLabel' | 'eventDateStr',
    value: string
  ) => {
    setSessionDrafts((prev) =>
      prev.map((item) => (item.key === key ? { ...item, [field]: value } : item))
    );
  };

  const handleSaveSemester = async (e: React.FormEvent) => {
    e.preventDefault();
    setSemesterError(null);
    if (!newSemesterName.trim()) {
      setSemesterError('Vui lòng nhập tên học kỳ.');
      return;
    }
    try {
      await createSemester(newSemesterName, newSemesterIsCurrent);
      setNewSemesterName('');
      setShowSemesterModal(false);
      setFeedbackBanner(`Đã tạo học kỳ "${newSemesterName.trim()}".`);
    } catch (err: unknown) {
      setSemesterError(err instanceof Error ? err.message : 'Lỗi khi tạo học kỳ.');
    }
  };

  const getGroupTotalRecords = (item: GroupedEventListItem): number => {
    return item.sessions.reduce((sum, s) => sum + (totalRecordCountByEventId[s.id] || 0), 0);
  };

  const getGroupApprovedRecords = (item: GroupedEventListItem): number => {
    return item.sessions.reduce((sum, s) => sum + (approvedCountByEventId[s.id] || 0), 0);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setEventError(null);

    if (!eventTitle.trim()) {
      setEventError('Vui lòng nhập tên sự kiện.');
      return;
    }
    if (!eventSemesterId) {
      setEventError('Vui lòng chọn học kỳ.');
      return;
    }

    const numericPts = cleanDecimalPoints(eventPoints);
    if (numericPts < 0 || numericPts > 1000) {
      setEventError('Điểm rèn luyện phải từ 0 đến 1000.');
      return;
    }

    const parsedRegStart = regStartStr.trim() ? new Date(regStartStr) : null;
    const parsedRegEnd = regEndStr.trim() ? new Date(regEndStr) : null;
    if (
      parsedRegStart &&
      parsedRegEnd &&
      !Number.isNaN(parsedRegStart.getTime()) &&
      !Number.isNaN(parsedRegEnd.getTime()) &&
      parsedRegEnd.getTime() <= parsedRegStart.getTime()
    ) {
      setEventError('Hạn đóng đăng ký phải sau thời gian mở đăng ký.');
      return;
    }

    // Chế độ sửa thông tin chung của sự kiện nhiều buổi
    if (editingGroup && editingGroup.groupId) {
      const groupRecordCount = getGroupTotalRecords(editingGroup);
      if (
        numericPts !== cleanDecimalPoints(editingGroup.primaryEvent.points) &&
        groupRecordCount > 0 &&
        !confirmPointsChangeNeeded
      ) {
        setConfirmPointsChangeNeeded(true);
        return;
      }

      setSavingEvent(true);
      try {
        await updateEventGroupShared(editingGroup.groupId, {
          groupTitle: eventTitle,
          semesterId: eventSemesterId,
          points: numericPts,
          description: eventDescription,
          isRegistrationOpen,
          registrationStartAt: parsedRegStart,
          registrationEndAt: parsedRegEnd,
        });
        setFeedbackBanner(
          `Đã cập nhật đồng bộ ${editingGroup.sessions.length} buổi của "${eventTitle.trim()}".`
        );
        setShowEventModal(false);
        setConfirmPointsChangeNeeded(false);
      } catch (err: unknown) {
        setEventError(err instanceof Error ? err.message : 'Không thể lưu sự kiện.');
      } finally {
        setSavingEvent(false);
      }
      return;
    }

    // Chế độ tạo mới sự kiện nhiều buổi
    if (!editingEvent && createMode === 'multi') {
      if (sessionDrafts.length < 2) {
        setEventError('Cần tối thiểu 2 buổi.');
        return;
      }
      const parsedSessions: Array<{ sessionLabel: string; eventDate: Date }> = [];
      for (let i = 0; i < sessionDrafts.length; i++) {
        const row = sessionDrafts[i];
        const cleanLabel = row.sessionLabel.trim();
        if (!cleanLabel) {
          setEventError(`Vui lòng nhập tên buổi #${i + 1}.`);
          return;
        }
        const d = new Date(row.eventDateStr);
        if (Number.isNaN(d.getTime())) {
          setEventError(`Ngày diễn ra của "${cleanLabel}" không hợp lệ.`);
          return;
        }
        parsedSessions.push({ sessionLabel: cleanLabel, eventDate: d });
      }

      setSavingEvent(true);
      try {
        await createMultiSessionEvent({
          groupTitle: eventTitle,
          semesterId: eventSemesterId,
          points: numericPts,
          description: eventDescription,
          isRegistrationOpen,
          registrationStartAt: parsedRegStart,
          registrationEndAt: parsedRegEnd,
          sessions: parsedSessions,
        });
        setFeedbackBanner(
          `Đã tạo sự kiện "${eventTitle.trim()}" (${parsedSessions.length} buổi).`
        );
        setShowEventModal(false);
        setConfirmPointsChangeNeeded(false);
      } catch (err: unknown) {
        setEventError(err instanceof Error ? err.message : 'Không thể tạo sự kiện nhiều buổi.');
      } finally {
        setSavingEvent(false);
      }
      return;
    }

    // Chế độ tạo mới hoặc sửa sự kiện 1 buổi
    const parsedDate = new Date(eventDateStr);
    if (Number.isNaN(parsedDate.getTime())) {
      setEventError('Ngày giờ tổ chức không hợp lệ.');
      return;
    }

    if (
      editingEvent &&
      numericPts !== cleanDecimalPoints(editingEvent.points) &&
      (totalRecordCountByEventId[editingEvent.id] || 0) > 0 &&
      !confirmPointsChangeNeeded
    ) {
      setConfirmPointsChangeNeeded(true);
      return;
    }

    setSavingEvent(true);
    try {
      if (editingEvent) {
        await updateEvent(editingEvent.id, {
          title: eventTitle,
          semesterId: eventSemesterId,
          eventDate: parsedDate,
          points: numericPts,
          description: eventDescription,
          status: eventStatus,
          isRegistrationOpen,
          registrationStartAt: parsedRegStart,
          registrationEndAt: parsedRegEnd,
        });
        setFeedbackBanner(`Đã cập nhật sự kiện "${eventTitle.trim()}".`);
      } else {
        await createEvent({
          title: eventTitle,
          semesterId: eventSemesterId,
          eventDate: parsedDate,
          points: numericPts,
          description: eventDescription,
          status: eventStatus,
          isRegistrationOpen,
          registrationStartAt: parsedRegStart,
          registrationEndAt: parsedRegEnd,
        });
        setFeedbackBanner(
          `Đã thêm sự kiện "${eventTitle.trim()}" (+${formatPoints(numericPts)} điểm).`
        );
      }
      setShowEventModal(false);
      setConfirmPointsChangeNeeded(false);
    } catch (err: unknown) {
      setEventError(err instanceof Error ? err.message : 'Không thể lưu sự kiện.');
    } finally {
      setSavingEvent(false);
    }
  };

  const handleConfirmDeleteItem = async () => {
    if (!itemToDelete || deletingItem) return;
    const title = itemToDelete.displayTitle;
    setDeletingItem(true);
    setDeleteError(null);
    try {
      if (itemToDelete.isMultiSession && itemToDelete.groupId) {
        const count = itemToDelete.sessions.length;
        await deleteEventGroup(itemToDelete.groupId);
        setItemToDelete(null);
        setFeedbackBanner(`Đã xóa "${title}" (${count} buổi) cùng toàn bộ danh sách, đơn phúc khảo và ảnh.`);
        return;
      }
      await deleteEvent(itemToDelete.primaryEvent.id);
      setItemToDelete(null);
      setFeedbackBanner(`Đã xóa sự kiện "${title}" cùng toàn bộ danh sách, đơn phúc khảo và ảnh.`);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Không thể xóa sự kiện.');
    } finally {
      setDeletingItem(false);
    }
  };

  const handleConfirmFinalizeEvent = async () => {
    if (!eventToFinalize) return;
    const title = eventToFinalize.title;
    await finalizeEvent(eventToFinalize.id);
    setEventToFinalize(null);
    setFeedbackBanner(`Đã chốt danh sách "${title}".`);
  };

  const activeSemester = semesters.find((s) => s.id === selectedSemesterId);

  const formatGroupDateDisplay = (item: GroupedEventListItem): string => {
    if (!item.isMultiSession) {
      return formatDateVN(item.primaryEvent.eventDate, true);
    }
    const firstDate = formatDateVN(item.sessions[0].eventDate, false);
    const lastDate = formatDateVN(item.sessions[item.sessions.length - 1].eventDate, false);
    return firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
  };

  const editingTargetRecordCount = editingGroup
    ? getGroupTotalRecords(editingGroup)
    : editingEvent
    ? totalRecordCountByEventId[editingEvent.id] || 0
    : 0;
  const editingOriginalPoints = editingGroup
    ? editingGroup.primaryEvent.points
    : editingEvent?.points ?? 0;

  return (
    <div className="space-y-6 text-[#1C1917]">
      {/* Thanh quản lý Học kỳ & Thao tác chính */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="min-w-[260px]">
            <label
              htmlFor="admin-semester-select"
              className="block text-xs font-semibold text-[#78716C] mb-1"
            >
              Học kỳ đang quản lý
            </label>
            <select
              id="admin-semester-select"
              value={selectedSemesterId}
              onChange={(e) => setSelectedSemesterId(e.target.value)}
              className="w-full h-10 px-3 text-sm font-semibold bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isCurrent ? '(Học kỳ hiện tại)' : ''}
                </option>
              ))}
            </select>
          </div>

          {activeSemester && !activeSemester.isCurrent && (
            <button
              type="button"
              onClick={() => setCurrentSemester(activeSemester.id)}
              className="self-start sm:self-end h-10 px-3.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              Đặt làm Học kỳ hiện tại
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSemesterError(null);
              setNewSemesterName('');
              setNewSemesterIsCurrent(true);
              setShowSemesterModal(true);
            }}
            className="self-start sm:self-end h-10 px-3.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm học kỳ mới</span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={openCreateEventModal}
            className="h-10 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Tạo sự kiện mới</span>
          </button>
        </div>
      </div>

      {feedbackBanner && (
        <div
          role="status"
          className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-4 py-3 flex items-center justify-between text-xs text-[#15803D] font-medium"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            <span>{feedbackBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-[#15803D] hover:underline font-semibold px-2 py-0.5 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Bảng danh sách sự kiện theo học kỳ (sự kiện nhiều buổi được gom thành 1 hàng) */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFE6E0] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#1C1917]">
              Danh sách sự kiện ({activeSemester?.name || 'Tất cả'})
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#78716C]">
            {groupedEvents.length} sự kiện
          </span>
        </div>

        {groupedEvents.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-semibold text-[#1C1917] mb-4">
              Chưa có sự kiện nào trong học kỳ này
            </p>
            <button
              type="button"
              onClick={openCreateEventModal}
              className="h-10 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4" />
              <span>Tạo sự kiện đầu tiên</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] text-[11px] font-bold text-[#78716C]">
                  <th className="py-3 px-4">Tên sự kiện</th>
                  <th className="py-3 px-4 whitespace-nowrap">Ngày tổ chức</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Điểm rèn luyện</th>
                  <th className="py-3 px-4 whitespace-nowrap">Trạng thái</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">SV đã tham gia</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Thao tác quản trị</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE6E0] text-sm">
                {groupedEvents.map((item) => {
                  const evt = item.primaryEvent;
                  const approvedCount = getGroupApprovedRecords(item);
                  const totalCount = getGroupTotalRecords(item);
                  const statusMeta = STATUS_NAMES[item.aggregatedStatus];
                  const finalizedSessionsCount = item.sessions.filter(
                    (s) => s.status === 'finalized'
                  ).length;

                  return (
                    <tr key={item.key} className="hover:bg-[#FAF7F5]/70 transition-colors">
                      <td className="py-3.5 px-4 max-w-md">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#1C1917] leading-snug">
                            {item.displayTitle}
                          </span>
                          {item.isMultiSession && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-md bg-[#FFF7ED] text-[#9A3412] border border-[#FED7AA] whitespace-nowrap">
                              <Layers className="w-3 h-3" />
                              <span>{item.sessions.length} buổi</span>
                            </span>
                          )}
                        </div>
                        {!item.isMultiSession && evt.finalizedAt && (
                          <div className="text-[11px] text-[#78716C] font-mono tabular-nums mt-0.5">
                            Đã chốt: {formatDateVN(evt.finalizedAt, true)} · Hạn ảnh:{' '}
                            {formatDateVN(evt.imagesExpireAt)}
                          </div>
                        )}
                        {item.isMultiSession && finalizedSessionsCount > 0 && (
                          <div className="text-[11px] text-[#78716C] font-mono tabular-nums mt-0.5">
                            Đã chốt {finalizedSessionsCount}/{item.sessions.length} buổi
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-[#78716C] whitespace-nowrap">
                        {formatGroupDateDisplay(item)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-[#15803D] whitespace-nowrap">
                        +{formatPoints(evt.points)} điểm
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className={statusMeta.tone}>{statusMeta.label}</span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-[#1C1917] whitespace-nowrap">
                        {approvedCount} / {totalCount} {item.isMultiSession ? 'lượt' : 'SV'}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRosterEventId(evt.id)}
                            title="Mở trang Quản lý danh sách"
                            className="h-8 px-3 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <ClipboardList className="w-3.5 h-3.5" />
                            <span>Quản lý danh sách</span>
                          </button>

                          {!item.isMultiSession && (
                            <button
                              type="button"
                              disabled={evt.status === 'finalized'}
                              onClick={() => setEventToFinalize(evt)}
                              className={`h-8 px-2.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors ${
                                evt.status === 'finalized'
                                  ? 'bg-[#F5F5F4] text-[#A8A29E] border border-[#E7E5E4] cursor-not-allowed'
                                  : 'text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] cursor-pointer'
                              }`}
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Chốt danh sách</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditItemModal(item)}
                            aria-label={`Sửa sự kiện ${item.displayTitle}`}
                            title={item.isMultiSession ? 'Sửa thông tin chung' : 'Chỉnh sửa sự kiện'}
                            className="h-8 w-8 text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setItemToDelete(item);
                            }}
                            aria-label={`Xóa sự kiện ${item.displayTitle}`}
                            title="Xóa sự kiện"
                            className="h-8 w-8 text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal tạo Học kỳ mới */}
      {showSemesterModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-semester-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-md rounded-2xl border border-[#EFE6E0] p-6 shadow-lg">
            <div className="flex items-center justify-between mb-4">
              <h3 id="modal-semester-title" className="text-base font-bold text-[#1C1917]">
                Tạo học kỳ mới
              </h3>
              <button
                type="button"
                onClick={() => setShowSemesterModal(false)}
                aria-label="Đóng hộp thoại tạo học kỳ"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {semesterError && (
              <div className="mb-4 bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                {semesterError}
              </div>
            )}

            <form onSubmit={handleSaveSemester} className="space-y-4">
              <div>
                <label
                  htmlFor="new-semester-name"
                  className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                >
                  Tên học kỳ <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="new-semester-name"
                  type="text"
                  required
                  maxLength={120}
                  value={newSemesterName}
                  onChange={(e) => setNewSemesterName(e.target.value)}
                  placeholder="Ví dụ: Học kỳ 2 - Năm học 2026-2027"
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-[#1C1917] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newSemesterIsCurrent}
                  onChange={(e) => setNewSemesterIsCurrent(e.target.checked)}
                  className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#FEE2E2]"
                />
                <span>Đặt làm học kỳ hiện tại</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSemesterModal(false)}
                  className="h-10 px-4 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-xl cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-10 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl cursor-pointer"
                >
                  Lưu học kỳ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal thêm / sửa Sự kiện */}
      {showEventModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-event-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-xl rounded-2xl border border-[#EFE6E0] p-6 shadow-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 id="modal-event-title" className="text-base font-bold text-[#1C1917]">
                {editingGroup
                  ? `Sửa sự kiện (${editingGroup.sessions.length} buổi)`
                  : editingEvent
                  ? 'Chỉnh sửa sự kiện'
                  : 'Tạo sự kiện mới'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                aria-label="Đóng hộp thoại sự kiện"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Chọn chế độ 1 buổi / Nhiều buổi khi tạo mới */}
            {!editingEvent && !editingGroup && (
              <div
                role="group"
                aria-label="Loại sự kiện"
                className="grid grid-cols-2 gap-1.5 p-1 bg-[#F5EFEA] border border-[#EFE6E0] rounded-xl mb-4"
              >
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('single');
                    setEventError(null);
                  }}
                  className={`h-9 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    createMode === 'single'
                      ? 'bg-[#DC2626] text-white shadow-xs'
                      : 'text-[#57534E] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
                  }`}
                >
                  1 buổi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('multi');
                    setEventError(null);
                  }}
                  className={`h-9 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    createMode === 'multi'
                      ? 'bg-[#DC2626] text-white shadow-xs'
                      : 'text-[#57534E] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
                  }`}
                >
                  Nhiều buổi
                </button>
              </div>
            )}

            {eventError && (
              <div className="mb-4 bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                {eventError}
              </div>
            )}

            {confirmPointsChangeNeeded && (editingEvent || editingGroup) && (
              <div
                role="alert"
                className="mb-4 bg-[#FEF3C7] border border-[#FDE68A] rounded-xl p-4 space-y-2"
              >
                <div className="flex items-center gap-2 text-[#B45309] text-xs font-bold">
                  <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
                  <span>Xác nhận đổi điểm rèn luyện</span>
                </div>
                <p className="text-xs text-[#B45309] leading-relaxed">
                  Đã có <strong className="font-mono">{editingTargetRecordCount}</strong> lượt tham
                  gia. Đổi từ{' '}
                  <strong className="font-mono">+{formatPoints(editingOriginalPoints)}</strong> sang{' '}
                  <strong className="font-mono">+{formatPoints(eventPoints)}</strong> điểm. Bấm xác
                  nhận lần nữa để lưu.
                </p>
              </div>
            )}

            <form onSubmit={handleSaveEvent} className="space-y-4">
              <div>
                <label
                  htmlFor="event-title-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                >
                  Tên sự kiện <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="event-title-input"
                  type="text"
                  required
                  maxLength={200}
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder="Ví dụ: Hội thảo An toàn thông tin & Diễn tập CTF"
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="event-semester-input"
                    className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                  >
                    Học kỳ <span className="text-[#DC2626]">*</span>
                  </label>
                  <select
                    id="event-semester-input"
                    value={eventSemesterId}
                    onChange={(e) => setEventSemesterId(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="event-points-input"
                    className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                  >
                    Điểm rèn luyện <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    id="event-points-input"
                    type="number"
                    step="any"
                    min={0}
                    max={1000}
                    required
                    value={eventPoints}
                    onChange={(e) => {
                      setEventPoints(e.target.value);
                      setConfirmPointsChangeNeeded(false);
                    }}
                    className="w-full h-10 px-3 text-sm font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
              </div>

              {/* Thời gian & Trạng thái riêng cho chế độ 1 buổi */}
              {!editingGroup && (editingEvent || createMode === 'single') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="event-date-input"
                      className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                    >
                      Thời gian tổ chức <span className="text-[#DC2626]">*</span>
                    </label>
                    <input
                      id="event-date-input"
                      type="datetime-local"
                      required
                      value={eventDateStr}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEventDateStr(val);
                        if (!editingEvent && val) {
                          const d = new Date(val);
                          if (!Number.isNaN(d.getTime())) {
                            const defaultEnd = computeDefaultRegistrationEndAt(d);
                            const now = new Date();
                            const safeEnd =
                              defaultEnd.getTime() > now.getTime()
                                ? defaultEnd
                                : d.getTime() > now.getTime()
                                ? d
                                : new Date(now.getTime() + 12 * 60 * 60 * 1000);
                            setRegEndStr(toDatetimeLocalInputString(safeEnd));
                          }
                        }
                      }}
                      className="w-full h-10 px-3 text-sm font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="event-status-input"
                      className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                    >
                      Trạng thái
                    </label>
                    <select
                      id="event-status-input"
                      value={eventStatus}
                      onChange={(e) => setEventStatus(e.target.value as EventStatus)}
                      className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    >
                      <option value="upcoming">Sắp diễn ra</option>
                      <option value="ongoing">Đang diễn ra</option>
                      <option value="reviewing">Đang đối soát</option>
                      <option value="finalized">Đã chốt danh sách</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Danh sách buổi cho chế độ Tạo mới nhiều buổi */}
              {!editingEvent && !editingGroup && createMode === 'multi' && (
                <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1C1917]">
                      Danh sách buổi ({sessionDrafts.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleAddSessionDraft}
                      className="h-8 px-2.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm buổi</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {sessionDrafts.map((row, idx) => (
                      <div
                        key={row.key}
                        className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end bg-[#FFFFFF] border border-[#EFE6E0] rounded-xl p-2.5"
                      >
                        <div>
                          <label
                            htmlFor={`session-label-${idx}`}
                            className="block text-[11px] font-semibold text-[#78716C] mb-1"
                          >
                            Tên buổi {idx + 1} <span className="text-[#DC2626]">*</span>
                          </label>
                          <input
                            id={`session-label-${idx}`}
                            type="text"
                            required
                            maxLength={100}
                            value={row.sessionLabel}
                            onChange={(e) =>
                              handleUpdateSessionDraft(row.key, 'sessionLabel', e.target.value)
                            }
                            placeholder="Sáng ngày 1"
                            className="w-full h-9 px-2.5 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-lg focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`session-date-${idx}`}
                            className="block text-[11px] font-semibold text-[#78716C] mb-1"
                          >
                            Ngày diễn ra <span className="text-[#DC2626]">*</span>
                          </label>
                          <input
                            id={`session-date-${idx}`}
                            type="datetime-local"
                            required
                            value={row.eventDateStr}
                            onChange={(e) =>
                              handleUpdateSessionDraft(row.key, 'eventDateStr', e.target.value)
                            }
                            className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-lg focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={sessionDrafts.length <= 2}
                          onClick={() => handleRemoveSessionDraft(row.key)}
                          aria-label={`Xóa buổi ${idx + 1}`}
                          className="h-9 w-9 text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border-[#E7E5E4] border border-[#FECACA] rounded-lg inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Khung cài đặt nhanh Thời gian đăng ký */}
              <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1C1917]">Cổng đăng ký</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1C1917] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isRegistrationOpen}
                      onChange={(e) => setIsRegistrationOpen(e.target.checked)}
                      className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#FEE2E2]"
                    />
                    <span>Mở đăng ký</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="modal-reg-start"
                      className="block text-[11px] font-semibold text-[#78716C] mb-1"
                    >
                      Mở đăng ký
                    </label>
                    <input
                      id="modal-reg-start"
                      type="datetime-local"
                      value={regStartStr}
                      onChange={(e) => setRegStartStr(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-lg focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-reg-end"
                      className="block text-[11px] font-semibold text-[#78716C] mb-1"
                    >
                      Đóng đăng ký
                    </label>
                    <input
                      id="modal-reg-end"
                      type="datetime-local"
                      value={regEndStr}
                      onChange={(e) => setRegEndStr(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-lg focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="event-desc-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                >
                  Mô tả sự kiện
                </label>
                <textarea
                  id="event-desc-input"
                  rows={3}
                  maxLength={3000}
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  placeholder="Địa điểm, đối tượng tham gia, lưu ý..."
                  className="w-full p-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEventModal(false)}
                  className="h-10 px-4 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-xl cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingEvent}
                  className="h-10 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl cursor-pointer"
                >
                  {savingEvent
                    ? 'Đang lưu...'
                    : confirmPointsChangeNeeded
                    ? 'Xác nhận lưu thay đổi điểm'
                    : editingEvent || editingGroup
                    ? 'Lưu cập nhật'
                    : createMode === 'multi'
                    ? `Tạo sự kiện (${sessionDrafts.length} buổi)`
                    : 'Tạo sự kiện'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận Xóa sự kiện */}
      {itemToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-md rounded-2xl border border-[#EFE6E0] p-6 shadow-lg">
            <div className="flex items-center gap-3 text-[#DC2626] mb-3">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-[#1C1917]">Xác nhận xóa sự kiện</h3>
            </div>
            <p className="text-sm text-[#78716C] leading-relaxed mb-4">
              Xóa <strong className="text-[#1C1917]">"{itemToDelete.displayTitle}"</strong>
              {itemToDelete.isMultiSession
                ? ` (${itemToDelete.sessions.length} buổi)`
                : ''}
              ?
              <span className="block mt-2 text-[#DC2626] font-medium">
                Toàn bộ danh sách điểm danh, đơn phúc khảo và ảnh của sự kiện này sẽ bị xóa vĩnh
                viễn. Không ảnh hưởng đến tài khoản sinh viên.
              </span>
            </p>
            {deleteError && (
              <div
                role="alert"
                className="mb-4 bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs font-medium"
              >
                {deleteError}
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => {
                  setDeleteError(null);
                  setItemToDelete(null);
                }}
                className="h-10 px-4 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:opacity-50 border border-[#FED7AA] rounded-xl cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingItem}
                onClick={handleConfirmDeleteItem}
                className="h-10 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl cursor-pointer"
              >
                {deletingItem ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận Chốt danh sách tham gia (sự kiện 1 buổi) */}
      {eventToFinalize && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-md rounded-2xl border border-[#EFE6E0] p-6 shadow-lg">
            <div className="flex items-center gap-3 text-[#DC2626] mb-3">
              <Lock className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold text-[#1C1917]">Chốt danh sách tham gia</h3>
            </div>
            <p className="text-sm text-[#78716C] leading-relaxed mb-4">
              Chuyển <strong className="text-[#1C1917]">"{eventToFinalize.title}"</strong> sang{' '}
              <span className="font-mono font-semibold text-[#1C1917]">finalized</span>.
            </p>
            <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3.5 text-xs text-[#78716C] space-y-1.5 mb-5">
              <div>
                • SV đã duyệt:{' '}
                <strong className="font-mono text-[#1C1917]">
                  {approvedCountByEventId[eventToFinalize.id] || 0} SV
                </strong>
              </div>
              <div>
                • Điểm sự kiện:{' '}
                <strong className="font-mono text-[#15803D]">
                  +{formatPoints(eventToFinalize.points)} điểm
                </strong>
              </div>
              <div>
                • Hạn lưu ảnh:{' '}
                <strong className="font-mono text-[#1C1917]">
                  {formatDateVN(computeImagesExpireAt(new Date()), true)}
                </strong>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEventToFinalize(null)}
                className="h-10 px-4 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-xl cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmFinalizeEvent}
                className="h-10 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl cursor-pointer"
              >
                Xác nhận chốt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};


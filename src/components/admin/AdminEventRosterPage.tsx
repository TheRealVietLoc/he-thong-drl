import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Plus,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  EventDoc,
  EventStatus,
  ExcelParsedRow,
  ExcelParseResult,
  MilestoneReviewStatus,
  ParticipationDoc,
} from '../../types/models';
import {
  cleanDecimalPoints,
  computeDefaultRegistrationEndAt,
  computeImagesExpireAt,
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
  isValidStudentCodeFormat,
  normalizeStudentCode,
  parseAttendanceSheetRows,
  resolveManualGateCloseUpdate,
  toDateObject,
  toDatetimeLocalInputString,
} from '../../utils/logic';
import {
  exportEventAttendanceExcel,
  exportEventRegistrationExcel,
  exportMultiSessionAttendanceExcel,
  exportMultiSessionRegistrationExcel,
  hasPendingParticipation,
} from '../../utils/exportEventExcel';
import {
  getGroupDisplayTitle,
  getGroupSessions,
  getSessionDisplayLabel,
} from '../../utils/multiSessionEvents';
import { useServerClock } from '../../utils/serverClock';

interface Props {
  eventId: string;
  onBack: () => void;
}

type RosterMainTab = 'registrations' | 'checkinout';
type CheckInOutFilterPill = 'all' | 'full' | 'half' | 'none' | 'pending';

interface LightboxPhotoItem {
  studentCode: string;
  fullName: string;
  className: string;
  milestone: 'checkin' | 'checkout';
  photoUrl: string;
  capturedAt: unknown;
  milestoneStatus: MilestoneReviewStatus;
}

const SAMPLE_SHEET_AOA: unknown[][] = [
  ['DANH SÁCH SINH VIÊN THAM GIA SỰ KIỆN RÈN LUYỆN HỌC VIỆN KỸ THUẬT MẬT MÃ'],
  ['Đơn vị tổ chức: Đoàn Thanh niên & Phòng Công tác Sinh viên - ACTVN'],
  [],
  ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú'],
  [1, 'ct110159', 'Trần Hoàng Bảo', 'CT7A', 'X', 'Tham gia đầy đủ'],
  [2, 'AT190204', 'Lê Thu Hà', 'AT19B', 'x', 'Đặt câu hỏi thảo luận'],
  [3, 'AT190315', 'Phạm Quốc Khánh', 'AT19B', 'X', 'Báo cáo viên sinh viên'],
  [4, 'DT060118', 'Vũ Ngọc Ánh', 'DT6A', '', 'Vắng có phép'],
  [5, 'CT110501', 'Hoàng Đức Minh', 'CT7B', 'X', 'Sinh viên mới từ Excel'],
];

export const AdminEventRosterPage: React.FC<Props> = ({ eventId, onBack }) => {
  const {
    events,
    semesters,
    users,
    participations,
    updateEventRegistrationSettings,
    updateEventMilestoneSettings,
    updateEventSessionDetails,
    finalizeEvent,
    fetchGroupParticipations,
    reviewStudentMilestonePhoto,
    batchApproveEventPendingPhotos,
    upsertManualParticipation,
    removeParticipation,
    importExcelParticipations,
  } = useApp();
  const serverNow = useServerClock();

  const [activeEventId, setActiveEventId] = useState<string>(eventId);
  useEffect(() => {
    setActiveEventId(eventId);
  }, [eventId]);

  const currentEvent = useMemo(
    () => events.find((e) => e.id === activeEventId) || events.find((e) => e.id === eventId) || null,
    [events, activeEventId, eventId]
  );

  const groupSessions = useMemo(
    () => getGroupSessions(events, currentEvent),
    [events, currentEvent]
  );
  const isMultiSession = groupSessions.length > 1;

  const participantCountByEventId = useMemo(() => {
    const map: Record<string, number> = {};
    participations.forEach((p) => {
      map[p.eventId] = (map[p.eventId] || 0) + 1;
    });
    return map;
  }, [participations]);

  const semesterName = useMemo(() => {
    if (!currentEvent) return '';
    return semesters.find((s) => s.id === currentEvent.semesterId)?.name || '';
  }, [currentEvent, semesters]);

  const [activeTab, setActiveTab] = useState<RosterMainTab>('registrations');
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // --- STATE TAB 1: CÀI ĐẶT ĐĂNG KÝ & TÌM KIẾM ---
  const [isRegOpenToggle, setIsRegOpenToggle] = useState<boolean>(() =>
    currentEvent?.isRegistrationOpen !== undefined
      ? Boolean(currentEvent.isRegistrationOpen)
      : true
  );
  const [regStartStr, setRegStartStr] = useState<string>(() =>
    toDatetimeLocalInputString(currentEvent?.registrationStartAt || serverNow)
  );
  const [regEndStr, setRegEndStr] = useState<string>(() =>
    toDatetimeLocalInputString(
      currentEvent?.registrationEndAt ||
        (currentEvent ? computeDefaultRegistrationEndAt(currentEvent.eventDate) : serverNow)
    )
  );
  const [regSearch, setRegSearch] = useState<string>('');
  const [savingRegSettings, setSavingRegSettings] = useState<boolean>(false);

  // --- STATE TAB 2: CÀI ĐẶT CHECK-IN / CHECK-OUT & BẢNG TỔNG HỢP ---
  const [isCiOpenToggle, setIsCiOpenToggle] = useState<boolean>(() =>
    currentEvent ? evaluateCheckInWindow(currentEvent, serverNow).isOpen : false
  );
  const [ciStartStr, setCiStartStr] = useState<string>(() =>
    toDatetimeLocalInputString(currentEvent?.checkInStartAt)
  );
  const [ciEndStr, setCiEndStr] = useState<string>(() => {
    if (currentEvent?.checkInEndAt) {
      return toDatetimeLocalInputString(currentEvent.checkInEndAt);
    }
    const start = toDateObject(currentEvent?.checkInStartAt);
    if (start && currentEvent?.checkInDurationMinutes) {
      return toDatetimeLocalInputString(
        new Date(start.getTime() + currentEvent.checkInDurationMinutes * 60000)
      );
    }
    return '';
  });
  const [savingCiSettings, setSavingCiSettings] = useState<boolean>(false);

  const [isCoOpenToggle, setIsCoOpenToggle] = useState<boolean>(() =>
    currentEvent ? evaluateCheckOutWindow(currentEvent, serverNow).isOpen : false
  );
  const [coStartStr, setCoStartStr] = useState<string>(() =>
    toDatetimeLocalInputString(currentEvent?.checkOutStartAt)
  );
  const [coEndStr, setCoEndStr] = useState<string>(() => {
    if (currentEvent?.checkOutEndAt) {
      return toDatetimeLocalInputString(currentEvent.checkOutEndAt);
    }
    const start = toDateObject(currentEvent?.checkOutStartAt);
    if (start && currentEvent?.checkOutDurationMinutes) {
      return toDatetimeLocalInputString(
        new Date(start.getTime() + currentEvent.checkOutDurationMinutes * 60000)
      );
    }
    return '';
  });
  const [savingCoSettings, setSavingCoSettings] = useState<boolean>(false);

  // Đồng bộ lại các ô cài đặt khi chuyển sang buổi khác
  useEffect(() => {
    if (!currentEvent) return;
    setIsRegOpenToggle(
      currentEvent.isRegistrationOpen !== undefined ? Boolean(currentEvent.isRegistrationOpen) : true
    );
    setRegStartStr(toDatetimeLocalInputString(currentEvent.registrationStartAt));
    setRegEndStr(
      toDatetimeLocalInputString(
        currentEvent.registrationEndAt || computeDefaultRegistrationEndAt(currentEvent.eventDate)
      )
    );
    setCiStartStr(toDatetimeLocalInputString(currentEvent.checkInStartAt));
    if (currentEvent.checkInEndAt) {
      setCiEndStr(toDatetimeLocalInputString(currentEvent.checkInEndAt));
    } else {
      const ciStart = toDateObject(currentEvent.checkInStartAt);
      setCiEndStr(
        ciStart && currentEvent.checkInDurationMinutes
          ? toDatetimeLocalInputString(
              new Date(ciStart.getTime() + currentEvent.checkInDurationMinutes * 60000)
            )
          : ''
      );
    }
    setCoStartStr(toDatetimeLocalInputString(currentEvent.checkOutStartAt));
    if (currentEvent.checkOutEndAt) {
      setCoEndStr(toDatetimeLocalInputString(currentEvent.checkOutEndAt));
    } else {
      const coStart = toDateObject(currentEvent.checkOutStartAt);
      setCoEndStr(
        coStart && currentEvent.checkOutDurationMinutes
          ? toDatetimeLocalInputString(
              new Date(coStart.getTime() + currentEvent.checkOutDurationMinutes * 60000)
            )
          : ''
      );
    }
    setLightboxIndex(null);
  }, [currentEvent?.id]);

  const ciOpenNow = currentEvent ? evaluateCheckInWindow(currentEvent, serverNow).isOpen : false;
  const coOpenNow = currentEvent ? evaluateCheckOutWindow(currentEvent, serverNow).isOpen : false;

  useEffect(() => {
    setIsCiOpenToggle(ciOpenNow);
  }, [ciOpenNow]);

  useEffect(() => {
    setIsCoOpenToggle(coOpenNow);
  }, [coOpenNow]);

  const [cioSearch, setCioSearch] = useState<string>('');
  const [cioFilter, setCioFilter] = useState<CheckInOutFilterPill>('all');
  const [batchApproving, setBatchApproving] = useState<boolean>(false);
  const [reviewingAction, setReviewingAction] = useState<{
    key: string;
    decision: 'approved' | 'rejected';
  } | null>(null);

  // --- STATE LIGHTBOX XEM ẢNH PHÓNG TO ---
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxError, setLightboxError] = useState<string | null>(null);

  // --- STATE MODAL ĐIỂM DANH THỦ CÔNG ---
  const [showManualModal, setShowManualModal] = useState<boolean>(false);
  const [manualCode, setManualCode] = useState<string>('');
  const [manualName, setManualName] = useState<string>('');
  const [manualClass, setManualClass] = useState<string>('');
  const [manualMaxPoints, setManualMaxPoints] = useState<string>('');
  const [manualLevel, setManualLevel] = useState<'full' | 'half' | 'none'>('full');
  const [manualEditingExistingUnapproved, setManualEditingExistingUnapproved] =
    useState<boolean>(false);
  const [manualNote, setManualNote] = useState<string>('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSaving, setManualSaving] = useState<boolean>(false);

  // --- STATE MODAL IMPORT EXCEL ---
  const [showExcelModal, setShowExcelModal] = useState<boolean>(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<ExcelParseResult | null>(null);
  const [previewRows, setPreviewRows] = useState<ExcelParsedRow[]>([]);
  const [excelSaving, setExcelSaving] = useState<boolean>(false);
  const [excelError, setExcelError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- STATE XUẤT EXCEL ---
  const [showExportPendingConfirm, setShowExportPendingConfirm] = useState<boolean>(false);
  const [exportingType, setExportingType] = useState<'registrations' | 'attendance' | null>(null);
  const pendingAttendancePartsRef = useRef<ParticipationDoc[] | null>(null);

  // --- STATE SỬA & CHỐT RIÊNG 1 BUỔI ---
  const [showEditSessionModal, setShowEditSessionModal] = useState<boolean>(false);
  const [editSessionLabel, setEditSessionLabel] = useState<string>('');
  const [editSessionDateStr, setEditSessionDateStr] = useState<string>('');
  const [editSessionStatus, setEditSessionStatus] = useState<EventStatus>('upcoming');
  const [editSessionError, setEditSessionError] = useState<string | null>(null);
  const [savingSessionEdit, setSavingSessionEdit] = useState<boolean>(false);
  const [showFinalizeSessionModal, setShowFinalizeSessionModal] = useState<boolean>(false);

  // Danh sách bản ghi của sự kiện (hoặc buổi) hiện tại
  const currentEventId = currentEvent?.id || activeEventId;
  const eventParticipations = useMemo(() => {
    return participations
      .filter((p) => p.eventId === currentEventId)
      .sort((a, b) => a.studentCode.localeCompare(b.studentCode));
  }, [participations, currentEventId]);

  // Lọc tìm kiếm cho Tab 1 (Danh sách đăng kí)
  const filteredRegistrationRows = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return eventParticipations.filter((p) => {
      if (!q) return true;
      return (
        p.studentCode.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.className.toLowerCase().includes(q)
      );
    });
  }, [eventParticipations, regSearch]);

  // Tính toán trạng thái chi tiết cho từng dòng ở Tab 2 (Check in/out)
  const enrichedCheckInOutRows = useMemo(() => {
    const basePoints = currentEvent ? cleanDecimalPoints(currentEvent.points) : 0;
    return eventParticipations.map((p) => {
      const ciStatus: MilestoneReviewStatus =
        p.checkInStatus ||
        (p.checkInPhotoUrl || p.checkInPhotoPath || p.checkInAt
          ? p.status === 'approved'
            ? 'approved'
            : p.status === 'rejected'
            ? 'rejected'
            : 'pending_review'
          : 'none');

      const coStatus: MilestoneReviewStatus =
        p.checkOutStatus ||
        (p.checkOutPhotoUrl || p.checkOutPhotoPath || p.checkOutAt
          ? p.status === 'approved'
            ? 'approved'
            : p.status === 'rejected'
            ? 'rejected'
            : 'pending_review'
          : 'none');

      const summary = getParticipationResultSummary(p, basePoints);
      const hasPending =
        ciStatus === 'pending_review' ||
        coStatus === 'pending_review' ||
        p.status === 'pending_review';
      const hasCheckedInOrOut =
        ciStatus !== 'none' ||
        coStatus !== 'none' ||
        Boolean(p.checkInAt) ||
        Boolean(p.checkOutAt) ||
        summary.attendanceLevel !== 'none';

      return {
        participation: p,
        ciStatus,
        coStatus,
        summary,
        hasPending,
        hasCheckedInOrOut,
      };
    });
  }, [eventParticipations, currentEvent]);

  // Số lượng cho các nút lọc (Filter pills) ở Tab 2
  const filterCounts = useMemo(() => {
    let full = 0;
    let half = 0;
    let none = 0;
    let pending = 0;

    enrichedCheckInOutRows.forEach((item) => {
      if (item.summary.attendanceLevel === 'full') full++;
      else if (item.summary.attendanceLevel === 'half') half++;
      else none++;

      if (item.hasPending) pending++;
    });

    return {
      all: enrichedCheckInOutRows.length,
      full,
      half,
      none,
      pending,
    };
  }, [enrichedCheckInOutRows]);

  const filteredCheckInOutRows = useMemo(() => {
    const q = cioSearch.trim().toLowerCase();
    return enrichedCheckInOutRows.filter((item) => {
      if (cioFilter === 'full' && item.summary.attendanceLevel !== 'full') return false;
      if (cioFilter === 'half' && item.summary.attendanceLevel !== 'half') return false;
      if (cioFilter === 'none' && item.summary.attendanceLevel !== 'none') return false;
      if (cioFilter === 'pending' && !item.hasPending) return false;

      if (!q) return true;
      const p = item.participation;
      return (
        p.studentCode.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.className.toLowerCase().includes(q)
      );
    });
  }, [enrichedCheckInOutRows, cioFilter, cioSearch]);

  // Danh sách toàn bộ các ảnh hiện có trong bảng để điều hướng Trước/Sau trong Lightbox
  const lightboxItems = useMemo(() => {
    const list: LightboxPhotoItem[] = [];
    filteredCheckInOutRows.forEach(({ participation: p, ciStatus, coStatus }) => {
      if (p.checkInPhotoUrl) {
        list.push({
          studentCode: p.studentCode,
          fullName: p.fullName,
          className: p.className,
          milestone: 'checkin',
          photoUrl: p.checkInPhotoUrl,
          capturedAt: p.checkInAt,
          milestoneStatus: ciStatus,
        });
      }
      if (p.checkOutPhotoUrl) {
        list.push({
          studentCode: p.studentCode,
          fullName: p.fullName,
          className: p.className,
          milestone: 'checkout',
          photoUrl: p.checkOutPhotoUrl,
          capturedAt: p.checkOutAt,
          milestoneStatus: coStatus,
        });
      }
    });
    return list;
  }, [filteredCheckInOutRows]);

  if (!currentEvent) {
    return (
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-8 text-center space-y-4">
        <p className="text-sm font-semibold text-[#1C1917]">
          Không tìm thấy sự kiện hoặc sự kiện đã bị xóa.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="h-10 px-4 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại danh sách sự kiện</span>
        </button>
      </div>
    );
  }

  const regWindowState = evaluateEventRegistrationWindow(currentEvent, serverNow);
  const ciWindowState = evaluateCheckInWindow(currentEvent, serverNow);
  const coWindowState = evaluateCheckOutWindow(currentEvent, serverNow);

  // Lưu cài đặt thời gian đăng ký (Tab 1)
  const handleSaveRegistrationSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    setErrorMsg(null);

    const parsedStart = regStartStr.trim() ? new Date(regStartStr) : null;
    const parsedEnd = regEndStr.trim() ? new Date(regEndStr) : null;
    if (parsedStart && Number.isNaN(parsedStart.getTime())) {
      setErrorMsg('Thời gian mở đăng ký không hợp lệ.');
      return;
    }
    if (parsedEnd && Number.isNaN(parsedEnd.getTime())) {
      setErrorMsg('Thời gian đóng đăng ký không hợp lệ.');
      return;
    }

    setSavingRegSettings(true);
    try {
      await updateEventRegistrationSettings(currentEvent.id, {
        isRegistrationOpen: isRegOpenToggle,
        registrationStartAt: parsedStart,
        registrationEndAt: parsedEnd,
      });
      setBannerMsg('Đã lưu cài đặt thời gian mở/đóng đăng ký sự kiện.');
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      setSavingRegSettings(false);
    }
  };

  // Bật / Tắt thủ công cổng Check-in hoặc Check-out đồng bộ với lịch hẹn
  const handleToggleManualGate = async (
    milestone: 'checkin' | 'checkout',
    nextChecked: boolean
  ) => {
    setBannerMsg(null);
    setErrorMsg(null);

    if (milestone === 'checkin') {
      setIsCiOpenToggle(nextChecked);
    } else {
      setIsCoOpenToggle(nextChecked);
    }

    if (nextChecked) {
      // Nếu bật lại khi khung giờ cũ trong ô nhập đã hết hạn, xóa khung giờ cũ để mở thủ công
      const endRaw = milestone === 'checkin' ? ciEndStr : coEndStr;
      const parsedEnd = endRaw.trim() ? new Date(endRaw) : null;
      if (parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd.getTime() <= serverNow.getTime()) {
        if (milestone === 'checkin') {
          setCiStartStr('');
          setCiEndStr('');
        } else {
          setCoStartStr('');
          setCoEndStr('');
        }
      }
      return;
    }

    // Khi Admin tích tắt thủ công lúc cổng đang mở hoặc đang có lịch hẹn
    const existingStart =
      milestone === 'checkin' ? currentEvent.checkInStartAt : currentEvent.checkOutStartAt;
    const existingEnd =
      milestone === 'checkin' ? currentEvent.checkInEndAt : currentEvent.checkOutEndAt;
    const isGateActiveOrScheduled =
      (milestone === 'checkin' ? ciWindowState.isOpen : coWindowState.isOpen) ||
      Boolean(existingStart) ||
      Boolean(existingEnd);

    if (!isGateActiveOrScheduled) {
      return;
    }

    const resolved = resolveManualGateCloseUpdate({
      startAt: existingStart,
      endAt: existingEnd,
      serverNow,
    });

    if (milestone === 'checkin') {
      setCiStartStr(resolved.nextStartAt ? toDatetimeLocalInputString(resolved.nextStartAt) : '');
      setCiEndStr(resolved.nextEndAt ? toDatetimeLocalInputString(resolved.nextEndAt) : '');
      setSavingCiSettings(true);
    } else {
      setCoStartStr(resolved.nextStartAt ? toDatetimeLocalInputString(resolved.nextStartAt) : '');
      setCoEndStr(resolved.nextEndAt ? toDatetimeLocalInputString(resolved.nextEndAt) : '');
      setSavingCoSettings(true);
    }

    try {
      await updateEventMilestoneSettings(currentEvent.id, milestone, {
        isOpen: false,
        startAt: resolved.nextStartAt,
        endAt: resolved.nextEndAt,
        manualClose: true,
      });
      setBannerMsg(
        `Đã đóng cổng ${milestone === 'checkin' ? 'Check-in' : 'Check-out'}.`
      );
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      if (milestone === 'checkin') setSavingCiSettings(false);
      else setSavingCoSettings(false);
    }
  };

  // Lưu cài đặt thời gian Check-in hoặc Check-out (Tab 2)
  const handleSaveMilestoneSettings = async (milestone: 'checkin' | 'checkout') => {
    setBannerMsg(null);
    setErrorMsg(null);

    const isOpen = milestone === 'checkin' ? isCiOpenToggle : isCoOpenToggle;
    const startRaw = milestone === 'checkin' ? ciStartStr : coStartStr;
    const endRaw = milestone === 'checkin' ? ciEndStr : coEndStr;

    const parsedStart = startRaw.trim() ? new Date(startRaw) : null;
    const parsedEnd = endRaw.trim() ? new Date(endRaw) : null;
    if (parsedStart && Number.isNaN(parsedStart.getTime())) {
      setErrorMsg('Thời gian mở không hợp lệ.');
      return;
    }
    if (parsedEnd && Number.isNaN(parsedEnd.getTime())) {
      setErrorMsg('Thời gian đóng không hợp lệ.');
      return;
    }

    const gateCurrentlyOpen =
      milestone === 'checkin' ? ciWindowState.isOpen : coWindowState.isOpen;
    const manualClose = !isOpen && gateCurrentlyOpen;

    if (manualClose) {
      const resolved = resolveManualGateCloseUpdate({
        startAt: parsedStart,
        endAt: parsedEnd,
        serverNow,
      });
      if (milestone === 'checkin') {
        setCiStartStr(
          resolved.nextStartAt ? toDatetimeLocalInputString(resolved.nextStartAt) : ''
        );
        setCiEndStr(
          resolved.nextEndAt ? toDatetimeLocalInputString(resolved.nextEndAt) : ''
        );
      } else {
        setCoStartStr(
          resolved.nextStartAt ? toDatetimeLocalInputString(resolved.nextStartAt) : ''
        );
        setCoEndStr(
          resolved.nextEndAt ? toDatetimeLocalInputString(resolved.nextEndAt) : ''
        );
      }
    }

    if (milestone === 'checkin') setSavingCiSettings(true);
    else setSavingCoSettings(true);

    try {
      await updateEventMilestoneSettings(currentEvent.id, milestone, {
        isOpen,
        startAt: parsedStart,
        endAt: parsedEnd,
        manualClose,
      });
      setBannerMsg(
        `Đã lưu cài đặt cổng ${milestone === 'checkin' ? 'Check-in' : 'Check-out'}.`
      );
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      if (milestone === 'checkin') setSavingCiSettings(false);
      else setSavingCoSettings(false);
    }
  };

  // Duyệt hoặc Từ chối từng mốc ảnh (Check-in / Check-out) theo cơ chế Xóa trước - Cập nhật sau
  const handleReviewMilestone = async (
    studentCode: string,
    milestone: 'checkin' | 'checkout',
    decision: 'approved' | 'rejected'
  ): Promise<boolean> => {
    setBannerMsg(null);
    setErrorMsg(null);
    setLightboxError(null);
    const key = `${studentCode}_${milestone}`;
    setReviewingAction({ key, decision });
    try {
      await reviewStudentMilestonePhoto({
        eventId: currentEvent.id,
        studentCode,
        milestone,
        decision,
      });
      setBannerMsg(
        decision === 'approved'
          ? `Đã duyệt ảnh ${milestone === 'checkin' ? 'Check-in' : 'Check-out'} của SV ${studentCode}.`
          : `Đã từ chối và xóa ảnh ${milestone === 'checkin' ? 'Check-in' : 'Check-out'} của SV ${studentCode}.`
      );
      return true;
    } catch (err: unknown) {
      const msg = formatUserFacingErrorMessage(err);
      setErrorMsg(msg);
      setLightboxError(msg);
      return false;
    } finally {
      setReviewingAction(null);
    }
  };

  // Duyệt hàng loạt các ảnh đang chờ duyệt
  const handleBatchApprove = async () => {
    setBannerMsg(null);
    setErrorMsg(null);
    setBatchApproving(true);
    try {
      const res = await batchApproveEventPendingPhotos(currentEvent.id);
      if (res.approvedCount === 0) {
        setBannerMsg('Hiện không có ảnh nào đang ở trạng thái chờ duyệt.');
      } else {
        setBannerMsg(
          `Đã duyệt hàng loạt thành công cho ${res.approvedCount} sinh viên có ảnh chờ duyệt.`
        );
      }
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      setBatchApproving(false);
    }
  };

  // Xuất Excel Loại 1: Danh sách đăng ký (5 cột chuẩn; nhiều buổi -> nhiều sheet)
  const handleExportRegistrationsExcel = async () => {
    setBannerMsg(null);
    setErrorMsg(null);
    setExportingType('registrations');
    try {
      if (isMultiSession) {
        const groupParts = await fetchGroupParticipations(groupSessions.map((s) => s.id));
        const result = await exportMultiSessionRegistrationExcel(groupSessions, groupParts);
        setBannerMsg(
          `Đã xuất Excel danh sách đăng ký (${result.sheetCount} buổi · ${result.rowCount} lượt).`
        );
      } else {
        const result = await exportEventRegistrationExcel(currentEvent, eventParticipations);
        setBannerMsg(`Đã xuất Excel danh sách đăng ký (${result.rowCount} sinh viên).`);
      }
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      setExportingType(null);
    }
  };

  // Thực thi xuất Excel Loại 2: Danh sách tham gia đầy đủ trạng thái (6 cột chuẩn; nhiều buổi -> nhiều sheet)
  const executeExportAttendanceExcel = async (preloadedParts?: ParticipationDoc[] | null) => {
    setShowExportPendingConfirm(false);
    setBannerMsg(null);
    setErrorMsg(null);
    setExportingType('attendance');
    try {
      if (isMultiSession) {
        const groupParts =
          preloadedParts ||
          pendingAttendancePartsRef.current ||
          (await fetchGroupParticipations(groupSessions.map((s) => s.id)));
        pendingAttendancePartsRef.current = null;
        const result = await exportMultiSessionAttendanceExcel(groupSessions, groupParts);
        setBannerMsg(
          `Đã xuất Excel danh sách tham gia (${result.sheetCount} buổi · ${result.rowCount} lượt).`
        );
      } else {
        const result = await exportEventAttendanceExcel(currentEvent, eventParticipations);
        setBannerMsg(`Đã xuất Excel danh sách tham gia (${result.rowCount} sinh viên).`);
      }
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      setExportingType(null);
    }
  };

  const handleExportExcel = async () => {
    setBannerMsg(null);
    setErrorMsg(null);
    if (isMultiSession) {
      setExportingType('attendance');
      try {
        const groupParts = await fetchGroupParticipations(groupSessions.map((s) => s.id));
        if (hasPendingParticipation(groupParts)) {
          pendingAttendancePartsRef.current = groupParts;
          setExportingType(null);
          setShowExportPendingConfirm(true);
          return;
        }
        await executeExportAttendanceExcel(groupParts);
      } catch (err: unknown) {
        setErrorMsg(formatUserFacingErrorMessage(err));
        setExportingType(null);
      }
      return;
    }

    if (hasPendingParticipation(eventParticipations)) {
      setShowExportPendingConfirm(true);
      return;
    }
    void executeExportAttendanceExcel();
  };

  const openEditSessionModal = () => {
    setEditSessionLabel(getSessionDisplayLabel(currentEvent));
    setEditSessionDateStr(
      toDatetimeLocalInputString(toDateObject(currentEvent.eventDate) || serverNow)
    );
    setEditSessionStatus(getEffectiveEventStatus(currentEvent, serverNow));
    setEditSessionError(null);
    setShowEditSessionModal(true);
  };

  const handleSaveSessionEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditSessionError(null);
    if (!editSessionLabel.trim()) {
      setEditSessionError('Vui lòng nhập tên buổi.');
      return;
    }
    const parsedDate = new Date(editSessionDateStr);
    if (Number.isNaN(parsedDate.getTime())) {
      setEditSessionError('Ngày diễn ra không hợp lệ.');
      return;
    }
    setSavingSessionEdit(true);
    try {
      await updateEventSessionDetails(currentEvent.id, {
        sessionLabel: editSessionLabel.trim(),
        eventDate: parsedDate,
        status: editSessionStatus,
      });
      setShowEditSessionModal(false);
      setBannerMsg(`Đã cập nhật buổi "${editSessionLabel.trim()}".`);
    } catch (err: unknown) {
      setEditSessionError(formatUserFacingErrorMessage(err));
    } finally {
      setSavingSessionEdit(false);
    }
  };

  const handleConfirmFinalizeCurrentSession = async () => {
    setShowFinalizeSessionModal(false);
    setBannerMsg(null);
    setErrorMsg(null);
    try {
      await finalizeEvent(currentEvent.id);
      setBannerMsg(
        `Đã chốt danh sách "${
          isMultiSession ? getSessionDisplayLabel(currentEvent) : currentEvent.title
        }".`
      );
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    }
  };

  const parsedManualMaxPoints = (() => {
    const normalized = manualMaxPoints.trim().replace(',', '.');
    if (!normalized) return cleanDecimalPoints(currentEvent.points);
    const num = Number(normalized);
    if (!Number.isFinite(num) || num < 0 || num > 1000) return null;
    return cleanDecimalPoints(num);
  })();
  const previewManualMaxPoints =
    parsedManualMaxPoints !== null
      ? parsedManualMaxPoints
      : cleanDecimalPoints(currentEvent.points);
  const isCustomManualMaxPoints =
    previewManualMaxPoints !== cleanDecimalPoints(currentEvent.points);

  // Tự động điền Họ tên, Lớp & mức điểm hiện có khi nhập MSSV trong modal Điểm danh thủ công
  const handleManualCodeChange = (raw: string) => {
    const upper = raw.toUpperCase();
    setManualCode(upper);
    setManualError(null);
    const normalized = normalizeStudentCode(upper);
    const foundPart = eventParticipations.find((p) => p.studentCode === normalized);
    const foundUser = users.find((u) => u.studentCode === normalized);
    if (foundUser) {
      setManualName(foundUser.fullName);
      setManualClass(foundUser.className);
    } else if (foundPart) {
      setManualName(foundPart.fullName);
      setManualClass(foundPart.className);
    }
    if (foundPart) {
      const partSummary = getParticipationResultSummary(foundPart, currentEvent.points);
      setManualMaxPoints(String(partSummary.maxPoints));
      setManualEditingExistingUnapproved(partSummary.attendanceLevel === 'none');
    } else {
      setManualMaxPoints(String(cleanDecimalPoints(currentEvent.points)));
      setManualEditingExistingUnapproved(false);
    }
  };

  const handleSaveManualAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const code = normalizeStudentCode(manualCode);
    if (!code || !isValidStudentCodeFormat(code)) {
      setManualError('Mã sinh viên không hợp lệ (ví dụ hợp lệ: CT110159).');
      return;
    }
    if (!manualName.trim() || !manualClass.trim()) {
      setManualError('Vui lòng nhập đầy đủ Họ và tên và Lớp của sinh viên.');
      return;
    }
    if (parsedManualMaxPoints === null) {
      setManualError('Mức điểm rèn luyện không hợp lệ (từ 0 đến 1000).');
      return;
    }

    setManualSaving(true);
    try {
      await upsertManualParticipation({
        eventId: currentEvent.id,
        studentCode: code,
        fullName: manualName.trim(),
        className: manualClass.trim().toUpperCase(),
        note:
          manualNote.trim() ||
          (manualLevel === 'full'
            ? 'Điểm danh thủ công (Tham gia đủ 100% điểm)'
            : manualLevel === 'half'
            ? 'Điểm danh thủ công (Tham gia một nửa 50% điểm)'
            : ''),
        attendanceLevel: manualLevel,
        customMaxPoints: parsedManualMaxPoints,
      });
      const earnedPts =
        manualLevel === 'full'
          ? parsedManualMaxPoints
          : manualLevel === 'half'
          ? cleanDecimalPoints(parsedManualMaxPoints / 2)
          : 0;
      setBannerMsg(
        manualLevel === 'none'
          ? `Đã cập nhật mức điểm tối đa cho ${manualName.trim()} (${code}): +${formatPoints(
              parsedManualMaxPoints
            )} điểm.`
          : `Đã cập nhật điểm cho ${manualName.trim()} (${code}): ${
              manualLevel === 'full' ? 'Tham gia đủ' : 'Tham gia một nửa'
            } (+${formatPoints(earnedPts)} / ${formatPoints(parsedManualMaxPoints)} điểm).`
      );
      setShowManualModal(false);
      setManualCode('');
      setManualName('');
      setManualClass('');
      setManualMaxPoints(String(cleanDecimalPoints(currentEvent.points)));
      setManualNote('');
      setManualLevel('full');
      setManualEditingExistingUnapproved(false);
    } catch (err: unknown) {
      setManualError(formatUserFacingErrorMessage(err));
    } finally {
      setManualSaving(false);
    }
  };

  // Xử lý Import Excel trong Modal của sự kiện hiện tại
  const applyParsedSheet = (rows2D: unknown[][], fileName: string) => {
    setExcelError(null);
    setUploadedFileName(fileName);
    const result = parseAttendanceSheetRows(rows2D);
    setParseResult(result);
    setPreviewRows(result.rows);
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setExcelError('File Excel không có trang tính nào.');
        return;
      }
      const worksheet = workbook.Sheets[firstSheetName];
      const rows2D = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: '',
      });
      applyParsedSheet(rows2D, file.name);
    } catch (err: unknown) {
      setExcelError(
        err instanceof Error ? err.message : 'Không thể đọc file Excel.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadSampleExcel = () => {
    const ws = XLSX.utils.aoa_to_sheet(SAMPLE_SHEET_AOA);
    const rows2D = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
    });
    applyParsedSheet(rows2D, 'Mau_Diem_Danh_Su_Kien_ACTVN.xlsx');
  };

  const handleDownloadSampleExcel = () => {
    const ws = XLSX.utils.aoa_to_sheet(SAMPLE_SHEET_AOA);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DanhSachThamGia');
    XLSX.writeFile(wb, 'Mau_Diem_Danh_Su_Kien_ACTVN.xlsx');
  };

  const validAttendedExcelRows = previewRows.filter((r) => r.isValid && r.isAttended);
  const errorExcelRows = previewRows.filter((r) => !r.isValid);

  const handleConfirmExcelImport = async () => {
    setExcelError(null);
    if (errorExcelRows.length > 0) {
      setExcelError(
        `Còn ${errorExcelRows.length} dòng lỗi. Vui lòng bấm "Loại bỏ dòng lỗi" trước khi lưu.`
      );
      return;
    }
    if (validAttendedExcelRows.length === 0) {
      setExcelError('Không có dòng hợp lệ nào được đánh dấu Có mặt = "X".');
      return;
    }

    setExcelSaving(true);
    try {
      const res = await importExcelParticipations(currentEvent.id, validAttendedExcelRows);
      setBannerMsg(
        `Đã import thành công ${res.savedCount} sinh viên có mặt ("X") cho sự kiện "${currentEvent.title}".`
      );
      setShowExcelModal(false);
      setParseResult(null);
      setPreviewRows([]);
      setUploadedFileName(null);
    } catch (err: unknown) {
      setExcelError(formatUserFacingErrorMessage(err));
    } finally {
      setExcelSaving(false);
    }
  };

  const openPhotoInLightbox = (studentCode: string, milestone: 'checkin' | 'checkout') => {
    const idx = lightboxItems.findIndex(
      (item) => item.studentCode === studentCode && item.milestone === milestone
    );
    if (idx !== -1) {
      setLightboxError(null);
      setLightboxIndex(idx);
    }
  };

  const activeLightboxItem =
    lightboxIndex !== null && lightboxItems[lightboxIndex]
      ? lightboxItems[lightboxIndex]
      : null;

  return (
    <div className="space-y-5">
      {/* 3.1. THANH TIÊU ĐỀ TRANG TOÀN MÀN HÌNH (HEADER) */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-3.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C]">
              <span className="font-semibold text-[#1C1917]">{semesterName}</span>
              <span>·</span>
              <span className="font-mono">{formatDateVN(currentEvent.eventDate, true)}</span>
              <span>·</span>
              <span className="font-mono font-bold text-[#15803D]">
                +{formatPoints(currentEvent.points)} điểm
              </span>
              {isMultiSession && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-md bg-[#FFF7ED] text-[#9A3412] border border-[#FED7AA]">
                  <Layers className="w-3 h-3" />
                  <span>{groupSessions.length} buổi</span>
                </span>
              )}
            </div>
            <h2 className="text-lg font-bold text-[#1C1917] leading-snug mt-0.5 truncate">
              {isMultiSession ? getGroupDisplayTitle(currentEvent) : currentEvent.title}
            </h2>
          </div>
        </div>

        {/* Bên phải: Nút công cụ quản trị */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isMultiSession && (
            <>
              <button
                type="button"
                onClick={openEditSessionModal}
                className="h-10 px-3 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Sửa buổi</span>
              </button>

              <button
                type="button"
                disabled={currentEvent.status === 'finalized'}
                onClick={() => setShowFinalizeSessionModal(true)}
                className={`h-10 px-3 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  currentEvent.status === 'finalized'
                    ? 'bg-[#F5F5F4] text-[#A8A29E] border border-[#E7E5E4] cursor-not-allowed'
                    : 'bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] cursor-pointer'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{currentEvent.status === 'finalized' ? 'Đã chốt buổi' : 'Chốt buổi này'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setManualCode('');
              setManualName('');
              setManualClass('');
              setManualNote('');
              setManualMaxPoints(String(cleanDecimalPoints(currentEvent.points)));
              setManualLevel('full');
              setManualEditingExistingUnapproved(false);
              setManualError(null);
              setShowManualModal(true);
            }}
            className="h-10 px-3.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <UserCheck className="w-4 h-4" />
            <span>Điểm danh thủ công</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setExcelError(null);
              setShowExcelModal(true);
            }}
            className="h-10 px-3.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Import Excel</span>
          </button>

          <button
            type="button"
            disabled={exportingType !== null}
            onClick={() => void handleExportExcel()}
            className="h-10 px-4 bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>
              {exportingType === 'attendance' ? 'Đang xuất...' : 'Xuất Excel danh sách tham gia'}
            </span>
          </button>
        </div>
      </div>

      {/* Thanh Tab chuyển Buổi (chỉ hiện đối với sự kiện nhiều buổi) */}
      {isMultiSession && (
        <div
          role="tablist"
          aria-label="Danh sách buổi của sự kiện"
          className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-2 flex items-center gap-1.5 overflow-x-auto"
        >
          {groupSessions.map((session) => {
            const isSelected = session.id === currentEvent.id;
            const sessionCount = participantCountByEventId[session.id] || 0;
            const label = getSessionDisplayLabel(session);
            const dateStr = formatDateVN(session.eventDate, false);
            return (
              <button
                key={session.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setBannerMsg(null);
                  setErrorMsg(null);
                  setActiveEventId(session.id);
                }}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  isSelected
                    ? 'bg-[#DC2626] text-white border-[#DC2626] shadow-xs'
                    : 'bg-[#FAF7F5] text-[#57534E] border-[#EFE6E0] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
                }`}
              >
                {session.status === 'finalized' && <Lock className="w-3.5 h-3.5 shrink-0" />}
                <span>{label}</span>
                <span
                  className={`font-mono text-[11px] ${
                    isSelected ? 'text-white/85' : 'text-[#78716C]'
                  }`}
                >
                  {dateStr}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-[#FFFFFF] text-[#1C1917] border border-[#E7E5E4]'
                  }`}
                >
                  {sessionCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {bannerMsg && (
        <div
          role="status"
          className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-4 py-3 flex items-center justify-between text-xs text-[#15803D] font-medium"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            <span>{bannerMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-[#15803D] hover:underline font-semibold px-2 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 flex items-center justify-between text-xs text-[#DC2626] font-medium"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[#DC2626] hover:underline font-semibold px-2 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 3.2. HAI TAB LỚN BÊN DƯỚI HEADER */}
      <div className="bg-[#F5EFEA] border border-[#EFE6E0] rounded-2xl p-1.5 inline-flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('registrations')}
          className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'registrations'
              ? 'bg-[#DC2626] text-white shadow-xs'
              : 'text-[#57534E] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          <span>Danh sách đăng kí ({eventParticipations.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('checkinout')}
          className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'checkinout'
              ? 'bg-[#DC2626] text-white shadow-xs'
              : 'text-[#57534E] hover:bg-[#FFF7ED] hover:text-[#9A3412]'
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>Check in/out ({eventParticipations.length})</span>
          {filterCounts.pending > 0 && (
            <span className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]">
              {filterCounts.pending} chờ duyệt
            </span>
          )}
        </button>
      </div>

      {/* =====================================================================
          3.3. NỘI DUNG TAB 1: DANH SÁCH ĐĂNG KÍ
      ===================================================================== */}
      {activeTab === 'registrations' && (
        <div className="space-y-5">
          {/* Khối trên — Cài đặt thời gian đăng ký */}
          <form
            onSubmit={handleSaveRegistrationSettings}
            className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#EFE6E0] pb-3.5">
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-[#DC2626] shrink-0" />
                <h3 className="text-sm font-bold text-[#1C1917]">
                  Cài đặt thời gian mở / đóng đăng ký sự kiện
                </h3>
                <span
                  className={`px-2.5 py-0.5 text-xs font-bold rounded-lg border ${
                    regWindowState.badge === 'Đang mở'
                      ? 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]'
                      : regWindowState.badge === 'Sắp mở'
                      ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]'
                      : 'bg-[#F5F5F4] text-[#A8A29E] border-[#E7E5E4]'
                  }`}
                >
                  {regWindowState.badge}
                </span>
              </div>

              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[#1C1917] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRegOpenToggle}
                  onChange={(e) => setIsRegOpenToggle(e.target.checked)}
                  className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#DC2626]"
                />
                <span>Bật cho phép sinh viên đăng ký</span>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label
                  htmlFor="reg-start-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Thời gian mở đăng ký
                </label>
                <input
                  id="reg-start-input"
                  type="datetime-local"
                  value={regStartStr}
                  onChange={(e) => setRegStartStr(e.target.value)}
                  className="w-full h-10 px-3 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-end-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Thời gian đóng đăng ký
                </label>
                <input
                  id="reg-end-input"
                  type="datetime-local"
                  value={regEndStr}
                  onChange={(e) => setRegEndStr(e.target.value)}
                  className="w-full h-10 px-3 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setRegEndStr(
                      toDatetimeLocalInputString(
                        computeDefaultRegistrationEndAt(currentEvent.eventDate)
                      )
                    )
                  }
                  className="h-10 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  Đặt 22:00 hôm trước
                </button>
                <button
                  type="submit"
                  disabled={savingRegSettings}
                  className="h-10 px-4 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  {savingRegSettings ? 'Đang lưu...' : 'Lưu cài đặt'}
                </button>
              </div>
            </div>
          </form>

          {/* Khối dưới — Bảng danh sách đã đăng ký (Đúng 5 cột: STT, Mã sinh viên, Họ và tên, Lớp, Thời gian đăng ký) */}
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EFE6E0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#1C1917]">
                  Bảng danh sách sinh viên đã đăng ký ({eventParticipations.length})
                </h3>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={regSearch}
                    onChange={(e) => setRegSearch(e.target.value)}
                    placeholder="Tìm nhanh theo MSSV, Họ tên, Lớp..."
                    className="w-full h-9 pl-9 pr-3 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
                <button
                  type="button"
                  disabled={exportingType !== null}
                  onClick={handleExportRegistrationsExcel}
                  className="h-9 px-3.5 bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingType === 'registrations' ? 'Đang xuất...' : 'Xuất Excel'}</span>
                </button>
              </div>
            </div>

            {eventParticipations.length === 0 ? (
              <div className="p-12 text-center">
                <p className="text-sm font-bold text-[#78716C]">Chưa có lượt đăng kí</p>
              </div>
            ) : filteredRegistrationRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#78716C]">
                Không tìm thấy sinh viên nào khớp với từ khóa tìm kiếm.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] text-[11px] font-bold text-[#78716C]">
                      <th className="py-3 px-4 w-16">STT</th>
                      <th className="py-3 px-4 whitespace-nowrap">Mã sinh viên</th>
                      <th className="py-3 px-4">Họ và tên</th>
                      <th className="py-3 px-4 whitespace-nowrap">Lớp</th>
                      <th className="py-3 px-4 whitespace-nowrap">Thời gian đăng ký</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE6E0] text-sm">
                    {filteredRegistrationRows.map((p, idx) => (
                      <tr key={p.id} className="hover:bg-[#FAF7F5]/80">
                        <td className="py-3 px-4 font-mono text-xs text-[#78716C]">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-bold text-[#1C1917] whitespace-nowrap">
                          {p.studentCode}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#1C1917]">
                          {p.fullName}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#1C1917] whitespace-nowrap">
                          {p.className}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#78716C] whitespace-nowrap">
                          {formatDateVN(p.registeredAt || p.checkInAt || p.reviewedAt, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          3.4. NỘI DUNG TAB 2: CHECK IN/OUT (BỐ CỤC KIỂU A — 1 BẢNG TỔNG HỢP)
      ===================================================================== */}
      {activeTab === 'checkinout' && (
        <div className="space-y-5">
          {/* Hàng 1 — 2 thẻ cài đặt song song: Thẻ trái Check-in, Thẻ phải Check-out */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Thẻ trái: Cài đặt Check-in */}
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#EFE6E0] pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#1C1917]">Cài đặt Check-in</span>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-bold rounded-lg border ${
                      ciWindowState.badge === 'Đang mở'
                        ? 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]'
                        : ciWindowState.badge === 'Sắp mở'
                        ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]'
                        : 'bg-[#F5F5F4] text-[#A8A29E] border-[#E7E5E4]'
                    }`}
                  >
                    {ciWindowState.badge}
                  </span>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1C1917] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCiOpenToggle}
                    onChange={(e) => handleToggleManualGate('checkin', e.target.checked)}
                    className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#DC2626]"
                  />
                  <span>Bật Check-in</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="roster-ci-start"
                    className="block text-xs font-semibold text-[#78716C] mb-1"
                  >
                    Thời gian mở Check-in
                  </label>
                  <input
                    id="roster-ci-start"
                    type="datetime-local"
                    value={ciStartStr}
                    onChange={(e) => setCiStartStr(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="roster-ci-end"
                    className="block text-xs font-semibold text-[#78716C] mb-1"
                  >
                    Thời gian đóng Check-in
                  </label>
                  <input
                    id="roster-ci-end"
                    type="datetime-local"
                    value={ciEndStr}
                    onChange={(e) => setCiEndStr(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const in30 = new Date(serverNow.getTime() + 30 * 60000);
                    setIsCiOpenToggle(true);
                    setCiStartStr(toDatetimeLocalInputString(serverNow));
                    setCiEndStr(toDatetimeLocalInputString(in30));
                  }}
                  className="h-9 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-xl cursor-pointer transition-colors"
                >
                  Mở nhanh 30 phút
                </button>

                <button
                  type="button"
                  disabled={savingCiSettings}
                  onClick={() => handleSaveMilestoneSettings('checkin')}
                  className="h-9 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl cursor-pointer transition-colors"
                >
                  {savingCiSettings ? 'Đang lưu...' : 'Lưu Check-in'}
                </button>
              </div>
            </div>

            {/* Thẻ phải: Cài đặt Check-out */}
            <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#EFE6E0] pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#1C1917]">Cài đặt Check-out</span>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-bold rounded-lg border ${
                      coWindowState.badge === 'Đang mở'
                        ? 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]'
                        : coWindowState.badge === 'Sắp mở'
                        ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]'
                        : 'bg-[#F5F5F4] text-[#A8A29E] border-[#E7E5E4]'
                    }`}
                  >
                    {coWindowState.badge}
                  </span>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1C1917] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCoOpenToggle}
                    onChange={(e) => handleToggleManualGate('checkout', e.target.checked)}
                    className="w-4 h-4 rounded border-[#E7E5E4] text-[#DC2626] focus:ring-[#DC2626]"
                  />
                  <span>Bật Check-out</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="roster-co-start"
                    className="block text-xs font-semibold text-[#78716C] mb-1"
                  >
                    Thời gian mở Check-out
                  </label>
                  <input
                    id="roster-co-start"
                    type="datetime-local"
                    value={coStartStr}
                    onChange={(e) => setCoStartStr(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="roster-co-end"
                    className="block text-xs font-semibold text-[#78716C] mb-1"
                  >
                    Thời gian đóng Check-out
                  </label>
                  <input
                    id="roster-co-end"
                    type="datetime-local"
                    value={coEndStr}
                    onChange={(e) => setCoEndStr(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const in30 = new Date(serverNow.getTime() + 30 * 60000);
                    setIsCoOpenToggle(true);
                    setCoStartStr(toDatetimeLocalInputString(serverNow));
                    setCoEndStr(toDatetimeLocalInputString(in30));
                  }}
                  className="h-9 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-xl cursor-pointer transition-colors"
                >
                  Mở nhanh 30 phút
                </button>

                <button
                  type="button"
                  disabled={savingCoSettings}
                  onClick={() => handleSaveMilestoneSettings('checkout')}
                  className="h-9 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl cursor-pointer transition-colors"
                >
                  {savingCoSettings ? 'Đang lưu...' : 'Lưu Check-out'}
                </button>
              </div>
            </div>
          </div>

          {/* Hàng 2 — Thanh lọc & duyệt nhanh */}
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Tất cả (${filterCounts.all})` },
                  { id: 'full', label: `Tham gia đủ (${filterCounts.full})` },
                  { id: 'half', label: `Tham gia một nửa (${filterCounts.half})` },
                  { id: 'none', label: `Chưa điểm danh (${filterCounts.none})` },
                  { id: 'pending', label: `Chờ duyệt (${filterCounts.pending})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCioFilter(pill.id)}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    cioFilter === pill.id
                      ? 'bg-[#DC2626] text-white'
                      : 'bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={cioSearch}
                  onChange={(e) => setCioSearch(e.target.value)}
                  placeholder="Tìm MSSV, Họ tên, Lớp..."
                  className="w-full h-9 pl-9 pr-3 text-xs bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <button
                type="button"
                disabled={batchApproving || filterCounts.pending === 0}
                onClick={handleBatchApprove}
                className="h-9 px-4 bg-[#16A34A] hover:bg-[#15803D] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border disabled:border-[#E7E5E4] text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <CheckCheck className="w-4 h-4" />
                <span>
                  {batchApproving
                    ? 'Đang duyệt...'
                    : `Duyệt hàng loạt (${filterCounts.pending})`}
                </span>
              </button>
            </div>
          </div>

          {/* Hàng 3 — 1 Bảng tổng hợp toàn chiều rộng */}
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xs rounded-2xl overflow-hidden">
            {filteredCheckInOutRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#78716C]">
                Không có bản ghi nào trong bộ lọc hiện tại.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] text-[11px] font-bold text-[#78716C]">
                      <th className="py-3 px-3 w-12">STT</th>
                      <th className="py-3 px-3 whitespace-nowrap">MSSV</th>
                      <th className="py-3 px-3">Họ và tên</th>
                      <th className="py-3 px-3 whitespace-nowrap">Lớp</th>
                      <th className="py-3 px-3">Ảnh Check-in</th>
                      <th className="py-3 px-3">Ảnh Check-out</th>
                      <th className="py-3 px-3 whitespace-nowrap">Đánh giá & Điểm</th>
                      <th className="py-3 px-3 whitespace-nowrap">Trạng thái duyệt</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE6E0] text-xs">
                    {filteredCheckInOutRows.map(
                      ({ participation: p, ciStatus, coStatus, summary, hasPending }, idx) => (
                        <tr key={p.id} className="hover:bg-[#FAF7F5]/80 align-middle">
                          <td className="py-3 px-3 font-mono text-[#78716C]">{idx + 1}</td>
                          <td className="py-3 px-3 font-mono font-bold text-[#1C1917] whitespace-nowrap">
                            {p.studentCode}
                          </td>
                          <td className="py-3 px-3 font-semibold text-[#1C1917]">
                            {p.fullName}
                          </td>
                          <td className="py-3 px-3 font-mono text-[#1C1917] whitespace-nowrap">
                            {p.className}
                          </td>

                          {/* Cột Ảnh Check-in */}
                          <td className="py-3 px-3">
                            {p.checkInPhotoUrl ? (
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => openPhotoInLightbox(p.studentCode, 'checkin')}
                                  title="Bấm để phóng to kiểm tra khuôn mặt & Watermark"
                                  className="relative group w-16 h-12 rounded-lg overflow-hidden border border-[#E7E5E4] bg-slate-900 shrink-0 cursor-pointer"
                                >
                                  <img
                                    src={getOptimizedCloudinaryThumbnailUrl(p.checkInPhotoUrl)}
                                    alt={`Ảnh Check-in của ${p.studentCode}`}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                  <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                    <ZoomIn className="w-4 h-4 text-white" />
                                  </span>
                                </button>
                                <div className="space-y-1 min-w-0">
                                  <div className="font-mono text-[11px] text-[#78716C] whitespace-nowrap">
                                    {formatDateVN(p.checkInAt, true)}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={
                                        reviewingAction?.key === `${p.studentCode}_checkin` ||
                                        ciStatus === 'approved'
                                      }
                                      onClick={() =>
                                        handleReviewMilestone(
                                          p.studentCode,
                                          'checkin',
                                          'approved'
                                        )
                                      }
                                      className={`h-6 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                                        ciStatus === 'approved'
                                          ? 'bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] cursor-default'
                                          : 'bg-[#16A34A] hover:bg-[#15803D] text-white'
                                      }`}
                                    >
                                      {reviewingAction?.key === `${p.studentCode}_checkin` &&
                                      reviewingAction.decision === 'approved' ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Đang lưu...</span>
                                        </>
                                      ) : ciStatus === 'approved' ? (
                                        'Đã duyệt'
                                      ) : (
                                        'Duyệt'
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reviewingAction?.key === `${p.studentCode}_checkin`}
                                      onClick={() =>
                                        handleReviewMilestone(
                                          p.studentCode,
                                          'checkin',
                                          'rejected'
                                        )
                                      }
                                      className="h-6 px-2 rounded-md text-[11px] font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                    >
                                      {reviewingAction?.key === `${p.studentCode}_checkin` &&
                                      reviewingAction.decision === 'rejected' ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Đang xóa...</span>
                                        </>
                                      ) : (
                                        'Từ chối'
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : ciStatus === 'rejected' ? (
                              <span className="inline-flex items-center gap-1 text-[#DC2626] font-semibold">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Đã từ chối</span>
                              </span>
                            ) : ciStatus === 'approved' ? (
                              <span className="inline-flex items-center gap-1 text-[#15803D] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đã xác nhận ({p.source === 'manual' ? 'Thủ công' : 'Excel'})</span>
                              </span>
                            ) : (
                              <span className="text-[#78716C]">Chưa có ảnh</span>
                            )}
                          </td>

                          {/* Cột Ảnh Check-out */}
                          <td className="py-3 px-3">
                            {p.checkOutPhotoUrl ? (
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPhotoInLightbox(p.studentCode, 'checkout')
                                  }
                                  title="Bấm để phóng to kiểm tra khuôn mặt & Watermark"
                                  className="relative group w-16 h-12 rounded-lg overflow-hidden border border-[#E7E5E4] bg-slate-900 shrink-0 cursor-pointer"
                                >
                                  <img
                                    src={getOptimizedCloudinaryThumbnailUrl(p.checkOutPhotoUrl)}
                                    alt={`Ảnh Check-out của ${p.studentCode}`}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                  <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                    <ZoomIn className="w-4 h-4 text-white" />
                                  </span>
                                </button>
                                <div className="space-y-1 min-w-0">
                                  <div className="font-mono text-[11px] text-[#78716C] whitespace-nowrap">
                                    {formatDateVN(p.checkOutAt, true)}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={
                                        reviewingAction?.key === `${p.studentCode}_checkout` ||
                                        coStatus === 'approved'
                                      }
                                      onClick={() =>
                                        handleReviewMilestone(
                                          p.studentCode,
                                          'checkout',
                                          'approved'
                                        )
                                      }
                                      className={`h-6 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                                        coStatus === 'approved'
                                          ? 'bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] cursor-default'
                                          : 'bg-[#16A34A] hover:bg-[#15803D] text-white'
                                      }`}
                                    >
                                      {reviewingAction?.key === `${p.studentCode}_checkout` &&
                                      reviewingAction.decision === 'approved' ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Đang lưu...</span>
                                        </>
                                      ) : coStatus === 'approved' ? (
                                        'Đã duyệt'
                                      ) : (
                                        'Duyệt'
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reviewingAction?.key === `${p.studentCode}_checkout`}
                                      onClick={() =>
                                        handleReviewMilestone(
                                          p.studentCode,
                                          'checkout',
                                          'rejected'
                                        )
                                      }
                                      className="h-6 px-2 rounded-md text-[11px] font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                    >
                                      {reviewingAction?.key === `${p.studentCode}_checkout` &&
                                      reviewingAction.decision === 'rejected' ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Đang xóa...</span>
                                        </>
                                      ) : (
                                        'Từ chối'
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : coStatus === 'rejected' ? (
                              <span className="inline-flex items-center gap-1 text-[#DC2626] font-semibold">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Đã từ chối</span>
                              </span>
                            ) : coStatus === 'approved' ? (
                              <span className="inline-flex items-center gap-1 text-[#15803D] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đã xác nhận ({p.source === 'manual' ? 'Thủ công' : 'Excel'})</span>
                              </span>
                            ) : (
                              <span className="text-[#78716C]">Chưa có ảnh</span>
                            )}
                          </td>

                          {/* Cột Đánh giá & Điểm (giữ nguyên số thập phân) */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div
                              className={`font-bold ${
                                summary.attendanceLevel === 'full'
                                  ? 'text-[#15803D]'
                                  : summary.attendanceLevel === 'half'
                                  ? 'text-[#B45309]'
                                  : 'text-[#78716C]'
                              }`}
                            >
                              {summary.resultLabel}
                            </div>
                            <div className="font-mono font-bold text-[#1C1917] mt-0.5 flex items-center gap-1.5">
                              <span>
                                +{formatPoints(summary.earnedPoints)} /{' '}
                                {formatPoints(summary.maxPoints)} điểm
                              </span>
                              {summary.hasCustomMaxPoints && (
                                <span className="px-1.5 py-0.5 text-[10px] font-sans font-bold rounded bg-[#FFF7ED] text-[#9A3412] border border-[#FED7AA]">
                                  Riêng
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Cột Trạng thái duyệt */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            {hasPending ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] font-bold">
                                <Clock className="w-3.5 h-3.5" />
                                <span>Chờ duyệt ảnh</span>
                              </span>
                            ) : summary.attendanceLevel !== 'none' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] font-bold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đã duyệt</span>
                              </span>
                            ) : ciStatus === 'rejected' || coStatus === 'rejected' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] font-bold">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Bị từ chối</span>
                              </span>
                            ) : (
                              <span className="text-[#78716C]">Chưa điểm danh</span>
                            )}
                          </td>

                          {/* Cột Thao tác */}
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const effectiveMax = getEffectiveEventPointsForParticipation(
                                    p,
                                    currentEvent.points
                                  );
                                  setManualCode(p.studentCode);
                                  setManualName(p.fullName);
                                  setManualClass(p.className);
                                  setManualMaxPoints(String(effectiveMax));
                                  setManualLevel(
                                    summary.attendanceLevel === 'half'
                                      ? 'half'
                                      : summary.attendanceLevel === 'full'
                                      ? 'full'
                                      : 'none'
                                  );
                                  setManualEditingExistingUnapproved(
                                    summary.attendanceLevel === 'none'
                                  );
                                  setManualNote(p.note || '');
                                  setManualError(null);
                                  setShowManualModal(true);
                                }}
                                className="h-7 px-2.5 text-[11px] font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-lg cursor-pointer transition-colors"
                              >
                                Sửa mức điểm
                              </button>
                              <button
                                type="button"
                                onClick={() => removeParticipation(currentEvent.id, p.studentCode)}
                                title="Xóa bản ghi của sinh viên này"
                                aria-label={`Xóa bản ghi của ${p.studentCode}`}
                                className="h-7 w-7 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          HỘP PHÓNG TO ẢNH (LIGHTBOX MODAL)
      ===================================================================== */}
      {activeLightboxItem && lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Phóng to ảnh điểm danh"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
        >
          <div className="bg-slate-900 text-white w-full max-w-3xl rounded-2xl border border-slate-700 overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-bold rounded-md ${
                      activeLightboxItem.milestone === 'checkin'
                        ? 'bg-[#DC2626] text-white'
                        : 'bg-[#FFF7ED] text-[#9A3412] border border-[#FED7AA]'
                    }`}
                  >
                    {activeLightboxItem.milestone === 'checkin' ? 'CHECK-IN' : 'CHECK-OUT'}
                  </span>
                  <span className="text-sm font-bold truncate">
                    {activeLightboxItem.fullName} ({activeLightboxItem.studentCode} · Lớp{' '}
                    {activeLightboxItem.className})
                  </span>
                </div>
                <div className="text-xs text-slate-400 font-mono mt-0.5">
                  Thời gian chụp: {formatDateVN(activeLightboxItem.capturedAt, true)} · Ảnh{' '}
                  {lightboxIndex + 1}/{lightboxItems.length}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                aria-label="Đóng hộp phóng to ảnh"
                className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative bg-black flex-1 flex items-center justify-center p-4 overflow-hidden">
              {lightboxItems.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex(
                      (lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length
                    )
                  }
                  aria-label="Ảnh trước"
                  className="absolute left-3 z-10 w-10 h-10 rounded-full bg-slate-800/80 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <img
                src={activeLightboxItem.photoUrl}
                alt={`Ảnh ${activeLightboxItem.milestone} của ${activeLightboxItem.studentCode}`}
                className="max-h-[65vh] w-auto max-w-full object-contain rounded-lg"
              />

              {lightboxItems.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((lightboxIndex + 1) % lightboxItems.length)
                  }
                  aria-label="Ảnh tiếp theo"
                  className="absolute right-3 z-10 w-10 h-10 rounded-full bg-slate-800/80 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/70 space-y-2.5">
              {lightboxError && (
                <div className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{lightboxError}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={
                    reviewingAction?.key ===
                    `${activeLightboxItem.studentCode}_${activeLightboxItem.milestone}`
                  }
                  onClick={async () => {
                    const succeeded = await handleReviewMilestone(
                      activeLightboxItem.studentCode,
                      activeLightboxItem.milestone,
                      'rejected'
                    );
                    if (succeeded) {
                      setLightboxIndex(null);
                    }
                  }}
                  className="h-10 px-4 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {reviewingAction?.key ===
                    `${activeLightboxItem.studentCode}_${activeLightboxItem.milestone}` &&
                  reviewingAction.decision === 'rejected' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang xóa ảnh...</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4" />
                      <span>Từ chối</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={
                    reviewingAction?.key ===
                    `${activeLightboxItem.studentCode}_${activeLightboxItem.milestone}`
                  }
                  onClick={async () => {
                    await handleReviewMilestone(
                      activeLightboxItem.studentCode,
                      activeLightboxItem.milestone,
                      'approved'
                    );
                  }}
                  className="h-10 px-5 bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {reviewingAction?.key ===
                    `${activeLightboxItem.studentCode}_${activeLightboxItem.milestone}` &&
                  reviewingAction.decision === 'approved' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Duyệt</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL ĐIỂM DANH THỦ CÔNG (HỖ TRỢ CHỌN THAM GIA ĐỦ 100% HOẶC MỘT NỬA 50%)
      ===================================================================== */}
      {showManualModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-modal-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-lg rounded-2xl border border-[#EFE6E0] p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 id="manual-modal-title" className="text-base font-bold text-[#1C1917]">
                  Điểm danh thủ công
                </h3>
                <p className="text-xs text-[#78716C] mt-0.5">
                  Thêm hoặc cập nhật điểm cho cả sinh viên chưa đăng ký trước
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                aria-label="Đóng hộp thoại điểm danh thủ công"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {manualError && (
              <div className="mb-4 bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                {manualError}
              </div>
            )}

            <form onSubmit={handleSaveManualAttendance} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="manual-mssv-input"
                    className="block text-xs font-semibold text-[#1C1917] mb-1"
                  >
                    Mã số sinh viên (MSSV) <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    id="manual-mssv-input"
                    type="text"
                    required
                    value={manualCode}
                    onChange={(e) => handleManualCodeChange(e.target.value)}
                    placeholder="VD: CT110159"
                    className="w-full h-10 px-3 text-sm font-mono uppercase bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="manual-class-input"
                    className="block text-xs font-semibold text-[#1C1917] mb-1"
                  >
                    Lớp <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    id="manual-class-input"
                    type="text"
                    required
                    value={manualClass}
                    onChange={(e) => setManualClass(e.target.value.toUpperCase())}
                    placeholder="VD: CT7A"
                    className="w-full h-10 px-3 text-sm font-mono uppercase bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-name-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Họ và tên sinh viên <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="manual-name-input"
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Nhập họ và tên đầy đủ"
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              {/* Mức điểm rèn luyện tối đa riêng cho sinh viên */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="manual-max-points-input"
                    className="block text-xs font-semibold text-[#1C1917]"
                  >
                    Điểm rèn luyện tối đa (100%) <span className="text-[#DC2626]">*</span>
                  </label>
                  {isCustomManualMaxPoints && (
                    <button
                      type="button"
                      onClick={() =>
                        setManualMaxPoints(String(cleanDecimalPoints(currentEvent.points)))
                      }
                      className="text-[11px] font-semibold text-[#DC2626] hover:text-[#B91C1C] cursor-pointer"
                    >
                      Mặc định (+{formatPoints(currentEvent.points)})
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="manual-max-points-input"
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    max="1000"
                    required
                    value={manualMaxPoints}
                    onChange={(e) => {
                      setManualMaxPoints(e.target.value);
                      setManualError(null);
                    }}
                    placeholder={String(cleanDecimalPoints(currentEvent.points))}
                    className="w-full h-10 pl-3 pr-14 text-sm font-mono font-bold bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#78716C] pointer-events-none">
                    điểm
                  </span>
                </div>
              </div>

              {/* Lựa chọn Mức độ ghi nhận điểm (Tham gia đủ 100% hoặc Tham gia một nửa 50%) */}
              <div>
                <span className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  Mức độ ghi nhận tham gia <span className="text-[#DC2626]">*</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setManualLevel('full')}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      manualLevel === 'full'
                        ? 'border-[#DC2626] bg-[#FEF2F2] text-[#1C1917]'
                        : 'border-[#E7E5E4] hover:bg-[#FAF7F5] text-[#78716C]'
                    }`}
                  >
                    <div className="text-xs font-bold">Tham gia đủ (100% điểm)</div>
                    <div className="text-sm font-mono font-bold text-[#15803D] mt-0.5">
                      +{formatPoints(previewManualMaxPoints)} điểm
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setManualLevel('half')}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      manualLevel === 'half'
                        ? 'border-[#DC2626] bg-[#FEF2F2] text-[#1C1917]'
                        : 'border-[#E7E5E4] hover:bg-[#FAF7F5] text-[#78716C]'
                    }`}
                  >
                    <div className="text-xs font-bold">Tham gia một nửa (50% điểm)</div>
                    <div className="text-sm font-mono font-bold text-[#B45309] mt-0.5">
                      +{formatPoints(cleanDecimalPoints(previewManualMaxPoints / 2))} điểm
                    </div>
                  </button>
                </div>

                {manualEditingExistingUnapproved && (
                  <button
                    type="button"
                    onClick={() => setManualLevel('none')}
                    className={`mt-2 w-full px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      manualLevel === 'none'
                        ? 'border-[#DC2626] bg-[#FEF2F2] text-[#1C1917]'
                        : 'border-[#E7E5E4] hover:bg-[#FAF7F5] text-[#78716C]'
                    }`}
                  >
                    <span className="text-xs font-bold">
                      Chưa ghi nhận tham gia (chỉ lưu mức điểm riêng)
                    </span>
                    <span className="text-xs font-mono font-bold text-[#78716C]">0 điểm</span>
                  </button>
                )}
              </div>

              <div>
                <label
                  htmlFor="manual-note-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Ghi chú
                </label>
                <input
                  id="manual-note-input"
                  type="text"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  placeholder="VD: Điểm danh bổ sung, Ban tổ chức..."
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="h-10 px-4 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-xl cursor-pointer transition-colors"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={manualSaving}
                  className="h-10 px-5 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{manualSaving ? 'Đang lưu...' : 'Lưu điểm danh thủ công'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL IMPORT EXCEL CHO SỰ KIỆN HIỆN TẠI
      ===================================================================== */}
      {showExcelModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="excel-modal-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-4xl rounded-2xl border border-[#EFE6E0] p-6 shadow-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#EFE6E0]">
              <div className="min-w-0">
                <h3 id="excel-modal-title" className="text-base font-bold text-[#1C1917] truncate">
                  Import Excel cho sự kiện: {currentEvent.title}
                </h3>
                <p className="text-xs text-[#78716C] mt-0.5">
                  Tự động nhận diện 6 cột: STT, Mã sinh viên, Họ và tên, Lớp, Có mặt ("X"), Ghi chú
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowExcelModal(false)}
                aria-label="Đóng hộp thoại Import Excel"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4 overflow-y-auto space-y-4 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleExcelFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-10 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Chọn file Excel (.xlsx, .xls)</span>
                  </button>
                  {uploadedFileName && (
                    <span className="text-xs font-mono text-[#78716C]">
                      {uploadedFileName}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSampleExcel}
                    className="h-9 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải file mẫu</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSampleExcel}
                    className="h-9 px-3 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Nạp dữ liệu mẫu</span>
                  </button>
                </div>
              </div>

              {excelError && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                  {excelError}
                </div>
              )}

              {parseResult?.fatalError && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                  {parseResult.fatalError}
                </div>
              )}

              {parseResult && !parseResult.fatalError && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3 text-xs">
                    <div>
                      Hợp lệ & Có mặt ("X"):{' '}
                      <strong className="text-[#15803D] font-mono">
                        {validAttendedExcelRows.length} SV
                      </strong>{' '}
                      · Dòng lỗi:{' '}
                      <strong className="text-[#DC2626] font-mono">
                        {errorExcelRows.length} dòng
                      </strong>
                    </div>

                    {errorExcelRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewRows((prev) => prev.filter((r) => r.isValid))
                        }
                        className="h-8 px-3 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
                      >
                        Loại bỏ tất cả dòng lỗi ({errorExcelRows.length})
                      </button>
                    )}
                  </div>

                  <div className="border border-[#EFE6E0] rounded-xl overflow-x-auto max-h-72">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] font-bold text-[#78716C]">
                          <th className="py-2 px-3">STT</th>
                          <th className="py-2 px-3">Mã sinh viên</th>
                          <th className="py-2 px-3">Họ và tên</th>
                          <th className="py-2 px-3">Lớp</th>
                          <th className="py-2 px-3 text-center">Có mặt</th>
                          <th className="py-2 px-3">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE6E0]">
                        {previewRows.map((row) => (
                          <tr
                            key={row.rowIndex}
                            className={!row.isValid ? 'bg-[#FEF2F2] text-[#DC2626]' : ''}
                          >
                            <td className="py-2 px-3 font-mono">{row.stt}</td>
                            <td className="py-2 px-3 font-mono font-bold">
                              {row.studentCode || '(Thiếu mã)'}
                            </td>
                            <td className="py-2 px-3">{row.fullName}</td>
                            <td className="py-2 px-3 font-mono">{row.className}</td>
                            <td className="py-2 px-3 text-center font-mono font-bold">
                              {row.isAttended ? 'X' : '—'}
                            </td>
                            <td className="py-2 px-3">
                              {!row.isValid ? (
                                <span className="text-[#DC2626] font-semibold">
                                  {row.errorReason}
                                </span>
                              ) : row.isAttended ? (
                                <span className="text-[#15803D] font-semibold">
                                  Hợp lệ (+{formatPoints(currentEvent.points)} điểm)
                                </span>
                              ) : (
                                <span className="text-[#78716C]">Vắng mặt (bỏ qua)</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[#EFE6E0] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowExcelModal(false)}
                className="h-10 px-4 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-xl cursor-pointer transition-colors"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={excelSaving || validAttendedExcelRows.length === 0}
                onClick={handleConfirmExcelImport}
                className="h-10 px-5 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] text-white rounded-xl cursor-pointer transition-colors"
              >
                {excelSaving
                  ? 'Đang lưu...'
                  : `Xác nhận lưu (${validAttendedExcelRows.length} SV có mặt)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL XÁC NHẬN XUẤT EXCEL KHI CÒN SINH VIÊN CHỜ DUYỆT
      ===================================================================== */}
      {showExportPendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-pending-confirm-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xl rounded-2xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5 text-[#B45309]" />
              </div>
              <p
                id="export-pending-confirm-title"
                className="text-sm font-bold text-[#1C1917] leading-snug pt-1"
              >
                Vẫn còn sinh viên chờ duyệt! Tiếp tục xuất Excel?
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  pendingAttendancePartsRef.current = null;
                  setShowExportPendingConfirm(false);
                }}
                className="h-9 px-4 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-xl cursor-pointer transition-colors"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void executeExportAttendanceExcel()}
                className="h-9 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl cursor-pointer transition-colors"
              >
                Tiếp tục
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL SỬA THÔNG TIN RIÊNG CỦA 1 BUỔI */}
      {showEditSessionModal && isMultiSession && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-session-modal-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xl rounded-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="edit-session-modal-title" className="text-base font-bold text-[#1C1917]">
                Sửa buổi
              </h3>
              <button
                type="button"
                onClick={() => setShowEditSessionModal(false)}
                aria-label="Đóng hộp thoại sửa buổi"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editSessionError && (
              <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] rounded-xl p-3 text-xs">
                {editSessionError}
              </div>
            )}

            <form onSubmit={handleSaveSessionEdit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="edit-session-label-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Tên buổi <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="edit-session-label-input"
                  type="text"
                  required
                  maxLength={100}
                  value={editSessionLabel}
                  onChange={(e) => setEditSessionLabel(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-session-date-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Ngày diễn ra <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="edit-session-date-input"
                  type="datetime-local"
                  required
                  value={editSessionDateStr}
                  onChange={(e) => setEditSessionDateStr(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-session-status-input"
                  className="block text-xs font-semibold text-[#1C1917] mb-1"
                >
                  Trạng thái
                </label>
                <select
                  id="edit-session-status-input"
                  value={editSessionStatus}
                  onChange={(e) => setEditSessionStatus(e.target.value as EventStatus)}
                  className="w-full h-10 px-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                >
                  <option value="upcoming">Sắp diễn ra</option>
                  <option value="ongoing">Đang diễn ra</option>
                  <option value="reviewing">Đang đối soát</option>
                  <option value="finalized">Đã chốt danh sách</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditSessionModal(false)}
                  className="h-9 px-4 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-xl cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingSessionEdit}
                  className="h-9 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white rounded-xl cursor-pointer"
                >
                  {savingSessionEdit ? 'Đang lưu...' : 'Lưu buổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN CHỐT RIÊNG 1 BUỔI */}
      {showFinalizeSessionModal && isMultiSession && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="finalize-session-modal-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] border border-[#EFE6E0] shadow-xl rounded-2xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-[#DC2626]">
              <Lock className="w-5 h-5 shrink-0" />
              <h3 id="finalize-session-modal-title" className="text-base font-bold text-[#1C1917]">
                Chốt buổi "{getSessionDisplayLabel(currentEvent)}"
              </h3>
            </div>

            <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3 text-xs text-[#78716C] space-y-1">
              <div>
                • Điểm chuẩn:{' '}
                <strong className="font-mono text-[#15803D]">
                  +{formatPoints(currentEvent.points)} điểm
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
                onClick={() => setShowFinalizeSessionModal(false)}
                className="h-9 px-4 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] rounded-xl cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmFinalizeCurrentSession()}
                className="h-9 px-4 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl cursor-pointer"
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

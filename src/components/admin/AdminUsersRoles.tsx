import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { EventDoc, UserDoc, UserRole } from '../../types/models';
import {
  calculateApprovedPointsForSemester,
  canAdminToggleRole,
  formatDateVN,
  formatPoints,
  formatUserFacingErrorMessage,
  getParticipationResultSummary,
  parseStudentAccountsSheetRows,
} from '../../utils/logic';
import {
  DEFAULT_USERS_TABLE_PAGE_SIZE,
  paginateList,
  USERS_TABLE_PAGE_SIZE_OPTIONS,
} from '../../utils/userListPagination';

export const AdminUsersRoles: React.FC = () => {
  const {
    currentUser,
    users,
    usersLoading,
    refreshUsers,
    semesters,
    selectedSemesterId,
    events,
    participations,
    toggleUserAdminRole,
    importStudentAccountsFromExcel,
  } = useApp();

  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'student' | 'admin'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_USERS_TABLE_PAGE_SIZE);

  // Xem chi tiết hồ sơ sinh viên
  const [inspectedUser, setInspectedUser] = useState<UserDoc | null>(null);
  const [inspectSemesterId, setInspectSemesterId] = useState<string>(selectedSemesterId);

  // Hộp thoại xác nhận Bổ nhiệm / Thu hồi quyền Admin
  const [roleChangeTarget, setRoleChangeTarget] = useState<{
    user: UserDoc;
    nextRole: UserRole;
  } | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Nạp tài khoản sinh viên từ Excel theo từng lô
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    processed: number;
    total: number;
  } | null>(null);
  const [importSummary, setImportSummary] = useState<{
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    errors: Array<{ studentCode: string; reason: string }>;
  } | null>(null);

  const eventsById = useMemo(() => {
    const map: Record<string, EventDoc> = {};
    events.forEach((e) => {
      map[e.id] = e;
    });
    return map;
  }, [events]);

  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    users.forEach((u) => {
      if (u.className) set.add(u.className.toUpperCase());
    });
    return Array.from(set).sort();
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users
      .filter((u) => (classFilter === 'ALL' ? true : u.className.toUpperCase() === classFilter))
      .filter((u) => (roleFilter === 'ALL' ? true : u.role === roleFilter))
      .filter((u) => {
        if (!q) return true;
        return (
          u.studentCode.toLowerCase().includes(q) ||
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return a.studentCode.localeCompare(b.studentCode);
      });
  }, [users, classFilter, roleFilter, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [classFilter, roleFilter, searchQuery, pageSize]);

  const paginatedUsers = useMemo(
    () => paginateList(filteredUsers, currentPage, pageSize),
    [filteredUsers, currentPage, pageSize]
  );

  // Tính nhanh điểm học kỳ đang chọn cho các sinh viên ở trang hiện tại
  const pointsByStudentCode = useMemo(() => {
    const map: Record<string, number> = {};
    paginatedUsers.items.forEach((u) => {
      const stuParts = participations.filter((p) => p.studentCode === u.studentCode);
      map[u.studentCode] = calculateApprovedPointsForSemester(
        stuParts,
        eventsById,
        selectedSemesterId
      );
    });
    return map;
  }, [paginatedUsers.items, participations, eventsById, selectedSemesterId]);

  const handleRequestRoleToggle = (user: UserDoc) => {
    setErrorMsg(null);
    setFeedbackMsg(null);

    if (!currentUser) return;
    const check = canAdminToggleRole(currentUser.studentCode, user.studentCode);
    if (!check.allowed) {
      setErrorMsg(check.reason);
      return;
    }

    const nextRole: UserRole = user.role === 'admin' ? 'student' : 'admin';
    setRoleChangeTarget({ user, nextRole });
  };

  const handleConfirmRoleChange = async () => {
    if (!roleChangeTarget) return;
    setErrorMsg(null);
    try {
      await toggleUserAdminRole(
        roleChangeTarget.user.studentCode,
        roleChangeTarget.nextRole
      );
      setFeedbackMsg(
        roleChangeTarget.nextRole === 'admin'
          ? `Đã bổ nhiệm Admin cho ${roleChangeTarget.user.fullName} (${roleChangeTarget.user.studentCode}).`
          : `Đã thu hồi quyền Admin của ${roleChangeTarget.user.fullName} (${roleChangeTarget.user.studentCode}).`
      );
      setRoleChangeTarget(null);
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
      setRoleChangeTarget(null);
    }
  };

  const handleImportAccountsExcelChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMsg(null);
    setFeedbackMsg(null);
    setImportSummary(null);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setErrorMsg('File Excel không có dữ liệu.');
        return;
      }

      const worksheet = workbook.Sheets[firstSheetName];
      const rows2D = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: '',
      });
      const parsed = parseStudentAccountsSheetRows(rows2D);
      if (parsed.fatalError) {
        setErrorMsg(parsed.fatalError);
        return;
      }

      if (parsed.students.length === 0) {
        setErrorMsg('Không có dòng sinh viên hợp lệ.');
        return;
      }

      setImportingExcel(true);
      setImportProgress({ processed: 0, total: parsed.students.length });

      const result = await importStudentAccountsFromExcel(
        parsed.students,
        (processed, total) => {
          setImportProgress({ processed, total });
        }
      );

      setImportSummary({
        created: result.created,
        updated: result.updated,
        skipped: result.skipped + parsed.duplicateCount,
        failed: result.failed + parsed.invalidCount,
        errors: result.errors,
      });
    } catch (err: unknown) {
      setErrorMsg(formatUserFacingErrorMessage(err));
    } finally {
      setImportingExcel(false);
      setImportProgress(null);
      if (excelInputRef.current) {
        excelInputRef.current.value = '';
      }
    }
  };

  // Dữ liệu chi tiết của sinh viên đang xem
  const inspectedParticipations = useMemo(() => {
    if (!inspectedUser) return [];
    const activeSem = inspectSemesterId || selectedSemesterId;
    return participations
      .filter(
        (p) =>
          p.studentCode === inspectedUser.studentCode &&
          (!activeSem || p.semesterId === activeSem)
      )
      .map((p) => ({
        participation: p,
        event: eventsById[p.eventId],
      }))
      .filter((item) => Boolean(item.event));
  }, [inspectedUser, participations, inspectSemesterId, selectedSemesterId, eventsById]);

  const inspectedTotalPoints = useMemo(() => {
    if (!inspectedUser) return 0;
    const activeSem = inspectSemesterId || selectedSemesterId;
    const stuParts = participations.filter(
      (p) => p.studentCode === inspectedUser.studentCode
    );
    return calculateApprovedPointsForSemester(stuParts, eventsById, activeSem);
  }, [inspectedUser, participations, eventsById, inspectSemesterId, selectedSemesterId]);

  return (
    <div className="space-y-6 text-[#1C1917]">
      {/* Bộ lọc Lớp, Vai trò & Tìm kiếm tức thì */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#EFE6E0] pb-4">
          <div>
            <h2 className="text-base font-bold text-[#1C1917]">
              Quản lý Sinh viên, Lớp & Phân quyền Admin
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-xs font-mono tabular-nums text-[#78716C]">
              Tổng số hồ sơ:{' '}
              <strong className="text-[#1C1917]">{users.length.toLocaleString('vi-VN')}</strong> ·
              Admin:{' '}
              <strong className="text-[#1C1917]">
                {users.filter((u) => u.role === 'admin').length}
              </strong>
            </div>

            <button
              type="button"
              disabled={usersLoading || importingExcel}
              onClick={() => void refreshUsers()}
              className="h-9 px-3 bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:opacity-60 text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${usersLoading ? 'animate-spin' : ''}`} />
              <span>{usersLoading ? 'Đang tải...' : 'Tải lại'}</span>
            </button>

            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleImportAccountsExcelChange}
              aria-label="Chọn file Excel nạp tài khoản sinh viên"
              className="hidden"
            />
            <button
              type="button"
              disabled={importingExcel}
              onClick={() => excelInputRef.current?.click()}
              className="h-9 px-3.5 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              {importingExcel ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              <span>
                {importingExcel && importProgress
                  ? `Đang nạp ${importProgress.processed}/${importProgress.total}`
                  : 'Nhập Excel'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="users-search-input"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Tìm kiếm tức thì (Mã SV / Họ tên)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="users-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Nhập mã sinh viên hoặc họ tên..."
                className="w-full h-10 pl-9 pr-3 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="users-class-select"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Bộ lọc theo Lớp
            </label>
            <select
              id="users-class-select"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="w-full h-10 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              <option value="ALL">Tất cả các lớp ({availableClasses.length} lớp)</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  Lớp {cls}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="users-role-select"
              className="block text-xs font-semibold text-[#1C1917] mb-1.5"
            >
              Bộ lọc Vai trò
            </label>
            <select
              id="users-role-select"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'student' | 'admin')}
              className="w-full h-10 px-3 text-sm font-medium bg-[#FFFFFF] border border-[#E7E5E4] rounded-xl text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
            >
              <option value="ALL">Tất cả vai trò</option>
              <option value="student">Sinh viên (student)</option>
              <option value="admin">Quản trị viên (admin)</option>
            </select>
          </div>
        </div>

        {importingExcel && importProgress && (
          <div
            role="status"
            className="bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-4 py-3 space-y-2 text-xs text-[#9A3412] font-semibold"
          >
            <div className="flex items-center justify-between gap-2">
              <span>
                Đang nạp {importProgress.processed}/{importProgress.total}
              </span>
              <span className="font-mono tabular-nums">
                {Math.round(
                  (importProgress.processed / Math.max(1, importProgress.total)) * 100
                )}
                %
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#FFEDD5] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#DC2626] transition-all duration-200"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (importProgress.processed / Math.max(1, importProgress.total)) * 100
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {importSummary && (
          <div
            role="status"
            className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-4 py-3 space-y-2 text-xs text-[#15803D]"
          >
            <div className="flex items-center justify-between gap-2 font-semibold">
              <div className="flex items-center gap-2 flex-wrap">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span>
                  Tạo mới: {importSummary.created} · Cập nhật: {importSummary.updated} · Bỏ qua:{' '}
                  {importSummary.skipped} · Lỗi: {importSummary.failed}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setImportSummary(null)}
                aria-label="Đóng kết quả nạp Excel"
                className="w-6 h-6 rounded-md hover:bg-[#BBF7D0]/60 flex items-center justify-center text-[#15803D] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {importSummary.errors.length > 0 && (
              <ul className="max-h-32 overflow-y-auto bg-[#FFFFFF] border border-[#FECACA] rounded-lg divide-y divide-[#FEE2E2] text-[#DC2626] font-medium">
                {importSummary.errors.map((errItem, idx) => (
                  <li key={`${errItem.studentCode}_${idx}`} className="px-3 py-1.5 flex gap-2">
                    <span className="font-mono font-bold shrink-0">{errItem.studentCode}</span>
                    <span>{errItem.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {feedbackMsg && (
          <div
            role="status"
            className="bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl px-4 py-3 flex items-center gap-2 text-xs text-[#15803D] font-medium"
          >
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 flex items-center gap-2 text-xs text-[#DC2626] font-medium"
          >
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Bảng danh sách Sinh viên & Phân quyền */}
      <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#EFE6E0] bg-[#FAF7F5] text-[11px] font-bold text-[#78716C]">
                <th className="py-3 px-4">Mã sinh viên</th>
                <th className="py-3 px-4">Họ và tên</th>
                <th className="py-3 px-4">Lớp</th>
                <th className="py-3 px-4">Trạng thái liên kết</th>
                <th className="py-3 px-4 text-right">Điểm rèn luyện kỳ này</th>
                <th className="py-3 px-4">Vai trò</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE6E0] text-sm">
              {usersLoading && users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-xs text-[#78716C]">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Loader2 className="w-4 h-4 animate-spin text-[#DC2626]" />
                      <span>Đang tải đầy đủ danh sách hồ sơ sinh viên...</span>
                    </span>
                  </td>
                </tr>
              ) : paginatedUsers.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-xs text-[#78716C]">
                    Không tìm thấy hồ sơ sinh viên phù hợp với bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                paginatedUsers.items.map((u) => {
                const isSelf = currentUser?.studentCode === u.studentCode;
                const pts = pointsByStudentCode[u.studentCode] || 0;

                return (
                  <tr key={u.studentCode} className="hover:bg-[#FAF7F5]/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-[#1C1917]">
                      {u.studentCode}
                      {isSelf && (
                        <span className="ml-2 text-[11px] font-sans font-semibold text-[#DC2626]">
                          (Bạn)
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setInspectSemesterId(selectedSemesterId);
                          setInspectedUser(u);
                        }}
                        className="font-semibold text-[#1C1917] hover:underline text-left cursor-pointer"
                      >
                        {u.fullName}
                      </button>
                      <div className="text-xs font-mono text-[#78716C]">{u.email}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono font-semibold text-[#1C1917]">
                      {u.className}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      {u.uid ? (
                        <span className="text-[#15803D] font-semibold">Đã kích hoạt</span>
                      ) : (
                        <span className="text-[#78716C]">Chưa kích hoạt</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-[#15803D]">
                      {pts} điểm
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      {u.role === 'admin' ? (
                        <div>
                          <span className="font-bold text-[#1C1917]">Quản trị viên (admin)</span>
                          {u.promotedBy && (
                            <div className="text-[11px] text-[#78716C] font-mono">
                              Bổ nhiệm bởi: {u.promotedBy}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#78716C] font-medium">Sinh viên (student)</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectSemesterId(selectedSemesterId);
                            setInspectedUser(u);
                          }}
                          className="h-8 px-2.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Hồ sơ</span>
                        </button>

                        {u.role === 'student' ? (
                          <button
                            type="button"
                            onClick={() => handleRequestRoleToggle(u)}
                            className="h-8 px-2.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <Shield className="w-3.5 h-3.5" />
                            <span>Bổ nhiệm Admin</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => handleRequestRoleToggle(u)}
                            title={
                              isSelf
                                ? 'Không thể tự gỡ quyền Admin của chính mình'
                                : 'Thu hồi quyền Admin'
                            }
                            className={`h-8 px-2.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors ${
                              isSelf
                                ? 'bg-[#F5F5F4] text-[#A8A29E] border border-[#E7E5E4] cursor-not-allowed'
                                : 'text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] cursor-pointer'
                            }`}
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>{isSelf ? 'Admin hiện tại' : 'Thu hồi Admin'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>

        {/* Thanh phân trang bảng hồ sơ sinh viên */}
        {paginatedUsers.totalItems > 0 && (
          <div className="px-4 py-3 border-t border-[#EFE6E0] bg-[#FAF7F5]/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-[#78716C]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono tabular-nums">
                Hiển thị{' '}
                <strong className="text-[#1C1917]">
                  {paginatedUsers.startItem.toLocaleString('vi-VN')}–
                  {paginatedUsers.endItem.toLocaleString('vi-VN')}
                </strong>{' '}
                /{' '}
                <strong className="text-[#1C1917]">
                  {paginatedUsers.totalItems.toLocaleString('vi-VN')}
                </strong>{' '}
                hồ sơ
              </span>

              <label className="inline-flex items-center gap-1.5">
                <span>Mỗi trang</span>
                <select
                  aria-label="Số hồ sơ mỗi trang"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="h-8 px-2 text-xs font-mono font-semibold bg-[#FFFFFF] border border-[#E7E5E4] rounded-lg text-[#1C1917] focus:outline-none focus:border-[#DC2626]"
                >
                  {USERS_TABLE_PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={!paginatedUsers.hasPrev}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="h-8 px-2.5 bg-[#FFFFFF] hover:bg-[#FFF7ED] disabled:opacity-45 disabled:hover:bg-[#FFFFFF] text-[#1C1917] border border-[#E7E5E4] rounded-lg inline-flex items-center gap-1 font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Trước</span>
              </button>

              <span className="font-mono tabular-nums px-2 text-[#1C1917] font-semibold">
                Trang {paginatedUsers.currentPage} / {paginatedUsers.totalPages}
              </span>

              <button
                type="button"
                disabled={!paginatedUsers.hasNext}
                onClick={() => setCurrentPage((p) => Math.min(paginatedUsers.totalPages, p + 1))}
                className="h-8 px-2.5 bg-[#FFFFFF] hover:bg-[#FFF7ED] disabled:opacity-45 disabled:hover:bg-[#FFFFFF] text-[#1C1917] border border-[#E7E5E4] rounded-lg inline-flex items-center gap-1 font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>Sau</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal Hồ sơ chi tiết sinh viên */}
      {inspectedUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="student-profile-modal-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-xl rounded-2xl border border-[#EFE6E0] overflow-hidden shadow-lg max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-[#EFE6E0] flex items-center justify-between">
              <div>
                <h3
                  id="student-profile-modal-title"
                  className="text-base font-bold text-[#1C1917]"
                >
                  Hồ sơ rèn luyện sinh viên: {inspectedUser.fullName}
                </h3>
                <p className="text-xs font-mono text-[#78716C] mt-0.5">
                  Mã SV: {inspectedUser.studentCode} · Lớp: {inspectedUser.className} ·{' '}
                  {inspectedUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedUser(null)}
                aria-label="Đóng hồ sơ sinh viên"
                className="w-8 h-8 rounded-lg hover:bg-[#FAF7F5] flex items-center justify-center text-[#78716C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-4">
                <div>
                  <label
                    htmlFor="inspect-semester-select"
                    className="block text-xs font-semibold text-[#78716C] mb-1"
                  >
                    Chọn học kỳ xem điểm
                  </label>
                  <select
                    id="inspect-semester-select"
                    value={inspectSemesterId}
                    onChange={(e) => setInspectSemesterId(e.target.value)}
                    className="h-9 px-3 text-xs font-semibold bg-[#FFFFFF] border border-[#E7E5E4] rounded-lg text-[#1C1917] focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="text-right">
                  <div className="text-xs text-[#78716C]">Tổng điểm được duyệt</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#15803D]">
                    +{inspectedTotalPoints} điểm
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-[#1C1917] mb-2.5">
                  Danh sách sự kiện đã ghi nhận ({inspectedParticipations.length})
                </h4>

                {inspectedParticipations.length === 0 ? (
                  <div className="border border-[#EFE6E0] rounded-xl p-6 text-center text-xs text-[#78716C]">
                    <Award className="w-6 h-6 text-[#A8A29E] mx-auto mb-1.5" />
                    Sinh viên chưa có bản ghi tham gia sự kiện nào trong học kỳ này.
                  </div>
                ) : (
                  <div className="border border-[#EFE6E0] rounded-xl divide-y divide-[#EFE6E0]">
                    {inspectedParticipations.map(({ participation, event }) => {
                      const summary = getParticipationResultSummary(participation, event.points);
                      return (
                        <div
                          key={participation.id}
                          className="p-3.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#1C1917] text-sm">
                              {event.title}
                            </div>
                            <div className="text-[#78716C] mt-0.5 font-mono">
                              {formatDateVN(event.eventDate)} · Nguồn: {participation.source} · Trạng thái:{' '}
                              <span className="font-semibold text-[#1C1917]">
                                {participation.status}
                              </span>
                            </div>
                            {participation.note && (
                              <div className="text-[#78716C] mt-1">
                                Ghi chú: {participation.note}
                              </div>
                            )}
                          </div>
                          <div className="font-mono tabular-nums font-bold text-sm shrink-0 text-right">
                            {summary.earnedPoints > 0 ? (
                              <div className="text-[#15803D]">
                                +{formatPoints(summary.earnedPoints)} /{' '}
                                {formatPoints(summary.maxPoints)} điểm
                              </div>
                            ) : (
                              <div className="text-[#B45309]">
                                {participation.status === 'rejected' ? 'Bị từ chối' : 'Chờ duyệt'}
                                {summary.hasCustomMaxPoints && (
                                  <div className="text-[11px] text-[#9A3412] mt-0.5">
                                    Mức riêng: +{formatPoints(summary.maxPoints)} đ
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-[#EFE6E0] bg-[#FAF7F5] flex justify-end">
              <button
                type="button"
                onClick={() => setInspectedUser(null)}
                className="h-9 px-4 bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold rounded-xl cursor-pointer"
              >
                Đóng hồ sơ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận Bổ nhiệm / Thu hồi quyền Admin */}
      {roleChangeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#FFFFFF] w-full max-w-md rounded-2xl border border-[#EFE6E0] p-6 shadow-lg">
            <div className="flex items-center gap-3 text-[#DC2626] mb-3">
              <Shield className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-[#1C1917]">
                {roleChangeTarget.nextRole === 'admin'
                  ? 'Xác nhận bổ nhiệm quyền Admin'
                  : 'Xác nhận thu hồi quyền Admin'}
              </h3>
            </div>

            <p className="text-sm text-[#78716C] leading-relaxed mb-4">
              {roleChangeTarget.nextRole === 'admin' ? (
                <>
                  Bạn sắp cấp quyền <strong>Quản trị viên (Admin)</strong> cho tài khoản{' '}
                  <strong>{roleChangeTarget.user.fullName}</strong> (
                  <span className="font-mono font-bold">
                    {roleChangeTarget.user.studentCode}
                  </span>
                  ). Tài khoản này sẽ có toàn quyền quản lý học kỳ, sự kiện, import Excel và phân quyền.
                </>
              ) : (
                <>
                  Bạn sắp thu hồi quyền <strong>Quản trị viên (Admin)</strong> của tài khoản{' '}
                  <strong>{roleChangeTarget.user.fullName}</strong> (
                  <span className="font-mono font-bold">
                    {roleChangeTarget.user.studentCode}
                  </span>
                  ) và chuyển về vai trò <strong>Sinh viên (student)</strong>.
                </>
              )}
            </p>

            <div className="bg-[#FAF7F5] border border-[#EFE6E0] rounded-xl p-3 text-xs text-[#78716C] font-mono mb-5">
              Người thực hiện (promotedBy): {currentUser?.studentCode}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRoleChangeTarget(null)}
                className="h-10 px-4 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-xl cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleConfirmRoleChange}
                className="h-10 px-4 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-xl cursor-pointer"
              >
                {roleChangeTarget.nextRole === 'admin'
                  ? 'Xác nhận bổ nhiệm'
                  : 'Xác nhận thu hồi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

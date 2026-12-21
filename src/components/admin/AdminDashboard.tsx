import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, DatabaseBackup, Eye, FileCheck2, LogOut, Menu, Users, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AdminAppealsPage } from './AdminAppealsPage';
import { AdminBackupPage } from './AdminBackupPage';
import { AdminSemestersEvents } from './AdminSemestersEvents';
import { AdminUsersRoles } from './AdminUsersRoles';

type AdminSection = 'events' | 'appeals' | 'users' | 'backup';

const MIN_SIDEBAR_WIDTH = 240;
const MAX_SIDEBAR_WIDTH = 420;
const DEFAULT_SIDEBAR_WIDTH = 288;

export const AdminDashboard: React.FC = () => {
  const { currentUser, appeals, setViewMode, logout } = useApp();
  const [activeSection, setActiveSection] = useState<AdminSection>(() =>
    // Quay về từ trang đăng nhập Google Drive thì mở thẳng mục Sao lưu
    new URLSearchParams(window.location.search).has('driveBackup') ? 'backup' : 'events'
  );

  const pendingAppealsCount = useMemo(
    () => appeals.filter((a) => a.status === 'pending').length,
    [appeals]
  );

  // Trạng thái đóng/mở menu kéo ngang thống nhất cho cả Laptop/PC, Tablet và Điện thoại
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(DEFAULT_SIDEBAR_WIDTH);
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const touchStartXRef = useRef<number | null>(null);

  const navItems: {
    id: AdminSection;
    label: string;
    icon: React.ReactNode;
    badgeCount?: number;
  }[] = [
    {
      id: 'events',
      label: 'Quản trị sự kiện',
      icon: <Calendar className="w-5 h-5 shrink-0" />,
    },
    {
      id: 'appeals',
      label: 'Phúc khảo',
      icon: <FileCheck2 className="w-5 h-5 shrink-0" />,
      badgeCount: pendingAppealsCount,
    },
    {
      id: 'users',
      label: 'Sinh viên & Phân quyền',
      icon: <Users className="w-5 h-5 shrink-0" />,
    },
    {
      id: 'backup',
      label: 'Sao lưu dữ liệu',
      icon: <DatabaseBackup className="w-5 h-5 shrink-0" />,
    },
  ];

  // Xử lý kéo ngang (drag-to-resize) cạnh phải của menu trên cả máy tính, tablet và điện thoại
  const startResizing = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMove = (clientX: number) => {
      if (clientX < 140) {
        setIsMenuOpen(false);
        setIsResizing(false);
      } else {
        const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 32);
        const clamped = Math.max(
          MIN_SIDEBAR_WIDTH,
          Math.min(maxAllowed, clientX)
        );
        setSidebarWidth(clamped);
      }
    };

    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) handleMove(e.touches[0].clientX);
    };
    const onStop = () => setIsResizing(false);

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onStop);
    window.addEventListener('touchmove', onTouchMove);
    window.addEventListener('touchend', onStop);

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onStop);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onStop);
    };
  }, [isResizing]);

  // Hỗ trợ vuốt ngang (swipe) để đóng/mở menu
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches[0]) {
      touchStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || !e.changedTouches[0]) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    if (!isMenuOpen && touchStartXRef.current < 40 && deltaX > 60) {
      setIsMenuOpen(true);
    }
    if (isMenuOpen && deltaX < -60) {
      setIsMenuOpen(false);
    }
    touchStartXRef.current = null;
  };

  if (!currentUser) return null;

  const handleSelectSection = (id: AdminSection) => {
    setActiveSection(id);
    setIsMenuOpen(false);
  };

  const handleSwitchToUserScreen = () => {
    setIsMenuOpen(false);
    setViewMode('student');
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={`min-h-screen bg-[#FAF7F5] text-[#1C1917] flex flex-col relative ${
        isResizing ? 'select-none cursor-col-resize' : ''
      }`}
    >
      {/* Lớp nền mờ khi mở Menu kéo ngang trên mọi thiết bị */}
      {isMenuOpen && (
        <div
          role="presentation"
          onClick={() => setIsMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Thanh Menu Kéo Ngang (Thống nhất trên Laptop/PC, Tablet và Điện thoại) */}
      <aside
        style={{ width: `${sidebarWidth}px`, maxWidth: '88vw' }}
        className={`fixed top-0 left-0 z-50 h-screen bg-[#3F1013] border-r border-white/12 flex flex-col justify-between transition-transform duration-200 ease-out ${
          isMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        <div>
          {/* Header trong Menu */}
          <div className="h-16 px-4 border-b border-white/12 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-white/95 p-1 flex items-center justify-center shrink-0">
                <img
                  src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
                  alt="Logo Học viện Kỹ thuật mật mã"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="text-sm font-bold text-white tracking-tight truncate">
                ACTVN Quản trị
              </div>
            </div>

            {/* Nút đóng menu */}
            <button
              type="button"
              onClick={() => setIsMenuOpen(false)}
              title="Thu gọn menu"
              aria-label="Đóng menu"
              className="w-9 h-9 rounded-xl btn-sidebar-glass flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Các mục điều hướng chính + Nút Màn hình người dùng */}
          <nav aria-label="Điều hướng quản trị viên" className="p-3 space-y-1.5">
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  className={`w-full rounded-xl text-left px-3.5 py-2.5 flex items-center gap-3 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#9A251B] text-white font-semibold'
                      : 'text-[#F5D0C5] hover:bg-white/10 hover:text-white font-medium'
                  }`}
                >
                  {item.icon}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs leading-tight truncate">{item.label}</div>
                  </div>
                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    <span
                      aria-label={`${item.badgeCount} đơn chờ xử lý`}
                      className="min-w-[20px] h-5 px-1.5 rounded-md bg-[#DC2626] text-white font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0"
                    >
                      {item.badgeCount}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Nút chức năng "Màn hình người dùng" kính mờ nằm trong mục menu */}
            <div className="pt-2 mt-2 border-t border-white/12">
              <button
                type="button"
                onClick={handleSwitchToUserScreen}
                className="w-full rounded-xl text-left px-3.5 py-2.5 flex items-center gap-3 btn-sidebar-glass font-semibold transition-colors cursor-pointer"
              >
                <Eye className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs leading-tight truncate">
                    Màn hình người dùng
                  </div>
                </div>
              </button>
            </div>
          </nav>
        </div>

        {/* Thông tin Admin & Đăng xuất */}
        <div className="p-3.5 border-t border-white/12">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {currentUser.fullName}
              </div>
              <div className="text-[11px] font-mono text-[#F5D0C5] truncate">
                {currentUser.studentCode} · Admin
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Đăng xuất"
              aria-label="Đăng xuất khỏi hệ thống"
              className="w-9 h-9 rounded-xl btn-sidebar-glass flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Thanh nắm kéo ngang (Resize Handle) ở cạnh phải menu để kéo thu phóng độ rộng */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Kéo ngang để thu phóng độ rộng menu"
          title="Kéo ngang để thu phóng độ rộng menu"
          onMouseDown={startResizing}
          onTouchStart={startResizing}
          className="absolute top-0 -right-1.5 w-3 h-full cursor-col-resize group z-50"
        >
          <div
            className={`w-1 h-full mx-auto transition-colors ${
              isResizing ? 'bg-[#DC2626]' : 'bg-transparent group-hover:bg-[#EA580C]'
            }`}
          />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header: dải chuyển sắc Scarlet Glow, nút menu kính mờ */}
        <header className="sticky top-0 z-30 h-16 bg-scarlet-header border-b border-white/15 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              title="Mở menu điều hướng"
              aria-label="Mở menu điều hướng"
              className="relative w-10 h-10 rounded-xl btn-header-glass inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
              {pendingAppealsCount > 0 && (
                <span
                  aria-label={`${pendingAppealsCount} đơn phúc khảo chờ xử lý`}
                  className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-white text-[#DC2626] font-mono text-[10px] font-bold flex items-center justify-center shadow-xs"
                >
                  {pendingAppealsCount}
                </span>
              )}
            </button>

            <div className="w-9 h-9 rounded-full bg-white/95 p-1 flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
                alt="Logo Học viện Kỹ thuật mật mã"
                className="w-full h-full object-contain"
              />
            </div>

            <h1 className="text-base font-bold text-white truncate">
              {navItems.find((i) => i.id === activeSection)?.label}
            </h1>
          </div>

          <span className="font-mono text-xs font-semibold text-white hidden sm:inline shrink-0">
            {currentUser.studentCode}
          </span>
        </header>

        {/* Nội dung phân hệ đang chọn */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeSection === 'events' && <AdminSemestersEvents />}
          {activeSection === 'appeals' && <AdminAppealsPage />}
          {activeSection === 'users' && <AdminUsersRoles />}
          {activeSection === 'backup' && <AdminBackupPage />}
        </main>
      </div>
    </div>
  );
};

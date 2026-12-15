/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { LoginView } from './components/auth/LoginView';
import { OnboardingView } from './components/auth/OnboardingView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StudentPortal } from './components/student/StudentPortal';
import { AppProvider, useApp } from './context/AppContext';

const AppRouter: React.FC = () => {
  const {
    authReady,
    currentUser,
    onboardingPending,
    viewMode,
  } = useApp();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAF7F5] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <img
            src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
            alt="Logo Học viện Kỹ thuật mật mã"
            className="w-14 h-14 object-contain mx-auto"
          />
          <p className="text-xs font-medium text-[#78716C]">
            Đang kết nối hệ thống ACTVN...
          </p>
        </div>
      </div>
    );
  }

  // Nếu tài khoản đã xác thực nhưng chưa có hồ sơ trong users/{studentCode}
  if (onboardingPending) {
    return <OnboardingView />;
  }

  // Chưa đăng nhập -> Hiển thị màn hình Đăng nhập
  if (!currentUser) {
    return <LoginView />;
  }

  // Bắt buộc kiểm tra cứng currentUser?.role === 'admin' trước khi render <AdminDashboard />
  const isVerifiedAdmin = currentUser?.role === 'admin';
  if (isVerifiedAdmin && viewMode === 'admin') {
    return <AdminDashboard />;
  }

  // Mặc định cho Sinh viên (hoặc khi Admin bấm xem thử góc nhìn Sinh viên) -> Mobile-First Portal
  return <StudentPortal />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppRouter />
      </AppProvider>
    </ErrorBoundary>
  );
}

import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  Mail,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { validateAndExtractActvnEmail } from '../../utils/logic';

type AuthScreenMode = 'login' | 'forgot';

export const LoginView: React.FC = () => {
  const {
    loginWithEmailPassword,
    sendPasswordResetLink,
    authError,
    clearAuthError,
  } = useApp();

  const [mode, setMode] = useState<AuthScreenMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSuccessEmail, setResetSuccessEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (nextMode: AuthScreenMode) => {
    clearAuthError();
    setLocalError(null);
    setResetSuccessEmail(null);
    setShowPassword(false);
    setMode(nextMode);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);

    const check = validateAndExtractActvnEmail(email);
    if (!check.isValid) {
      setLocalError(
        check.errorMessage || 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)'
      );
      return;
    }

    if (!password) {
      setLocalError('Vui lòng nhập mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      await loginWithEmailPassword(email, password);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Không thể đăng nhập.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);
    setResetSuccessEmail(null);

    const check = validateAndExtractActvnEmail(email);
    if (!check.isValid || !check.normalizedEmail) {
      setLocalError(
        check.errorMessage || 'Vui lòng sử dụng email do Học viện cấp (@actvn.edu.vn)'
      );
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordResetLink(check.normalizedEmail);
      setResetSuccessEmail(check.normalizedEmail);
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Không thể gửi email đặt lại mật khẩu.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError || authError;

  return (
    <div className="min-h-screen bg-[#FAF7F5] flex flex-col justify-between p-4 sm:p-8 text-[#1C1917]">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between py-2">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
            alt="Logo Học viện Kỹ thuật mật mã"
            className="w-11 h-11 object-contain shrink-0"
          />
          <div>
            <div className="text-sm font-bold text-[#1C1917] tracking-tight">
              Học viện Kỹ thuật mật mã
            </div>
            <div className="text-xs text-[#78716C]">
              Hệ thống Quản lý Sự kiện & Điểm rèn luyện
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-md w-full mx-auto my-auto py-6">
        <div className="bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-6 sm:p-8 shadow-xs">
          {mode === 'login' && (
            <>
              <div className="flex justify-center mb-4">
                <img
                  src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
                  alt="Logo Học viện Kỹ thuật mật mã"
                  className="w-16 h-16 object-contain"
                />
              </div>

              <h1 className="text-2xl font-bold text-[#1C1917] tracking-tight text-center mb-6">
                Đăng nhập hệ thống
              </h1>

              {displayedError && (
                <div
                  role="alert"
                  className="mb-5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3.5 flex items-start gap-2.5 text-[#DC2626]"
                >
                  <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="text-xs leading-relaxed font-medium">{displayedError}</div>
                </div>
              )}

              <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                  >
                    Email trường (@actvn.edu.vn)
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setLocalError(null);
                    }}
                    placeholder="CT000000@actvn.edu.vn"
                    className="w-full h-11 px-3.5 text-sm font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-[#1C1917]"
                    >
                      Mật khẩu
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-semibold text-[#9A3412] hover:text-[#DC2626] hover:underline cursor-pointer"
                    >
                      Quên mật khẩu?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setLocalError(null);
                      }}
                      placeholder="Nhập mật khẩu"
                      className="w-full h-11 pl-3.5 pr-11 text-sm bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="min-h-[44px] min-w-[44px] absolute right-0 top-0 flex items-center justify-center text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-5 py-3 bg-[#DC2626] hover:bg-[#B91C1C] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border disabled:border-[#E7E5E4] text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>{submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
                </button>
              </form>
            </>
          )}

          {mode === 'forgot' && (
            <>
              <div className="flex items-center justify-between mb-4">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-[#9A3412] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Quay lại</span>
                </button>
              </div>

              <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mb-4">
                <KeyRound className="w-6 h-6" />
              </div>

              <h1 className="text-xl font-bold text-[#1C1917] tracking-tight mb-5">
                Khôi phục mật khẩu
              </h1>

              {displayedError && (
                <div
                  role="alert"
                  className="mb-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3.5 flex items-start gap-2.5 text-[#DC2626]"
                >
                  <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="text-xs leading-relaxed font-medium">{displayedError}</div>
                </div>
              )}

              {resetSuccessEmail && (
                <div
                  role="status"
                  className="mb-5 bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl p-3.5 flex items-center gap-2 text-[#15803D] text-xs font-semibold"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                  <span>Đã gửi email đặt lại mật khẩu tới {resetSuccessEmail}.</span>
                </div>
              )}

              <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="forgot-email"
                    className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                  >
                    Email trường (@actvn.edu.vn)
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setLocalError(null);
                    }}
                    placeholder="CT000000@actvn.edu.vn"
                    className="w-full h-11 px-3.5 text-sm font-mono bg-[#FFFFFF] border border-[#E7E5E4] text-[#1C1917] rounded-xl focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-[#FEE2E2]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-5 py-3 bg-[#DC2626] hover:bg-[#B91C1C] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border disabled:border-[#E7E5E4] text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Mail className="w-4 h-4" />
                  <span>{submitting ? 'Đang gửi...' : 'Gửi đường dẫn đặt lại'}</span>
                </button>
              </form>
            </>
          )}
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-center py-4 text-xs text-[#78716C]">
        Học viện Kỹ thuật mật mã (ACTVN)
      </footer>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  LogOut,
  RefreshCw,
  Send,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const EmailVerificationGateView: React.FC = () => {
  const {
    unverifiedGateUser,
    checkEmailVerificationNow,
    resendVerificationEmail,
    logout,
  } = useApp();

  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Bộ đếm ngược khóa nút "Gửi lại email xác thực" 60 giây
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  if (!unverifiedGateUser) return null;

  const handleVerifiedClick = async () => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    setChecking(true);
    try {
      const verified = await checkEmailVerificationNow();
      if (!verified) {
        setErrorMsg(
          'Tài khoản của bạn vẫn chưa được xác thực. Vui lòng mở hộp thư Outlook trường (@actvn.edu.vn), kiểm tra cả mục Junk Email / Thư rác và bấm vào đường dẫn kích hoạt trước khi thử lại.'
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái xác thực email.'
      );
    } finally {
      setChecking(false);
    }
  };

  const handleResendClick = async () => {
    if (cooldownSeconds > 0 || resending) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    setResending(true);
    try {
      await resendVerificationEmail();
      setCooldownSeconds(60);
      setFeedbackMsg(
        `Đã gửi lại email xác thực tới ${unverifiedGateUser.email}. Vui lòng kiểm tra hộp thư đến và mục Junk Email / Thư rác.`
      );
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể gửi lại email xác thực.'
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF7F5] flex flex-col justify-center p-4 sm:p-6 text-[#1C1917]">
      <div className="max-w-md w-full mx-auto bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-6 sm:p-8 shadow-xs">
        <img
          src="/assets/aistudio/logo_h_c_vi_n_c502f5c5.png"
          alt="Logo Học viện Kỹ thuật mật mã"
          className="w-14 h-14 object-contain mb-4"
        />

        <h1 className="text-xl font-bold text-[#1C1917] tracking-tight mb-2">
          {unverifiedGateUser.isInvalidDomain
            ? 'Email không thuộc tên miền Học viện'
            : 'Chờ xác thực email trường (@actvn.edu.vn)'}
        </h1>

        {unverifiedGateUser.isInvalidDomain ? (
          <div
            role="alert"
            className="mb-6 bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-4 text-xs text-[#DC2626] leading-relaxed"
          >
            Tài khoản <span className="font-mono font-bold">{unverifiedGateUser.email}</span> không hợp lệ. Vui lòng sử dụng email do Học viện cấp (<span className="font-mono font-bold">@actvn.edu.vn</span>).
          </div>
        ) : (
          <>
            <p className="text-sm text-[#78716C] leading-relaxed mb-4">
              Hệ thống đã gửi đường dẫn kích hoạt tới hộp thư trường:{' '}
              <span className="font-mono font-bold text-[#1C1917]">
                {unverifiedGateUser.email}
              </span>
            </p>

            <div className="bg-[#FEF3C7] border border-[#FDE68A] rounded-xl p-4 mb-6 text-xs text-[#B45309] leading-relaxed space-y-1.5">
              <div className="font-bold">Hướng dẫn kích hoạt tài khoản:</div>
              <p>
                1. Mở hộp thư Outlook của Học viện và tìm email xác thực từ hệ thống.
              </p>
              <p>
                2. <strong>Kiểm tra cả mục Junk Email / Thư rác</strong> nếu chưa thấy trong Hộp thư đến (Inbox).
              </p>
              <p>
                3. Sau khi bấm vào đường dẫn kích hoạt trong email, quay lại đây và bấm nút <strong>"Tôi đã xác thực"</strong>.
              </p>
            </div>
          </>
        )}

        {feedbackMsg && (
          <div
            role="status"
            className="mb-4 bg-[#DCFCE7] border border-[#BBF7D0] rounded-xl p-3.5 flex items-start gap-2.5 text-[#15803D] text-xs"
          >
            <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mb-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3.5 flex items-start gap-2.5 text-[#DC2626] text-xs"
          >
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="space-y-3">
          {!unverifiedGateUser.isInvalidDomain && (
            <>
              <button
                type="button"
                disabled={checking}
                onClick={handleVerifiedClick}
                className="w-full min-h-[48px] px-4 py-3 bg-[#DC2626] hover:bg-[#B91C1C] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border disabled:border-[#E7E5E4] text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                <span>
                  {checking ? 'Đang kiểm tra trạng thái xác thực...' : 'Tôi đã xác thực'}
                </span>
              </button>

              <button
                type="button"
                disabled={cooldownSeconds > 0 || resending}
                onClick={handleResendClick}
                className="w-full min-h-[44px] px-4 py-2.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:bg-[#F5F5F4] disabled:text-[#A8A29E] disabled:border-[#E7E5E4] text-[#9A3412] border border-[#FED7AA] font-semibold text-xs rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>
                  {cooldownSeconds > 0
                    ? `Gửi lại email xác thực (${cooldownSeconds}s)`
                    : resending
                    ? 'Đang gửi lại email...'
                    : 'Gửi lại email xác thực'}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={logout}
            className="w-full min-h-[40px] px-4 py-2 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] font-semibold text-xs rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
} from 'lucide-react';
import { buildWatermarkText, formatUserFacingErrorMessage } from '../../utils/logic';
import { getServerNow } from '../../utils/serverClock';

export interface CapturedWatermarkPhoto {
  blob: Blob;
  dataUrl: string;
  sizeBytes: number;
  capturedAt: Date;
  watermarkText: string;
}

interface Props {
  isOpen: boolean;
  milestone: 'checkin' | 'checkout';
  eventTitle: string;
  studentName: string;
  studentCode: string;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirmSubmit: (photo: CapturedWatermarkPhoto) => Promise<void>;
}

/**
 * Nén ảnh trên Canvas sang image/jpeg với mức chất lượng rõ nét khoảng ~200–300 KB (tối đa < 500 KB)
 */
async function compressCanvasToJpeg(
  canvas: HTMLCanvasElement
): Promise<{ blob: Blob; dataUrl: string }> {
  const MAX_BYTES = 490 * 1024; // < 500 KB
  const TARGET_HIGH_BYTES = 300 * 1024; // ~200-300 KB
  const qualities = [0.88, 0.80, 0.72, 0.62, 0.50];

  for (const q of qualities) {
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', q)
    );
    if (blob && blob.size <= TARGET_HIGH_BYTES) {
      return { blob, dataUrl };
    }
    if (blob && blob.size < MAX_BYTES && q === qualities[qualities.length - 1]) {
      return { blob, dataUrl };
    }
  }

  const fallbackUrl = canvas.toDataURL('image/jpeg', 0.45);
  const res = await fetch(fallbackUrl);
  const fallbackBlob = await res.blob();
  return { blob: fallbackBlob, dataUrl: fallbackUrl };
}

export const CameraCaptureModal: React.FC<Props> = ({
  isOpen,
  milestone,
  eventTitle,
  studentName,
  studentCode,
  isSubmitting,
  onClose,
  onConfirmSubmit,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<CapturedWatermarkPhoto | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const milestoneLabel = milestone === 'checkin' ? 'CHECK-IN' : 'CHECK-OUT';
  const milestoneTitleVN = milestone === 'checkin' ? 'Chụp ảnh Check-in' : 'Chụp ảnh Check-out';

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const startCameraStream = useCallback(
    async (mode: 'user' | 'environment') => {
      stopCameraStream();
      setPermissionError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setPermissionError(
          'Trình duyệt hoặc thiết bị hiện tại không hỗ trợ truy cập Camera trực tiếp (navigator.mediaDevices.getUserMedia). Vui lòng mở ứng dụng bằng Chrome hoặc Safari và cấp quyền Camera.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        } catch {
          // Fallback nếu thiết bị chỉ có 1 webcam
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setCameraReady(true);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('permission') || msg.includes('denied') || msg.includes('notallowed')) {
          setPermissionError(
            'Bạn chưa cấp quyền sử dụng Camera. Vui lòng bấm vào biểu tượng ổ khóa trên thanh địa chỉ trình duyệt -> Cho phép (Allow) Camera -> bấm "Thử mở lại Camera".'
          );
        } else {
          setPermissionError(
            'Không thể kết nối với Camera trên thiết bị. Vui lòng kiểm tra quyền truy cập Camera và đảm bảo không có ứng dụng khác đang chiếm dụng Camera.'
          );
        }
      }
    },
    [stopCameraStream]
  );

  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      setCapturedPhoto(null);
      setSubmitError(null);
      return;
    }

    if (!capturedPhoto) {
      startCameraStream(facingMode);
    }

    return () => {
      stopCameraStream();
    };
  }, [isOpen, facingMode, capturedPhoto, startCameraStream, stopCameraStream]);

  if (!isOpen) return null;

  const handleSwitchCamera = () => {
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  /**
   * Vẽ khung hình từ Camera lên HTML5 <canvas>, đóng dấu Watermark sắc nét ở cạnh dưới
   * và nén JPEG < 500 KB (mục tiêu rõ nét 200–300 KB)
   */
  const handleCaptureFrame = async () => {
    setSubmitError(null);
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const rawW = video.videoWidth || 960;
    const rawH = video.videoHeight || 720;

    // Giới hạn kích thước chiều dài tối đa ~1280px để ảnh sắc nét và dung lượng ~200–300 KB
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const width = Math.max(480, Math.round(rawW * scale));
    const height = Math.max(360, Math.round(rawH * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Nếu đang dùng camera trước ('user'), lật gương ngang cho tự nhiên
    ctx.save();
    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    ctx.restore();

    const capturedAt = getServerNow();
    const watermarkText = buildWatermarkText(
      studentName,
      studentCode,
      milestoneLabel,
      capturedAt
    );

    // Đóng dấu dải nền mờ dễ đọc ở cạnh dưới ảnh + chữ Watermark sắc nét
    const barHeight = Math.max(48, Math.round(height * 0.085));
    const barY = height - barHeight;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, barY, width, barHeight);

    // Vạch nhấn màu đỏ/cam phía trên dải watermark
    ctx.fillStyle = milestone === 'checkin' ? '#dc2626' : '#f97316';
    ctx.fillRect(0, barY, width, 3);

    // Cỡ chữ tự động co giãn vừa khít chiều ngang ảnh
    let fontSize = Math.max(13, Math.round(width * 0.022));
    ctx.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    const maxTextWidth = width - 24;
    while (ctx.measureText(watermarkText).width > maxTextWidth && fontSize > 10) {
      fontSize -= 1;
      ctx.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    }

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(watermarkText, width / 2, barY + barHeight / 2 + 1);

    const { blob, dataUrl } = await compressCanvasToJpeg(canvas);

    stopCameraStream();
    setCapturedPhoto({
      blob,
      dataUrl,
      sizeBytes: blob.size,
      capturedAt,
      watermarkText,
    });
  };

  const handleRetake = () => {
    setSubmitError(null);
    setCapturedPhoto(null);
  };

  const handleConfirm = async () => {
    if (!capturedPhoto) return;
    setSubmitError(null);
    try {
      await onConfirmSubmit(capturedPhoto);
    } catch (err: unknown) {
      setSubmitError(formatUserFacingErrorMessage(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
      className="fixed inset-0 z-[65] bg-black/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-slate-900 text-white w-full max-w-lg rounded-2xl border border-slate-700 overflow-hidden shadow-2xl flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-red-600 text-white">
                {milestoneLabel}
              </span>
              <h3 id="camera-modal-title" className="text-sm font-bold text-white truncate">
                {milestoneTitleVN} trực tiếp
              </h3>
            </div>
            <p className="text-xs text-slate-400 truncate mt-0.5">{eventTitle}</p>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Đóng màn hình chụp ảnh"
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Màn hình Camera trực tiếp HOẶC Màn hình Xem lại ảnh (Preview) */}
        <div className="p-4 overflow-y-auto space-y-3 flex-1">
          <canvas ref={canvasRef} className="hidden" />

          {!capturedPhoto ? (
            /* 1. MÀN HÌNH CAMERA TRỰC TIẾP */
            <div className="space-y-3">
              <div className="relative w-full aspect-4/3 bg-black rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
                {permissionError ? (
                  <div className="p-5 text-center space-y-3 max-w-sm">
                    <AlertCircle className="w-10 h-10 text-amber-400 mx-auto" />
                    <div className="text-sm font-bold text-white">
                      Chưa thể truy cập Camera trực tiếp
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{permissionError}</p>
                    <button
                      type="button"
                      onClick={() => startCameraStream(facingMode)}
                      className="h-9 px-4 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Thử mở lại Camera</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className={`w-full h-full object-cover ${
                        facingMode === 'user' ? '-scale-x-100' : ''
                      }`}
                    />

                    {/* Nút chuyển đổi camera trước / sau */}
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      title="Đổi camera trước / sau"
                      aria-label="Đổi camera trước hoặc sau"
                      className="absolute top-3 right-3 h-9 px-3 rounded-xl bg-black/65 hover:bg-black/80 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer border border-white/15"
                    >
                      <SwitchCamera className="w-4 h-4 text-[#FED7AA]" />
                      <span>{facingMode === 'user' ? 'Camera trước' : 'Camera sau'}</span>
                    </button>

                    {/* Khung xem trước dòng thông tin sẽ đóng dấu Watermark */}
                    <div className="absolute bottom-0 inset-x-0 bg-slate-950/80 border-t-2 border-[#DC2626] px-3 py-2 text-center">
                      <div className="text-[11px] font-mono text-white truncate">
                        {studentName} | {studentCode} | {milestoneLabel}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            /* 2. MÀN HÌNH XEM LẠI ẢNH (PREVIEW) BẮT BUỘC TRƯỚC KHI NỘP */
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-emerald-400">
                  Xem lại ảnh đã đóng dấu Watermark trước khi gửi
                </span>
                <span className="font-mono text-slate-400">
                  Dung lượng: {Math.max(1, Math.round(capturedPhoto.sizeBytes / 1024))} KB
                </span>
              </div>

              <div className="relative w-full bg-black rounded-xl overflow-hidden border border-emerald-500/40">
                <img
                  src={capturedPhoto.dataUrl}
                  alt="Ảnh vừa chụp có sẵn Watermark"
                  className="w-full max-h-[55vh] object-contain mx-auto block"
                />
              </div>

              <div className="bg-slate-800/90 border border-slate-700 rounded-xl p-3 text-xs space-y-1">
                <div className="text-slate-400 font-medium">Dấu Watermark được ghi nhận:</div>
                <div className="font-mono text-white font-semibold break-all">
                  {capturedPhoto.watermarkText}
                </div>
              </div>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="bg-red-950/90 border border-red-700 text-red-200 rounded-xl p-3 text-xs flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center gap-2.5">
          {!capturedPhoto ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-4 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] text-xs font-semibold rounded-xl cursor-pointer shrink-0 transition-colors"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!cameraReady || Boolean(permissionError)}
                onClick={handleCaptureFrame}
                className="flex-1 h-11 bg-[#DC2626] hover:bg-[#B91C1C] disabled:bg-slate-700 disabled:text-slate-400 text-white text-sm font-bold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Chụp ảnh ngay</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleRetake}
                className="flex-1 h-11 bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FED7AA] disabled:opacity-50 text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Chụp lại</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirm}
                className="flex-1 h-11 bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSubmitting ? 'Đang tải ảnh lên...' : 'Xác nhận gửi'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

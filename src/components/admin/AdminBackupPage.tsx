import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Link2,
  Link2Off,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { auth } from '../../firebase/config';

interface DriveFile {
  id: string;
  name: string;
  size: number;
  createdTime: string;
  webViewLink?: string;
}

interface BackupRun {
  at: number;
  ok: boolean;
  trigger: 'manual' | 'auto';
  by?: string;
  fileName?: string;
  size?: number;
  counts?: Record<string, number>;
  error?: string;
}

interface BackupStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  connectedBy: string | null;
  connectedAt: number | null;
  autoDaily: boolean;
  keep: number;
  lastRun: BackupRun | null;
  running: boolean;
  folderUrl: string | null;
  files: DriveFile[];
  filesError: string | null;
}

const TABLE_LABELS: Record<string, string> = {
  semesters: 'Học kỳ',
  users: 'Sinh viên',
  events: 'Sự kiện',
  participations: 'Lượt tham gia',
  appeals: 'Phúc khảo',
};

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  return { Authorization: `Bearer ${token}` };
}

async function callApi<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const headers = await authHeaders();
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) throw new Error(data.error || `Lỗi máy chủ (${res.status}).`);
  return data;
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(2)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const formatTime = (value: number | string) =>
  new Date(value).toLocaleString('vi-VN', { hour12: false, timeZone: 'Asia/Ho_Chi_Minh' });

const btnPrimary =
  'h-10 px-4 bg-[#9A251B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer';
const btnSoft =
  'h-10 px-4 bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:opacity-60 text-[#9A3412] border border-[#FED7AA] text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer';
const card = 'bg-[#FFFFFF] border border-[#EFE6E0] rounded-2xl p-6 shadow-xs space-y-4';

export const AdminBackupPage: React.FC = () => {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<null | 'connect' | 'run' | 'download' | 'disconnect' | 'auto'>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await callApi<BackupStatus>('/api/admin/backup/status'));
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Không tải được trạng thái.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Kết quả trả về sau khi đăng nhập Google
    const params = new URLSearchParams(window.location.search);
    const result = params.get('driveBackup');
    if (result) {
      setNotice(
        result === 'connected'
          ? { type: 'ok', text: 'Đã kết nối Google Drive. Bấm "Sao lưu ngay" để tạo bản đầu tiên.' }
          : { type: 'error', text: params.get('message') || 'Kết nối Google Drive thất bại.' }
      );
      window.history.replaceState(null, '', window.location.pathname);
    }
    void refresh();
  }, [refresh]);

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Thao tác thất bại.' });
    } finally {
      setBusy(null);
    }
  };

  const handleConnect = () =>
    run('connect', async () => {
      const { url } = await callApi<{ url: string }>('/api/admin/backup/drive/auth-url', 'POST', {});
      window.location.href = url;
    });

  const handleBackupNow = () =>
    run('run', async () => {
      const r = await callApi<{ fileName: string; size: number; pruned: number }>(
        '/api/admin/backup/run',
        'POST',
        {}
      );
      setNotice({
        type: 'ok',
        text: `Đã sao lưu lên Drive: ${r.fileName} (${formatSize(r.size)}).${
          r.pruned ? ` Đã xóa ${r.pruned} bản cũ.` : ''
        }`,
      });
      await refresh();
    });

  const handleDownload = () =>
    run('download', async () => {
      const res = await fetch('/api/admin/backup/download', { headers: await authHeaders() });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Lỗi máy chủ (${res.status}).`);
      }
      const name =
        res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'drl-backup.json.gz';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });

  const handleToggleAuto = (enabled: boolean) =>
    run('auto', async () => {
      await callApi('/api/admin/backup/auto', 'POST', { enabled });
      setStatus((s) => (s ? { ...s, autoDaily: enabled } : s));
    });

  const handleDisconnect = () => {
    if (!window.confirm('Ngắt kết nối Google Drive? Các bản sao lưu đã có trên Drive vẫn được giữ nguyên.')) return;
    void run('disconnect', async () => {
      await callApi('/api/admin/backup/drive/disconnect', 'POST', {});
      await refresh();
    });
  };

  const last = status?.lastRun;

  return (
    <div className="space-y-6 text-[#1C1917]">
      {notice && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-start gap-2 ${
            notice.type === 'ok'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          {notice.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span className="break-words">{notice.text}</span>
        </div>
      )}

      {/* Kết nối & thao tác */}
      <div className={card}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#EFE6E0] pb-4">
          <div>
            <h2 className="text-base font-bold">Sao lưu dữ liệu lên Google Drive</h2>
            <p className="text-xs text-[#78716C] mt-1">
              Lưu toàn bộ học kỳ, sinh viên, sự kiện, lượt tham gia và phúc khảo thành 1 file nén.
            </p>
          </div>
          <button type="button" onClick={() => void refresh()} disabled={loading} className={btnSoft}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
        </div>

        {loading && !status ? (
          <div className="flex items-center gap-2 text-sm text-[#78716C]">
            <Loader2 className="w-4 h-4 animate-spin" /> Đang tải trạng thái...
          </div>
        ) : status && !status.configured ? (
          <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-sm p-4 space-y-1">
            <div className="font-semibold">Máy chủ chưa cấu hình Google Drive.</div>
            <div>
              Cần điền GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET và PUBLIC_BASE_URL trong file .env
              trên VPS (xem DEPLOY_VPS.md mục 9). Trong lúc chờ, bạn vẫn có thể bấm "Tải về máy".
            </div>
          </div>
        ) : status && !status.connected ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="text-sm text-[#57534E] flex-1">
              Chưa kết nối tài khoản Google nào. Bấm kết nối rồi đăng nhập tài khoản Google muốn lưu bản sao lưu.
            </div>
            <button type="button" onClick={handleConnect} disabled={busy !== null} className={btnPrimary}>
              {busy === 'connect' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
              Kết nối Google Drive
            </button>
          </div>
        ) : status ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#F0FDF4] text-[#166534] flex items-center justify-center shrink-0">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    Đã kết nối: {status.email || 'tài khoản Google'}
                  </div>
                  <div className="text-xs text-[#78716C]">
                    {status.connectedBy ? `Bởi ${status.connectedBy}` : ''}
                    {status.connectedAt ? ` · ${formatTime(status.connectedAt)}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {status.folderUrl && (
                  <a href={status.folderUrl} target="_blank" rel="noreferrer" className={btnSoft}>
                    <FolderOpen className="w-4 h-4" /> Mở thư mục
                  </a>
                )}
                <button type="button" onClick={handleDisconnect} disabled={busy !== null} className={btnSoft}>
                  <Link2Off className="w-4 h-4" /> Ngắt kết nối
                </button>
              </div>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-[#EFE6E0] p-3 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 w-4 h-4 accent-[#9A251B]"
                checked={status.autoDaily}
                disabled={busy !== null}
                onChange={(e) => void handleToggleAuto(e.target.checked)}
              />
              <span className="text-sm">
                <span className="font-semibold">Tự động sao lưu hằng ngày lúc 03:00</span>
                <span className="block text-xs text-[#78716C]">
                  Drive giữ {status.keep} bản mới nhất, bản cũ hơn tự xóa.
                </span>
              </span>
            </label>
          </div>
        ) : null}

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <button
            type="button"
            onClick={handleBackupNow}
            disabled={busy !== null || !status?.connected}
            className={btnPrimary}
          >
            {busy === 'run' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
            {busy === 'run' ? 'Đang sao lưu...' : 'Sao lưu ngay lên Drive'}
          </button>
          <button type="button" onClick={handleDownload} disabled={busy !== null} className={btnSoft}>
            {busy === 'download' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Tải về máy
          </button>
        </div>

        {last && (
          <div
            className={`text-xs rounded-xl px-3 py-2 ${
              last.ok ? 'bg-[#FAF7F5] text-[#57534E]' : 'bg-[#FEF2F2] text-[#991B1B]'
            }`}
          >
            Lần gần nhất: {formatTime(last.at)} ({last.trigger === 'auto' ? 'tự động' : `thủ công${last.by ? `, ${last.by}` : ''}`}) ·{' '}
            {last.ok ? (
              <>
                thành công, {last.fileName} ({formatSize(last.size || 0)})
                {last.counts && (
                  <span className="block mt-1 text-[#78716C]">
                    {Object.entries(last.counts)
                      .map(([k, v]) => `${TABLE_LABELS[k] || k}: ${v.toLocaleString('vi-VN')}`)
                      .join(' · ')}
                  </span>
                )}
              </>
            ) : (
              <>thất bại: {last.error}</>
            )}
          </div>
        )}
      </div>

      {/* Danh sách bản sao lưu trên Drive */}
      {status?.connected && (
        <div className={card}>
          <h3 className="text-sm font-bold border-b border-[#EFE6E0] pb-3">Bản sao lưu trên Drive</h3>
          {status.filesError ? (
            <div className="text-sm text-[#991B1B]">{status.filesError}</div>
          ) : status.files.length === 0 ? (
            <div className="text-sm text-[#78716C]">Chưa có bản sao lưu nào.</div>
          ) : (
            <ul className="divide-y divide-[#EFE6E0]">
              {status.files.map((f) => (
                <li key={f.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-mono truncate">{f.name}</div>
                    <div className="text-xs text-[#78716C]">
                      {formatTime(f.createdTime)} · {formatSize(f.size)}
                    </div>
                  </div>
                  {f.webViewLink && (
                    <a
                      href={f.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-[#9A3412] inline-flex items-center gap-1 shrink-0"
                    >
                      Mở <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-[#78716C]">
            Khôi phục: tải file .json.gz về VPS rồi chạy{' '}
            <code className="font-mono">npm run db:restore-backup -- &lt;file&gt; --yes</code> (xem DEPLOY_VPS.md).
          </p>
        </div>
      )}
    </div>
  );
};

# Hướng dẫn deploy lên VPS (Ubuntu 22.04/24.04)

## Kiến trúc sau khi chuyển

```
Trình duyệt ──HTTPS──> Nginx ──> Node/Express (PM2, cổng 3000)
                                   ├─ /api/db/*  : dữ liệu (PostgreSQL)
                                   ├─ /api/*     : xóa ảnh, xóa sự kiện, nạp tài khoản, cron
                                   └─ còn lại    : giao diện React (dist/)
Đăng nhập: Firebase Auth (giữ nguyên)     Ảnh: Cloudinary (giữ nguyên)
```

- Dữ liệu (học kỳ, sự kiện, điểm danh, phúc khảo, hồ sơ) nằm trong PostgreSQL trên VPS.
- Quyền truy cập trước đây do `firestore.rules` kiểm tra, nay do `server/rules.ts` kiểm tra trên máy chủ (chuyển thể đầy đủ từng điều kiện).
- Realtime: server đẩy thông báo qua Server-Sent Events (`/api/db/stream`), trình duyệt tự tải lại phần dữ liệu thay đổi.

## 1. Cài phần mềm trên VPS

```bash
sudo apt update && sudo apt install -y nginx postgresql postgresql-client certbot python3-certbot-nginx curl git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
```

## 2. Tạo database PostgreSQL

```bash
sudo -u postgres psql -c "CREATE USER drl WITH PASSWORD 'MAT_KHAU_MANH';"
sudo -u postgres psql -c "CREATE DATABASE drl OWNER drl;"
```

PostgreSQL mặc định chỉ nghe ở 127.0.0.1, không mở ra Internet. Giữ nguyên như vậy.
Bảng được server tự tạo khi khởi động lần đầu (`server/schema.sql`).

## 3. Đưa code lên và cấu hình

```bash
sudo mkdir -p /var/www/drl && sudo chown $USER /var/www/drl
# chép code vào /var/www/drl (git clone, scp hoặc WinSCP), KHÔNG chép node_modules và dist
cd /var/www/drl
cp .env.example .env && nano .env      # điền DATABASE_URL, Firebase, Cloudinary, CRON_SECRET
chmod 600 .env
sed -i 's/\r$//' deploy/*.sh            # phòng khi file bị đổi xuống dòng kiểu Windows
npm ci || npm install
npm run build
mkdir -p logs backups
```

`FIREBASE_SERVICE_ACCOUNT_KEY`: Firebase Console → Project settings → Service accounts → Generate new private key,
rồi dán nội dung JSON thành **1 dòng** trong cặp nháy đơn `'...'`.

## 4. Chuyển dữ liệu cũ từ Firestore sang PostgreSQL

```bash
npm run db:migrate-from-firestore -- --dry   # xem số lượng, chưa ghi
npm run db:migrate-from-firestore            # chép thật
```

Script đọc 5 collection `semesters, users, events, participations, appeals` (cần `FIREBASE_FIRESTORE_DATABASE_ID`
đúng với database hiện tại, của bản AI Studio là `ai-studio-actvnqunlskinimr-...`). Chạy lại nhiều lần an toàn.
Nên chạy lần cuối ngay trước khi trỏ tên miền sang VPS để không mất dữ liệu phát sinh.

Nếu cài mới (chưa có dữ liệu): đăng nhập web 1 lần bằng tài khoản quản trị, rồi chạy
`npm run db:set-admin -- MA_SINH_VIEN`.

## 5. Chạy server bằng PM2

```bash
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 startup        # làm theo lệnh nó in ra để tự chạy khi VPS khởi động lại
curl http://127.0.0.1:3000/api/health   # phải trả {"ok":true}
```

## 6. Nginx + HTTPS

```bash
sudo cp deploy/nginx-drl.conf /etc/nginx/sites-available/drl
sudo nano /etc/nginx/sites-available/drl     # đổi drl.example.com thành tên miền thật
sudo ln -s /etc/nginx/sites-available/drl /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d ten-mien-cua-ban
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

HTTPS là bắt buộc: camera điểm danh không hoạt động trên HTTP.

## 7. Crontab (dọn ảnh hết hạn + sao lưu DB)

```bash
crontab -e      # dán nội dung deploy/crontab.txt (sửa đường dẫn nếu khác /var/www/drl)
```

## 8. Việc cần làm trên Firebase Console

- Authentication → Settings → **Authorized domains**: thêm tên miền VPS.
- (Khuyến nghị) Bật App Check reCAPTCHA v3 cho tên miền mới, điền `VITE_RECAPTCHA_V3_SITE_KEY`, build lại.
- Sau khi chạy ổn và đã chuyển dữ liệu: đặt Firestore rules thành chặn toàn bộ (`allow read, write: if false;`)
  để không ai ghi vào database cũ nữa.

## 9. Sao lưu lên Google Drive (trang Admin > Sao lưu dữ liệu)

Làm 1 lần:

1. Vào https://console.cloud.google.com, chọn đúng project Firebase của web.
2. **APIs & Services > Library**: bật **Google Drive API**.
3. **APIs & Services > OAuth consent screen** (Google Auth Platform): User type **External**, điền tên app và email.
   Ở mục **Audience** bấm **Publish app** để chuyển sang *In production*.
   (Nếu để *Testing*, Google tự thu hồi quyền sau 7 ngày và sao lưu tự động sẽ dừng.
   Quyền `drive.file` không cần Google duyệt; lúc đăng nhập có thể hiện cảnh báo "app chưa xác minh", bấm *Nâng cao > Tiếp tục*.)
4. **APIs & Services > Credentials > Create credentials > OAuth client ID**, loại **Web application**.
   Ở *Authorized redirect URIs* thêm: `https://hethongsukienkma.id.vn/api/admin/backup/drive/callback`
5. Chép Client ID và Client secret vào `.env` (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `PUBLIC_BASE_URL`), rồi `pm2 restart drl` (không cần build lại).
6. Thêm dòng sao lưu Drive trong `deploy/crontab.txt` vào `crontab -e`.
7. Vào web bằng tài khoản admin > menu **Sao lưu dữ liệu** > **Kết nối Google Drive**, đăng nhập tài khoản Google muốn lưu.

Sau đó có thể bấm **Sao lưu ngay**, bật **Tự động hằng ngày** (03:00 giờ VN), hoặc **Tải về máy**.
File nằm trong thư mục *DRL - Sao lưu dữ liệu* trên Drive, giữ `BACKUP_KEEP` bản mới nhất.

## Cập nhật phiên bản mới

```bash
cd /var/www/drl
# chép code mới
npm ci || npm install
npm run build
pm2 restart drl
```

## Khôi phục từ bản sao lưu

```bash
pg_restore --clean --no-owner -d "$DATABASE_URL" backups/drl-YYYYMMDD-HHMM.dump
```

Từ file `.json.gz` tải trên Google Drive (hoặc nút *Tải về máy*), chép lên VPS rồi:

```bash
npm run db:restore-backup -- drl-backup-2026-12-21_03h00.json.gz         # xem thử số bản ghi
npm run db:restore-backup -- drl-backup-2026-12-21_03h00.json.gz --yes   # XÓA dữ liệu hiện tại và nạp lại
pm2 restart drl
```

## Chạy thử trên máy cá nhân

Cần PostgreSQL local. Trong `.env` đặt `PORT=3001`, rồi mở 2 cửa sổ:
`npm run dev:server` và `npm run dev` (Vite tự chuyển `/api` sang cổng 3001).

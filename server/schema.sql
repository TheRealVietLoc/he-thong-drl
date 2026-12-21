-- Cơ sở dữ liệu PostgreSQL thay thế Firestore.
-- Mỗi collection cũ của Firestore là một bảng: id (document ID) + data (JSONB giữ nguyên cấu trúc tài liệu).
-- Thời gian được lưu dạng {"__ts": <epoch milliseconds>} để tương thích với Timestamp phía giao diện.

CREATE TABLE IF NOT EXISTS semesters (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS participations (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appeals (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_uid_idx ON users ((data->>'uid'));
CREATE INDEX IF NOT EXISTS events_group_idx ON events ((data->>'groupId'));
CREATE INDEX IF NOT EXISTS participations_student_idx ON participations ((data->>'studentCode'));
CREATE INDEX IF NOT EXISTS participations_event_idx ON participations ((data->>'eventId'));
CREATE INDEX IF NOT EXISTS appeals_student_idx ON appeals ((data->>'studentCode'));
CREATE INDEX IF NOT EXISTS appeals_event_idx ON appeals ((data->>'eventId'));

-- Cấu hình nội bộ của máy chủ (vd. kết nối Google Drive để sao lưu).
-- KHÔNG nằm trong danh sách collection của /api/db nên trình duyệt không đọc được.
CREATE TABLE IF NOT EXISTS app_settings (
  id         text PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

# Đặc tả Bảo mật Firestore (Phase 0: Payload-First Security TDD)

## 1. Bất biến dữ liệu (Data Invariants)
1. **Xác thực tên miền bắt buộc (`@actvn.edu.vn`)**: Mọi truy cập đọc/ghi đều bị từ chối nếu người dùng chưa đăng nhập (`request.auth == null`), email chưa xác thực (`email_verified != true`), hoặc email không kết thúc bằng `@actvn.edu.vn`.
2. **Định danh Mã sinh viên (`ownStudentCode`)**: Mã sinh viên được trích xuất trực tiếp từ phần đứng trước dấu `@` của `request.auth.token.email` chuyển sang chữ IN HOA (`request.auth.token.email.split('@')[0].upper()`).
3. **Phân quyền Quản trị (`isAdmin`)**: Quyền Admin chỉ được xác nhận khi tài liệu `users/{ownStudentCode}` tồn tại trong Firestore và có trường `role == 'admin'`. Không tin tưởng bất kỳ trường `role` nào từ phía client gửi lên.
4. **Bảo vệ Hồ sơ cá nhân (`users/{studentCode}`)**:
   - Sinh viên chỉ được đọc hồ sơ của chính mình (`studentCode == ownStudentCode()`); không được phép đọc/quét danh sách hồ sơ của sinh viên khác (PII Isolation).
   - Khi sinh viên tự tạo hồ sơ lần đầu: bắt buộc `role == 'student'`, `promotedBy == null`, `uid == request.auth.uid`, `updatedAt == request.time`.
   - Khi sinh viên đã được Admin import từ Excel trước đó (`uid == null`): sinh viên chỉ được phép liên kết `uid == request.auth.uid` và `updatedAt == request.time`, giữ nguyên tuyệt đối `role`, `fullName`, `className`, `promotedBy`.
   - Chỉ Admin mới được phép bổ nhiệm hoặc thu hồi quyền (`role` chuyển giữa `'student'` và `'admin'`), và không được phép tự hạ quyền Admin của chính mình (`studentCode != ownStudentCode()`).
5. **Bảo vệ Học kỳ & Sự kiện (`semesters`, `events`)**:
   - Sinh viên đã xác thực `@actvn.edu.vn` chỉ có quyền đọc (`get`, `list`).
   - Chỉ Admin mới có quyền tạo, cập nhật, xóa học kỳ và sự kiện với kiểm tra kiểu dữ liệu, giới hạn độ dài chuỗi và `request.time`.
6. **Bảo vệ Điểm rèn luyện & Tham gia (`participations/{participationId}`)**:
   - Sinh viên chỉ được đọc (`get`, `list`) các bản ghi mà `resource.data.studentCode == ownStudentCode()`.
   - Sinh viên bị cấm tuyệt đối tự tạo hoặc tự sửa bản ghi có `status == 'approved'`, `reviewedBy`, hoặc `source == 'excel_import' | 'manual'`.
   - Chỉ Admin mới có quyền tạo/cập nhật/duyệt/xóa bản ghi tham gia sự kiện.

## 2. 12 Payload Tấn công ("Dirty Dozen" Payloads)
1. **Payload 1 (Unauthenticated Access)**: Truy cập `events` khi `request.auth == null` -> `PERMISSION_DENIED`.
2. **Payload 2 (External Domain Email)**: Đăng nhập bằng `hacker@gmail.com` đọc `semesters` -> `PERMISSION_DENIED`.
3. **Payload 3 (Unverified Email Spoof)**: Email `ct110159@actvn.edu.vn` nhưng `email_verified == false` -> `PERMISSION_DENIED`.
4. **Payload 4 (Privilege Escalation on Profile Create)**: Sinh viên tạo `users/CT110159` với `role: 'admin'` -> `PERMISSION_DENIED`.
5. **Payload 5 (Cross-User PII Leak)**: Sinh viên `CT110159` đọc `users/CT110999` -> `PERMISSION_DENIED`.
6. **Payload 6 (Shadow Field Injection)**: Sinh viên tạo `users/CT110159` kèm trường lạ `isSuperAdmin: true` -> `PERMISSION_DENIED`.
7. **Payload 7 (Role Overwrite on Excel-Imported Account Link)**: Sinh viên `CT110159` cập nhật `users/CT110159` để đổi `role: 'admin'` khi liên kết `uid` -> `PERMISSION_DENIED`.
8. **Payload 8 (Admin Self-Demotion Lockout)**: Admin `CT110001` tự cập nhật `users/CT110001` thành `role: 'student'` -> `PERMISSION_DENIED`.
9. **Payload 9 (Unauthorized Event Creation)**: Sinh viên thường tạo sự kiện mới trong `events/evt_1` -> `PERMISSION_DENIED`.
10. **Payload 10 (Forged Timestamp)**: Admin tạo `semesters/sem_1` với `createdAt` là thời gian giả mạo từ client khác `request.time` -> `PERMISSION_DENIED`.
11. **Payload 11 (Student Self-Approval of Participation)**: Sinh viên tự ghi `participations/evt1_CT110159` với `status: 'approved'` -> `PERMISSION_DENIED`.
12. **Payload 12 (Cross-Student Participation Query Scraping)**: Sinh viên `CT110159` truy vấn `participations` của `CT110222` -> `PERMISSION_DENIED`.

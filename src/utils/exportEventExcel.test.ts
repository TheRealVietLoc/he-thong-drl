import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  buildAttendanceExcelData,
  buildAttendanceWorkbook,
  buildMultiSessionAttendanceWorkbook,
  buildMultiSessionRegistrationWorkbook,
  buildRegistrationExcelData,
  buildRegistrationWorkbook,
  getAttendanceExcelFilename,
  getRegistrationExcelFilename,
  hasPendingParticipation,
  sanitizeExcelFilename,
} from './exportEventExcel';
import {
  BANNER_AUTO_HIDE_MS,
  computeRemainingBannerMs,
  enqueueFloatingBanners,
  removeFloatingBannerByKey,
} from './notificationBannerStack';
import { ParticipationDoc } from '../types/models';
import { StudentWebNotificationItem } from './logic';

function makeParticipation(
  overrides: Partial<ParticipationDoc> & Pick<ParticipationDoc, 'studentCode' | 'fullName' | 'className'>
): ParticipationDoc {
  return {
    id: `evt_1_${overrides.studentCode}`,
    eventId: 'evt_1',
    semesterId: 'sem_1',
    note: '',
    source: 'web_checkin',
    status: 'registered',
    registeredAt: new Date(2026, 11, 1, 9, 0),
    checkInPhotoPath: null,
    checkInPhotoUrl: null,
    checkInAt: null,
    checkInStatus: 'none',
    checkOutPhotoPath: null,
    checkOutPhotoUrl: null,
    checkOutAt: null,
    checkOutStatus: 'none',
    attendanceLevel: 'none',
    earnedPoints: 0,
    reviewedBy: null,
    reviewedAt: null,
    ...overrides,
  };
}

test('sanitizeExcelFilename removes all invalid Windows characters', () => {
  assert.equal(
    sanitizeExcelFilename('Danh sách: A/B\\C*D?"E<F>G|H.xlsx'),
    'Danh sách ABCDEFGH.xlsx'
  );
  assert.equal(
    getRegistrationExcelFilename('Hội thảo: AI / CTF?'),
    'Danh sách đăng ký sự kiện Hội thảo AI CTF.xlsx'
  );
  assert.equal(
    getAttendanceExcelFilename('Hội thảo: AI / CTF?'),
    'Danh sách tham gia sự kiện Hội thảo AI CTF.xlsx'
  );
});

test('hasPendingParticipation detects pending check-in, check-out, or overall pending status', () => {
  const approved = makeParticipation({
    studentCode: 'AT190001',
    fullName: 'Nguyen A',
    className: 'AT19A',
    status: 'approved',
    checkInStatus: 'approved',
    checkOutStatus: 'approved',
    attendanceLevel: 'full',
  });
  const registered = makeParticipation({
    studentCode: 'AT190002',
    fullName: 'Nguyen B',
    className: 'AT19A',
  });
  assert.equal(hasPendingParticipation([approved, registered]), false);

  const pendingCheckIn = makeParticipation({
    studentCode: 'AT190003',
    fullName: 'Nguyen C',
    className: 'AT19A',
    status: 'pending_review',
    checkInStatus: 'pending_review',
  });
  assert.equal(hasPendingParticipation([approved, pendingCheckIn]), true);

  const pendingCheckOut = makeParticipation({
    studentCode: 'AT190004',
    fullName: 'Nguyen D',
    className: 'AT19A',
    status: 'approved',
    checkInStatus: 'approved',
    checkOutStatus: 'pending_review',
    attendanceLevel: 'half',
  });
  assert.equal(hasPendingParticipation([approved, pendingCheckOut]), true);
});

test('buildRegistrationWorkbook produces exact 5-column standard formatting and sorted rows', async () => {
  const eventDate = new Date(2026, 11, 20, 8, 0); // 20/12/2026
  const participations = [
    makeParticipation({ studentCode: 'CT110159', fullName: 'Trần Hoàng Bảo', className: 'CT7A', note: 'Old note' }),
    makeParticipation({ studentCode: 'AT190204', fullName: 'Lê Thu Hà', className: 'AT19B' }),
  ];

  const { workbook, rows, fileName } = buildRegistrationWorkbook(
    { title: 'Ngày hội Việc làm 2026', eventDate },
    participations
  );

  assert.equal(fileName, 'Danh sách đăng ký sự kiện Ngày hội Việc làm 2026.xlsx');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].studentCode, 'AT190204');
  assert.equal(rows[0].note, '');
  assert.equal(rows[1].studentCode, 'CT110159');
  assert.equal(rows[1].note, '');

  // Round-trip through xlsx buffer to verify persisted formatting
  const buffer = await workbook.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);

  const ws = loaded.getWorksheet('Danh Sach');
  assert.ok(ws, 'Worksheet "Danh Sach" must exist');
  assert.equal(ws.pageSetup.paperSize, 9);
  assert.equal(ws.pageSetup.orientation, 'portrait');
  assert.equal(ws.pageSetup.fitToPage, true);
  assert.equal(ws.pageSetup.fitToWidth, 1);
  assert.equal(ws.pageSetup.fitToHeight, 0);
  assert.equal(ws.pageSetup.margins?.left, 0.75);
  assert.equal(ws.pageSetup.margins?.right, 0.75);
  assert.equal(ws.pageSetup.margins?.top, 1.0);
  assert.equal(ws.pageSetup.margins?.bottom, 1.0);

  // Column widths: 6, 14, 28, 10, 55
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((i) => ws.getColumn(i).width),
    [6, 14, 28, 10, 55]
  );

  // Header rows 1-4
  assert.equal(ws.getCell('A1').value, 'HỌC VIỆN KỸ THUẬT MẬT MÃ');
  assert.equal(ws.getCell('A1').font?.name, 'Times New Roman');
  assert.equal(ws.getCell('A1').font?.size, 12);
  assert.equal(Boolean(ws.getCell('A1').font?.bold), false);
  assert.equal(ws.getCell('A2').value, 'CLB THANH NIÊN XUNG KÍCH');
  assert.equal(ws.getCell('A2').font?.size, 13);
  assert.equal(ws.getCell('A2').font?.bold, true);
  assert.equal(ws.getCell('A3').value, '----------------');
  assert.equal(ws.getCell('D1').value, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM');
  assert.equal(ws.getCell('D2').value, 'Độc lập - Tự do - Hạnh phúc');
  assert.equal(ws.getCell('D3').value, '------------------------');
  assert.equal(ws.getCell('D4').value, 'Hà Nội, ngày ... tháng ... năm ...');
  assert.equal(ws.getCell('D4').font?.size, 13);
  assert.equal(Boolean(ws.getCell('D4').font?.bold), false);

  // Empty rows 5 and 8
  assert.equal(ws.getCell('A5').value, null);
  assert.equal(ws.getCell('A8').value, null);

  // Titles rows 6 and 7
  assert.equal(ws.getCell('A6').value, 'DANH SÁCH SINH VIÊN ĐĂNG KÝ THAM GIA');
  assert.equal(ws.getCell('A6').font?.size, 14);
  assert.equal(ws.getCell('A6').font?.bold, true);
  assert.equal(ws.getCell('A7').value, 'Ngày hội Việc làm 2026 (ngày 20/12/2026)');
  assert.equal(ws.getCell('A7').font?.size, 13);
  assert.equal(ws.getCell('A7').font?.bold, true);

  // Table header row 9
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((i) => ws.getRow(9).getCell(i).value),
    ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Ghi chú']
  );
  assert.equal(ws.getRow(9).getCell(1).font?.bold, true);
  assert.equal(ws.getRow(9).getCell(1).border?.top?.style, 'thin');

  // Student rows 10-11 & no trailing footer rows
  assert.equal(ws.rowCount, 11);
  assert.equal(ws.getRow(10).getCell(1).value, 1);
  assert.equal(ws.getRow(10).getCell(2).value, 'AT190204');
  assert.equal(ws.getRow(10).getCell(3).alignment?.horizontal, 'left');
  assert.equal(ws.getRow(10).getCell(2).alignment?.horizontal, 'center');
  assert.equal(ws.getRow(10).getCell(5).alignment?.wrapText, true);
  assert.equal(ws.getRow(10).getCell(5).value, '');
  const cellFill = ws.getRow(10).getCell(1).fill;
  assert.ok(
    cellFill === undefined || (cellFill.type === 'pattern' && cellFill.pattern === 'none'),
    'Cell background must have no fill color'
  );
});

test('buildAttendanceExcelData and buildAttendanceWorkbook enforce 3-group sorting, notes, and 6-column formatting', async () => {
  const eventDate = new Date(2026, 11, 6, 8, 0); // 06/12/2026
  const participations = [
    // Group 3: registered only
    makeParticipation({ studentCode: 'DT060118', fullName: 'Vũ Ngọc Ánh', className: 'DT6A', status: 'registered' }),
    // Group 3: rejected
    makeParticipation({
      studentCode: 'CT110220',
      fullName: 'Đỗ Tuấn Kiệt',
      className: 'CT7B',
      status: 'rejected',
      checkInStatus: 'rejected',
    }),
    // Group 3: pending review
    makeParticipation({
      studentCode: 'AT190315',
      fullName: 'Phạm Quốc Khánh',
      className: 'AT19B',
      status: 'pending_review',
      checkInStatus: 'pending_review',
    }),
    // Group 2: half - missing check-in (only check-out approved)
    makeParticipation({
      studentCode: 'CT110159',
      fullName: 'Trần Hoàng Bảo',
      className: 'CT7A',
      status: 'approved',
      checkInStatus: 'none',
      checkOutStatus: 'approved',
      attendanceLevel: 'half',
    }),
    // Group 2: half - missing check-out (only check-in approved)
    makeParticipation({
      studentCode: 'AT190204',
      fullName: 'Lê Thu Hà',
      className: 'AT19B',
      status: 'approved',
      checkInStatus: 'approved',
      checkOutStatus: 'none',
      attendanceLevel: 'half',
    }),
    // Group 1: full
    makeParticipation({
      studentCode: 'CT110002',
      fullName: 'Nguyễn B',
      className: 'CT7A',
      status: 'approved',
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
      attendanceLevel: 'full',
    }),
    // Group 1: full (should sort before CT110002)
    makeParticipation({
      studentCode: 'AT190001',
      fullName: 'Nguyễn A',
      className: 'AT19A',
      status: 'approved',
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
      attendanceLevel: 'full',
    }),
  ];

  const data = buildAttendanceExcelData({ points: 5 }, participations);
  assert.deepEqual(
    data.map((r) => ({ stt: r.stt, code: r.studentCode, coMat: r.coMat, note: r.note })),
    [
      { stt: 1, code: 'AT190001', coMat: 'X', note: '' },
      { stt: 2, code: 'CT110002', coMat: 'X', note: '' },
      { stt: 3, code: 'AT190204', coMat: 'X', note: 'Tham gia một nửa (thiếu check-out)' },
      { stt: 4, code: 'CT110159', coMat: 'X', note: 'Tham gia một nửa (thiếu check-in)' },
      { stt: 5, code: 'AT190315', coMat: '', note: 'Đang chờ duyệt' },
      { stt: 6, code: 'CT110220', coMat: '', note: 'Bị từ chối' },
      { stt: 7, code: 'DT060118', coMat: '', note: 'Đăng ký nhưng không tham gia' },
    ]
  );

  const { workbook, fileName } = buildAttendanceWorkbook(
    { title: 'Tọa đàm Mật mã', eventDate, points: 5 },
    participations
  );
  assert.equal(fileName, 'Danh sách tham gia sự kiện Tọa đàm Mật mã.xlsx');

  const buffer = await workbook.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);
  const ws = loaded.getWorksheet('Danh Sach');
  assert.ok(ws);

  // Column widths: 6, 14, 28, 10, 10, 55
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((i) => ws.getColumn(i).width),
    [6, 14, 28, 10, 10, 55]
  );

  assert.equal(ws.getCell('A6').value, 'DANH SÁCH THAM GIA SỰ KIỆN "TỌA ĐÀM MẬT MÃ"');
  assert.equal(ws.getCell('A6').alignment?.wrapText, true);
  assert.equal(ws.getCell('A7').value, '(Ngày 06/12/2026)');
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((i) => ws.getRow(9).getCell(i).value),
    ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú']
  );

  // Exactly 7 student rows (rows 10..16), no footer rows
  assert.equal(ws.rowCount, 16);
  assert.equal(ws.getRow(10).getCell(5).alignment?.horizontal, 'center');
  assert.equal(ws.getRow(12).getCell(6).value, 'Tham gia một nửa (thiếu check-out)');
  assert.equal(ws.getRow(12).getCell(6).alignment?.wrapText, true);
});

test('buildRegistrationWorkbook and buildAttendanceWorkbook handle missing eventDate cleanly', () => {
  const reg = buildRegistrationWorkbook(
    { title: 'Sự kiện không ngày', eventDate: null as unknown as Date },
    []
  );
  assert.equal(reg.workbook.getWorksheet('Danh Sach')?.getCell('A7').value, 'Sự kiện không ngày');

  const att = buildAttendanceWorkbook(
    { title: 'Sự kiện không ngày', eventDate: null as unknown as Date, points: 3 },
    []
  );
  assert.equal(att.workbook.getWorksheet('Danh Sach')?.getCell('A7').value, '');
});

test('notificationBannerStack enforces 5s pause/resume remainingMs, newest-on-top stacking, and non-mutating hide', () => {
  assert.equal(BANNER_AUTO_HIDE_MS, 5000);
  // Pause after 2200ms -> 2800ms remaining
  const rem1 = computeRemainingBannerMs(5000, 10000, 12200);
  assert.equal(rem1, 2800);
  // Resume and pause again after 1800ms -> 1000ms remaining
  const rem2 = computeRemainingBannerMs(rem1, 20000, 21800);
  assert.equal(rem2, 1000);
  // Clamp at 0
  assert.equal(computeRemainingBannerMs(rem2, 30000, 35000), 0);

  const older: StudentWebNotificationItem = {
    key: 'n1',
    eventId: 'e1',
    title: 'Older',
    body: 'Body 1',
    category: 'registration_open',
    createdAt: 1000,
    isRead: false,
  };
  const newer: StudentWebNotificationItem = {
    key: 'n2',
    eventId: 'e2',
    title: 'Newer',
    body: 'Body 2',
    category: 'checkin_open',
    createdAt: 2000,
    isRead: false,
  };
  const newest: StudentWebNotificationItem = {
    key: 'n3',
    eventId: 'e3',
    title: 'Newest',
    body: 'Body 3',
    category: 'milestone_review',
    createdAt: 3000,
    isRead: false,
  };

  // Batch enqueue puts newer on top
  const stack1 = enqueueFloatingBanners([], [older, newer]);
  assert.deepEqual(
    stack1.map((i) => i.key),
    ['n2', 'n1']
  );

  // Subsequent arrival prepends newest ABOVE existing banners
  const stack2 = enqueueFloatingBanners(stack1, [newest]);
  assert.deepEqual(
    stack2.map((i) => i.key),
    ['n3', 'n2', 'n1']
  );

  // Removing a banner from floating stack does not mutate original item's isRead flag
  const stack3 = removeFloatingBannerByKey(stack2, 'n2');
  assert.deepEqual(
    stack3.map((i) => i.key),
    ['n3', 'n1']
  );
  assert.equal(newer.isRead, false);
});

test('buildMultiSessionRegistrationWorkbook builds 1 sheet per session with sanitized names and exact headers', async () => {
  const sessions = [
    {
      id: 'evt_m2',
      title: 'Olympic KMA 2026 - Chiều: 20/12',
      eventDate: new Date(2026, 11, 20, 14, 0),
      groupTitle: 'Olympic KMA 2026',
      sessionLabel: 'Chiều: 20/12',
      sessionOrder: 2,
    },
    {
      id: 'evt_m1',
      title: 'Olympic KMA 2026 - Sáng: 20/12',
      eventDate: new Date(2026, 11, 20, 8, 0),
      groupTitle: 'Olympic KMA 2026',
      sessionLabel: 'Sáng: 20/12',
      sessionOrder: 1,
    },
    {
      id: 'evt_m3',
      title: 'Olympic KMA 2026 - Chiều: 20/12',
      eventDate: null as unknown as Date,
      groupTitle: 'Olympic KMA 2026',
      sessionLabel: 'Chiều: 20/12',
      sessionOrder: 3,
    },
  ];

  const participations = [
    makeParticipation({
      id: 'evt_m1_CT110159',
      eventId: 'evt_m1',
      studentCode: 'CT110159',
      fullName: 'Trần Hoàng Bảo',
      className: 'CT7A',
    }),
    makeParticipation({
      id: 'evt_m2_AT190204',
      eventId: 'evt_m2',
      studentCode: 'AT190204',
      fullName: 'Lê Thu Hà',
      className: 'AT19B',
    }),
  ];

  const { workbook, sheetNames, totalRows, fileName } = buildMultiSessionRegistrationWorkbook(
    sessions,
    participations
  );

  assert.equal(fileName, 'Danh sách đăng ký sự kiện Olympic KMA 2026.xlsx');
  assert.equal(totalRows, 2);
  assert.deepEqual(sheetNames, ['Sáng- 20-12', 'Chiều- 20-12', 'Chiều- 20-12 (2)']);

  const buffer = await workbook.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);

  assert.equal(loaded.worksheets.length, 3);
  const ws1 = loaded.getWorksheet('Sáng- 20-12');
  const ws2 = loaded.getWorksheet('Chiều- 20-12');
  const ws3 = loaded.getWorksheet('Chiều- 20-12 (2)');
  assert.ok(ws1 && ws2 && ws3);

  assert.equal(ws1.getCell('A6').value, 'DANH SÁCH SINH VIÊN ĐĂNG KÝ THAM GIA');
  assert.equal(ws1.getCell('A7').value, 'Olympic KMA 2026 - Sáng: 20/12 (ngày 20/12/2026)');
  assert.equal(ws1.getRow(10).getCell(2).value, 'CT110159');
  assert.equal(ws1.rowCount, 10);

  assert.equal(ws2.getCell('A7').value, 'Olympic KMA 2026 - Chiều: 20/12 (ngày 20/12/2026)');
  assert.equal(ws2.getRow(10).getCell(2).value, 'AT190204');
  assert.equal(ws2.rowCount, 10);

  // Missing valid date omits "(ngày ...)"
  assert.equal(ws3.getCell('A7').value, 'Olympic KMA 2026 - Chiều: 20/12');
  assert.equal(ws3.rowCount, 9);
});

test('buildMultiSessionAttendanceWorkbook builds 1 sheet per session with 6 columns and 3-group sorting', async () => {
  const sessions = [
    {
      id: 'evt_a1',
      title: 'Tuần lễ Tin học - Sáng ngày 1',
      eventDate: new Date(2026, 11, 21, 8, 0),
      points: 2,
      groupTitle: 'Tuần lễ Tin học',
      sessionLabel: 'Sáng ngày 1',
      sessionOrder: 1,
    },
    {
      id: 'evt_a2',
      title: 'Tuần lễ Tin học - Chiều ngày 1',
      eventDate: new Date(2026, 11, 21, 14, 0),
      points: 2,
      groupTitle: 'Tuần lễ Tin học',
      sessionLabel: 'Chiều ngày 1',
      sessionOrder: 2,
    },
  ];

  const participations = [
    makeParticipation({
      id: 'evt_a1_AT190204',
      eventId: 'evt_a1',
      studentCode: 'AT190204',
      fullName: 'Lê Thu Hà',
      className: 'AT19B',
      status: 'approved',
      checkInStatus: 'approved',
      checkOutStatus: 'approved',
      attendanceLevel: 'full',
    }),
    makeParticipation({
      id: 'evt_a2_DT060118',
      eventId: 'evt_a2',
      studentCode: 'DT060118',
      fullName: 'Vũ Ngọc Ánh',
      className: 'DT6A',
      status: 'pending_review',
      checkInStatus: 'pending_review',
    }),
  ];

  assert.equal(hasPendingParticipation(participations), true);

  const { workbook, sheetNames, totalRows, fileName } = buildMultiSessionAttendanceWorkbook(
    sessions,
    participations
  );

  assert.equal(fileName, 'Danh sách tham gia sự kiện Tuần lễ Tin học.xlsx');
  assert.deepEqual(sheetNames, ['Sáng ngày 1', 'Chiều ngày 1']);
  assert.equal(totalRows, 2);

  const buffer = await workbook.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);

  const ws1 = loaded.getWorksheet('Sáng ngày 1');
  const ws2 = loaded.getWorksheet('Chiều ngày 1');
  assert.ok(ws1 && ws2);

  assert.equal(ws1.getCell('A6').value, 'DANH SÁCH THAM GIA SỰ KIỆN "TUẦN LỄ TIN HỌC"');
  assert.equal(ws1.getCell('A7').value, '(Sáng ngày 1 - Ngày 21/12/2026)');
  assert.equal(ws1.getRow(10).getCell(5).value, 'X');
  assert.equal(ws1.getRow(10).getCell(6).value, '');

  assert.equal(ws2.getCell('A6').value, 'DANH SÁCH THAM GIA SỰ KIỆN "TUẦN LỄ TIN HỌC"');
  assert.equal(ws2.getCell('A7').value, '(Chiều ngày 1 - Ngày 21/12/2026)');
  assert.equal(ws2.getRow(10).getCell(5).value, '');
  assert.equal(ws2.getRow(10).getCell(6).value, 'Đang chờ duyệt');
});


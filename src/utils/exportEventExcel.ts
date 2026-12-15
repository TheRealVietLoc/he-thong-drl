import ExcelJS from 'exceljs';
import { EventDoc, MilestoneReviewStatus, ParticipationDoc } from '../types/models';
import { formatDateVN, getParticipationResultSummary, toDateObject } from './logic';
import {
  getGroupDisplayTitle,
  getSessionDisplayLabel,
  sanitizeExcelSheetName,
} from './multiSessionEvents';

const SHEET_NAME = 'Danh Sach';
const DEFAULT_FONT_NAME = 'Times New Roman';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

export interface RegistrationExcelRow {
  stt: number;
  studentCode: string;
  fullName: string;
  className: string;
  note: string;
}

export interface AttendanceExcelRow {
  stt: number;
  studentCode: string;
  fullName: string;
  className: string;
  coMat: 'X' | '';
  note: string;
  group: 1 | 2 | 3;
}

/**
 * Loại bỏ các ký tự không hợp lệ trong tên file Windows (\ / : * ? " < > |)
 */
export function sanitizeExcelFilename(rawName: string): string {
  const cleaned = rawName
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Danh sach.xlsx';
}

export function getRegistrationExcelFilename(eventTitle: string): string {
  return sanitizeExcelFilename(`Danh sách đăng ký sự kiện ${eventTitle.trim()}.xlsx`);
}

export function getAttendanceExcelFilename(eventTitle: string): string {
  return sanitizeExcelFilename(`Danh sách tham gia sự kiện ${eventTitle.trim()}.xlsx`);
}

export function resolveMilestoneStatus(
  p: ParticipationDoc,
  milestone: 'checkin' | 'checkout'
): MilestoneReviewStatus {
  if (milestone === 'checkin') {
    return (
      p.checkInStatus ||
      (p.checkInPhotoUrl || p.checkInPhotoPath || p.checkInAt
        ? p.status === 'approved'
          ? 'approved'
          : p.status === 'rejected'
          ? 'rejected'
          : 'pending_review'
        : 'none')
    );
  }
  return (
    p.checkOutStatus ||
    (p.checkOutPhotoUrl || p.checkOutPhotoPath || p.checkOutAt
      ? p.status === 'approved'
        ? 'approved'
        : p.status === 'rejected'
        ? 'rejected'
        : 'pending_review'
      : 'none')
  );
}

/**
 * Kiểm tra sự kiện còn ít nhất 1 sinh viên đang ở trạng thái chờ duyệt check-in hoặc check-out
 */
export function hasPendingParticipation(participations: ParticipationDoc[]): boolean {
  return participations.some((p) => {
    const ciStatus = resolveMilestoneStatus(p, 'checkin');
    const coStatus = resolveMilestoneStatus(p, 'checkout');
    return (
      ciStatus === 'pending_review' ||
      coStatus === 'pending_review' ||
      p.status === 'pending_review'
    );
  });
}

export function buildRegistrationExcelData(
  participations: ParticipationDoc[]
): RegistrationExcelRow[] {
  const sorted = [...participations].sort((a, b) =>
    a.studentCode.localeCompare(b.studentCode)
  );
  return sorted.map((p, idx) => ({
    stt: idx + 1,
    studentCode: p.studentCode,
    fullName: p.fullName,
    className: p.className,
    note: '',
  }));
}

export function buildAttendanceExcelData(
  event: Pick<EventDoc, 'points'>,
  participations: ParticipationDoc[]
): AttendanceExcelRow[] {
  const classified = participations.map((p) => {
    const ciStatus = resolveMilestoneStatus(p, 'checkin');
    const coStatus = resolveMilestoneStatus(p, 'checkout');
    const summary = getParticipationResultSummary(p, event.points);

    if (summary.attendanceLevel === 'full') {
      return {
        studentCode: p.studentCode,
        fullName: p.fullName,
        className: p.className,
        coMat: 'X' as const,
        note: '',
        group: 1 as const,
      };
    }

    if (summary.attendanceLevel === 'half') {
      const missingCheckIn = coStatus === 'approved' && ciStatus !== 'approved';
      return {
        studentCode: p.studentCode,
        fullName: p.fullName,
        className: p.className,
        coMat: 'X' as const,
        note: missingCheckIn
          ? 'Tham gia một nửa (thiếu check-in)'
          : 'Tham gia một nửa (thiếu check-out)',
        group: 2 as const,
      };
    }

    const isPending =
      ciStatus === 'pending_review' ||
      coStatus === 'pending_review' ||
      p.status === 'pending_review';
    const isRejected =
      ciStatus === 'rejected' ||
      coStatus === 'rejected' ||
      p.status === 'rejected';

    return {
      studentCode: p.studentCode,
      fullName: p.fullName,
      className: p.className,
      coMat: '' as const,
      note: isPending
        ? 'Đang chờ duyệt'
        : isRejected
        ? 'Bị từ chối'
        : 'Đăng ký nhưng không tham gia',
      group: 3 as const,
    };
  });

  classified.sort((a, b) => {
    if (a.group !== b.group) return a.group - b.group;
    return a.studentCode.localeCompare(b.studentCode);
  });

  return classified.map((row, idx) => ({
    stt: idx + 1,
    ...row,
  }));
}

function getValidEventDateText(eventDate: unknown): string | null {
  const d = toDateObject(eventDate);
  if (!d) return null;
  const formatted = formatDateVN(d, false);
  return formatted && formatted !== '—' ? formatted : null;
}

function setupCommonHeaderAndPage(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  lastColLetter: 'E' | 'F',
  columnWidths: number[]
): ExcelJS.Worksheet {
  const worksheet = workbook.addWorksheet(sheetName, {
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: {
        left: 0.75,
        right: 0.75,
        top: 1.0,
        bottom: 1.0,
        header: 0.3,
        footer: 0.3,
      },
    },
  });

  worksheet.columns = columnWidths.map((width) => ({ width }));

  const centerAlignment: Partial<ExcelJS.Alignment> = {
    horizontal: 'center',
    vertical: 'middle',
  };

  // Bên trái: A1:C1, A2:C2, A3:C3
  worksheet.mergeCells('A1:C1');
  worksheet.mergeCells('A2:C2');
  worksheet.mergeCells('A3:C3');

  const a1 = worksheet.getCell('A1');
  a1.value = 'HỌC VIỆN KỸ THUẬT MẬT MÃ';
  a1.font = { name: DEFAULT_FONT_NAME, size: 12, bold: false };
  a1.alignment = centerAlignment;

  const a2 = worksheet.getCell('A2');
  a2.value = 'CLB THANH NIÊN XUNG KÍCH';
  a2.font = { name: DEFAULT_FONT_NAME, size: 13, bold: true };
  a2.alignment = centerAlignment;

  const a3 = worksheet.getCell('A3');
  a3.value = '----------------';
  a3.font = { name: DEFAULT_FONT_NAME, size: 12, bold: true };
  a3.alignment = centerAlignment;

  // Bên phải: D1:lastCol1 đến D4:lastCol4
  worksheet.mergeCells(`D1:${lastColLetter}1`);
  worksheet.mergeCells(`D2:${lastColLetter}2`);
  worksheet.mergeCells(`D3:${lastColLetter}3`);
  worksheet.mergeCells(`D4:${lastColLetter}4`);

  const d1 = worksheet.getCell('D1');
  d1.value = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
  d1.font = { name: DEFAULT_FONT_NAME, size: 13, bold: true };
  d1.alignment = centerAlignment;

  const d2 = worksheet.getCell('D2');
  d2.value = 'Độc lập - Tự do - Hạnh phúc';
  d2.font = { name: DEFAULT_FONT_NAME, size: 14, bold: true };
  d2.alignment = centerAlignment;

  const d3 = worksheet.getCell('D3');
  d3.value = '------------------------';
  d3.font = { name: DEFAULT_FONT_NAME, size: 14, bold: true };
  d3.alignment = centerAlignment;

  const d4 = worksheet.getCell('D4');
  d4.value = 'Hà Nội, ngày ... tháng ... năm ...';
  d4.font = { name: DEFAULT_FONT_NAME, size: 13, bold: false };
  d4.alignment = centerAlignment;

  return worksheet;
}

function appendRegistrationSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  row7Text: string,
  participations: ParticipationDoc[]
): RegistrationExcelRow[] {
  const worksheet = setupCommonHeaderAndPage(workbook, sheetName, 'E', [6, 14, 28, 10, 55]);

  // Dòng 6 & Dòng 7 (gộp A:E)
  worksheet.mergeCells('A6:E6');
  const a6 = worksheet.getCell('A6');
  a6.value = 'DANH SÁCH SINH VIÊN ĐĂNG KÝ THAM GIA';
  a6.font = { name: DEFAULT_FONT_NAME, size: 14, bold: true };
  a6.alignment = { horizontal: 'center', vertical: 'middle' };

  worksheet.mergeCells('A7:E7');
  const a7 = worksheet.getCell('A7');
  a7.value = row7Text;
  a7.font = { name: DEFAULT_FONT_NAME, size: 13, bold: true };
  a7.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  if (String(a7.value).length > 65) {
    worksheet.getRow(7).height = Math.ceil(String(a7.value).length / 60) * 20;
  }

  // Dòng 9: Tiêu đề cột
  const headers = ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Ghi chú'];
  const headerRow = worksheet.getRow(9);
  headers.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: DEFAULT_FONT_NAME, size: 12, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BORDER;
  });

  // Từ Dòng 10 trở đi: Dữ liệu sinh viên
  const rows = buildRegistrationExcelData(participations);
  rows.forEach((item, idx) => {
    const row = worksheet.getRow(10 + idx);
    const values = [item.stt, item.studentCode, item.fullName, item.className, item.note];

    values.forEach((val, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.value = val;
      cell.font = { name: DEFAULT_FONT_NAME, size: 12, bold: false };
      cell.border = THIN_BORDER;

      if (colIdx === 0 || colIdx === 1 || colIdx === 3) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (colIdx === 2) {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    });
  });

  return rows;
}

function appendAttendanceSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  row6UpperTitle: string,
  row7Text: string,
  event: Pick<EventDoc, 'points'>,
  participations: ParticipationDoc[]
): AttendanceExcelRow[] {
  const worksheet = setupCommonHeaderAndPage(workbook, sheetName, 'F', [6, 14, 28, 10, 10, 55]);

  // Dòng 6 & Dòng 7 (gộp A:F)
  worksheet.mergeCells('A6:F6');
  const a6 = worksheet.getCell('A6');
  a6.value = `DANH SÁCH THAM GIA SỰ KIỆN "${row6UpperTitle}"`;
  a6.font = { name: DEFAULT_FONT_NAME, size: 14, bold: true };
  a6.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  if (String(a6.value).length > 60) {
    worksheet.getRow(6).height = Math.ceil(String(a6.value).length / 55) * 22;
  }

  worksheet.mergeCells('A7:F7');
  const a7 = worksheet.getCell('A7');
  a7.value = row7Text;
  a7.font = { name: DEFAULT_FONT_NAME, size: 13, bold: true };
  a7.alignment = { horizontal: 'center', vertical: 'middle' };

  // Dòng 9: Tiêu đề cột
  const headers = ['STT', 'Mã sinh viên', 'Họ và tên', 'Lớp', 'Có mặt', 'Ghi chú'];
  const headerRow = worksheet.getRow(9);
  headers.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: DEFAULT_FONT_NAME, size: 12, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BORDER;
  });

  // Từ Dòng 10 trở đi: Dữ liệu sinh viên
  const rows = buildAttendanceExcelData(event, participations);
  rows.forEach((item, idx) => {
    const row = worksheet.getRow(10 + idx);
    const values = [
      item.stt,
      item.studentCode,
      item.fullName,
      item.className,
      item.coMat,
      item.note,
    ];

    values.forEach((val, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.value = val;
      cell.font = { name: DEFAULT_FONT_NAME, size: 12, bold: false };
      cell.border = THIN_BORDER;

      if (colIdx === 0 || colIdx === 1 || colIdx === 3 || colIdx === 4) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (colIdx === 2) {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    });
  });

  return rows;
}

/**
 * Tạo Workbook ExcelJS cho Loại 1: Danh sách đăng ký (5 cột) — Sự kiện 1 buổi
 */
export function buildRegistrationWorkbook(
  event: Pick<EventDoc, 'title' | 'eventDate'>,
  participations: ParticipationDoc[]
): { workbook: ExcelJS.Workbook; rows: RegistrationExcelRow[]; fileName: string } {
  const workbook = new ExcelJS.Workbook();
  const dateStr = getValidEventDateText(event.eventDate);
  const cleanTitle = event.title.trim();
  const row7Text = dateStr ? `${cleanTitle} (ngày ${dateStr})` : cleanTitle;
  const rows = appendRegistrationSheet(workbook, SHEET_NAME, row7Text, participations);

  return {
    workbook,
    rows,
    fileName: getRegistrationExcelFilename(event.title),
  };
}

/**
 * Tạo Workbook ExcelJS cho Loại 1: Danh sách đăng ký (5 cột) — Sự kiện nhiều buổi (mỗi buổi 1 sheet)
 */
export function buildMultiSessionRegistrationWorkbook(
  sessions: Array<
    Pick<EventDoc, 'id' | 'title' | 'eventDate' | 'groupTitle' | 'sessionLabel' | 'sessionOrder'>
  >,
  allParticipations: ParticipationDoc[]
): {
  workbook: ExcelJS.Workbook;
  sheetNames: string[];
  totalRows: number;
  fileName: string;
} {
  const sortedSessions = [...sessions].sort((a, b) => {
    const oa = typeof a.sessionOrder === 'number' ? a.sessionOrder : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.sessionOrder === 'number' ? b.sessionOrder : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (toDateObject(a.eventDate)?.getTime() || 0) - (toDateObject(b.eventDate)?.getTime() || 0);
  });

  if (sortedSessions.length <= 1) {
    const single = sortedSessions[0];
    const singleParts = single
      ? allParticipations.filter((p) => p.eventId === single.id)
      : allParticipations;
    const res = buildRegistrationWorkbook(
      single || { title: 'Su kien', eventDate: new Date() },
      singleParts
    );
    return {
      workbook: res.workbook,
      sheetNames: [SHEET_NAME],
      totalRows: res.rows.length,
      fileName: res.fileName,
    };
  }

  const workbook = new ExcelJS.Workbook();
  const usedLowerNames = new Set<string>();
  const sheetNames: string[] = [];
  let totalRows = 0;

  const groupTitle = getGroupDisplayTitle(sortedSessions[0]);

  sortedSessions.forEach((session, idx) => {
    const label = getSessionDisplayLabel(session);
    const sheetName = sanitizeExcelSheetName(
      session.sessionLabel,
      usedLowerNames,
      session.sessionOrder || idx + 1
    );
    sheetNames.push(sheetName);

    const dateStr = getValidEventDateText(session.eventDate);
    const row7Text = dateStr
      ? `${groupTitle} - ${label} (ngày ${dateStr})`
      : `${groupTitle} - ${label}`;
    const sessionParts = allParticipations.filter((p) => p.eventId === session.id);
    const rows = appendRegistrationSheet(workbook, sheetName, row7Text, sessionParts);
    totalRows += rows.length;
  });

  return {
    workbook,
    sheetNames,
    totalRows,
    fileName: getRegistrationExcelFilename(groupTitle),
  };
}

/**
 * Tạo Workbook ExcelJS cho Loại 2: Danh sách tham gia đầy đủ trạng thái (6 cột) — Sự kiện 1 buổi
 */
export function buildAttendanceWorkbook(
  event: Pick<EventDoc, 'title' | 'eventDate' | 'points'>,
  participations: ParticipationDoc[]
): { workbook: ExcelJS.Workbook; rows: AttendanceExcelRow[]; fileName: string } {
  const workbook = new ExcelJS.Workbook();
  const dateStr = getValidEventDateText(event.eventDate);
  const cleanUpperTitle = event.title.trim().toUpperCase();
  const row7Text = dateStr ? `(Ngày ${dateStr})` : '';
  const rows = appendAttendanceSheet(
    workbook,
    SHEET_NAME,
    cleanUpperTitle,
    row7Text,
    event,
    participations
  );

  return {
    workbook,
    rows,
    fileName: getAttendanceExcelFilename(event.title),
  };
}

/**
 * Tạo Workbook ExcelJS cho Loại 2: Danh sách tham gia (6 cột) — Sự kiện nhiều buổi (mỗi buổi 1 sheet)
 */
export function buildMultiSessionAttendanceWorkbook(
  sessions: Array<
    Pick<
      EventDoc,
      'id' | 'title' | 'eventDate' | 'points' | 'groupTitle' | 'sessionLabel' | 'sessionOrder'
    >
  >,
  allParticipations: ParticipationDoc[]
): {
  workbook: ExcelJS.Workbook;
  sheetNames: string[];
  totalRows: number;
  fileName: string;
} {
  const sortedSessions = [...sessions].sort((a, b) => {
    const oa = typeof a.sessionOrder === 'number' ? a.sessionOrder : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.sessionOrder === 'number' ? b.sessionOrder : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (toDateObject(a.eventDate)?.getTime() || 0) - (toDateObject(b.eventDate)?.getTime() || 0);
  });

  if (sortedSessions.length <= 1) {
    const single = sortedSessions[0];
    const singleParts = single
      ? allParticipations.filter((p) => p.eventId === single.id)
      : allParticipations;
    const res = buildAttendanceWorkbook(
      single || { title: 'Su kien', eventDate: new Date(), points: 0 },
      singleParts
    );
    return {
      workbook: res.workbook,
      sheetNames: [SHEET_NAME],
      totalRows: res.rows.length,
      fileName: res.fileName,
    };
  }

  const workbook = new ExcelJS.Workbook();
  const usedLowerNames = new Set<string>();
  const sheetNames: string[] = [];
  let totalRows = 0;

  const groupTitle = getGroupDisplayTitle(sortedSessions[0]);
  const upperGroupTitle = groupTitle.toUpperCase();

  sortedSessions.forEach((session, idx) => {
    const label = getSessionDisplayLabel(session);
    const sheetName = sanitizeExcelSheetName(
      session.sessionLabel,
      usedLowerNames,
      session.sessionOrder || idx + 1
    );
    sheetNames.push(sheetName);

    const dateStr = getValidEventDateText(session.eventDate);
    const row7Text = dateStr ? `(${label} - Ngày ${dateStr})` : `(${label})`;
    const sessionParts = allParticipations.filter((p) => p.eventId === session.id);
    const rows = appendAttendanceSheet(
      workbook,
      sheetName,
      upperGroupTitle,
      row7Text,
      session,
      sessionParts
    );
    totalRows += rows.length;
  });

  return {
    workbook,
    sheetNames,
    totalRows,
    fileName: getAttendanceExcelFilename(groupTitle),
  };
}

async function triggerWorkbookDownload(
  workbook: ExcelJS.Workbook,
  fileName: string
): Promise<void> {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportEventRegistrationExcel(
  event: Pick<EventDoc, 'title' | 'eventDate'>,
  participations: ParticipationDoc[]
): Promise<{ rowCount: number; fileName: string }> {
  const { workbook, rows, fileName } = buildRegistrationWorkbook(event, participations);
  await triggerWorkbookDownload(workbook, fileName);
  return { rowCount: rows.length, fileName };
}

export async function exportMultiSessionRegistrationExcel(
  sessions: Array<
    Pick<EventDoc, 'id' | 'title' | 'eventDate' | 'groupTitle' | 'sessionLabel' | 'sessionOrder'>
  >,
  allParticipations: ParticipationDoc[]
): Promise<{ rowCount: number; sheetCount: number; fileName: string }> {
  const { workbook, sheetNames, totalRows, fileName } = buildMultiSessionRegistrationWorkbook(
    sessions,
    allParticipations
  );
  await triggerWorkbookDownload(workbook, fileName);
  return { rowCount: totalRows, sheetCount: sheetNames.length, fileName };
}

export async function exportEventAttendanceExcel(
  event: Pick<EventDoc, 'title' | 'eventDate' | 'points'>,
  participations: ParticipationDoc[]
): Promise<{ rowCount: number; fileName: string }> {
  const { workbook, rows, fileName } = buildAttendanceWorkbook(event, participations);
  await triggerWorkbookDownload(workbook, fileName);
  return { rowCount: rows.length, fileName };
}

export async function exportMultiSessionAttendanceExcel(
  sessions: Array<
    Pick<
      EventDoc,
      'id' | 'title' | 'eventDate' | 'points' | 'groupTitle' | 'sessionLabel' | 'sessionOrder'
    >
  >,
  allParticipations: ParticipationDoc[]
): Promise<{ rowCount: number; sheetCount: number; fileName: string }> {
  const { workbook, sheetNames, totalRows, fileName } = buildMultiSessionAttendanceWorkbook(
    sessions,
    allParticipations
  );
  await triggerWorkbookDownload(workbook, fileName);
  return { rowCount: totalRows, sheetCount: sheetNames.length, fileName };
}


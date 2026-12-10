import ExcelJS from 'exceljs';
import { STUDY_STATUS_LABELS, SUPERVISION_ROLE_LABELS } from '../../shared/regulation3638';
import {
  computeSupervisorStats,
  SUPERVISOR_HOURS_RATES,
  type SupervisorPhdDetailRow,
  type SupervisorStatsOptions,
  type SupervisorStatsResult,
} from '../../shared/supervisorStats';

const FONT_NAME = 'Times New Roman';
const BORDER_COLOR = 'FF334155';
const HEADER_FILL = 'FFF2F4F7';
const TOTAL_FILL = 'FFF8FAFC';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_COLOR } },
  left: { style: 'thin', color: { argb: BORDER_COLOR } },
  bottom: { style: 'thin', color: { argb: BORDER_COLOR } },
  right: { style: 'thin', color: { argb: BORDER_COLOR } },
};

function formatIsoToVN(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function buildSheetTitle(opts: Required<SupervisorStatsOptions>): string {
  const scopeTitle =
    opts.scope === 'internal'
      ? 'TRONG TRƯỜNG ĐH CÔNG NGHỆ (UET)'
      : opts.scope === 'external'
        ? 'NGOÀI TRƯỜNG ĐH CÔNG NGHỆ (UET)'
        : 'NGHIÊN CỨU SINH (TRONG & NGOÀI UET)';
  const termSuffix =
    opts.term === 'in_term'
      ? ' — TRONG HẠN ĐÀO TẠO'
      : opts.term === 'overdue'
        ? ' — QUÁ HẠN ĐÀO TẠO'
        : '';
  return `THỐNG KÊ CÁN BỘ HƯỚNG DẪN ${scopeTitle}${termSuffix}`;
}

function buildSheetSubtitle(opts: Required<SupervisorStatsOptions>): string {
  const rates = SUPERVISOR_HOURS_RATES[opts.period];
  const periodLabel = opts.period === 'semester' ? 'Theo Học kỳ' : 'Theo Năm học';
  const unitLabel = opts.period === 'semester' ? 'giờ/HK' : 'giờ/năm';
  const overdueNote = opts.countOverdueHours
    ? 'Có tính giờ chuẩn cho nhóm quá hạn'
    : 'Nhóm quá hạn: chỉ đếm lượt NCS, giờ chuẩn = 0';
  const statusNote = opts.includeDefended
    ? 'Gồm Đang học, Gia hạn, Chờ bảo vệ, Đã bảo vệ LATS'
    : 'Gồm Đang học, Gia hạn, Chờ bảo vệ';
  return (
    `Kỳ tính: ${periodLabel} · Ngày chốt: ${formatIsoToVN(opts.asOfDate)} · ` +
    `Định mức Từ Thạc sĩ (${rates.master.independent}/${rates.master.primary}/${rates.master.secondary} ${unitLabel}), ` +
    `Từ cử nhân (${rates.bachelor.independent}/${rates.bachelor.primary}/${rates.bachelor.secondary} ${unitLabel}) · ` +
    `${overdueNote} · ${statusNote}`
  );
}

function addSummarySheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  result: SupervisorStatsResult,
  overrideTitle?: string
) {
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 8 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
      printTitlesRow: '7:8',
    },
  });

  // Column widths (16 columns A -> P matching the UET form layout)
  ws.columns = [
    { key: 'stt', width: 6 },
    { key: 'name', width: 28 },
    { key: 'unit', width: 28 },
    { key: 'indCnt', width: 10 },
    { key: 'priCnt', width: 10 },
    { key: 'secCnt', width: 10 },
    { key: 'totCnt', width: 10 },
    { key: 'masCnt', width: 10 },
    { key: 'bacCnt', width: 10 },
    { key: 'hIndBac', width: 11 },
    { key: 'hIndMas', width: 11 },
    { key: 'hPriBac', width: 11 },
    { key: 'hPriMas', width: 11 },
    { key: 'hSecBac', width: 11 },
    { key: 'hSecMas', width: 11 },
    { key: 'totHrs', width: 14 },
  ];

  // Official UET-VNU administrative letterhead (Rows 1–2)
  ws.mergeCells('A1:F1');
  ws.getCell('A1').value = 'ĐẠI HỌC QUỐC GIA HÀ NỘI';
  ws.getCell('A1').font = { name: FONT_NAME, size: 11 };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('A2:F2');
  ws.getCell('A2').value = 'TRƯỜNG ĐẠI HỌC CÔNG NGHỆ';
  ws.getCell('A2').font = { name: FONT_NAME, size: 11, bold: true, underline: true };
  ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('J1:P1');
  ws.getCell('J1').value = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
  ws.getCell('J1').font = { name: FONT_NAME, size: 11, bold: true };
  ws.getCell('J1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('J2:P2');
  ws.getCell('J2').value = 'Độc lập - Tự do - Hạnh phúc';
  ws.getCell('J2').font = { name: FONT_NAME, size: 11, bold: true, underline: true };
  ws.getCell('J2').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getRow(1).height = 18;
  ws.getRow(2).height = 18;
  ws.getRow(3).height = 8;

  // Title & Subtitle (Rows 4–5)
  ws.mergeCells('A4:P4');
  ws.getCell('A4').value = overrideTitle || buildSheetTitle(result.options);
  ws.getCell('A4').font = { name: FONT_NAME, size: 13, bold: true };
  ws.getCell('A4').alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(4).height = 24;

  ws.mergeCells('A5:P5');
  ws.getCell('A5').value = buildSheetSubtitle(result.options);
  ws.getCell('A5').font = { name: FONT_NAME, size: 10, italic: true };
  ws.getCell('A5').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(5).height = 26;
  ws.getRow(6).height = 8;

  // 2-tier merged table header (Rows 7–8) — exact 16 columns A..P
  const singleHeaders: Array<[string, string]> = [
    ['A', 'STT'],
    ['B', 'Họ và tên Cán bộ hướng dẫn'],
    ['C', 'Đơn vị công tác'],
    ['D', 'Số NCS CBHD độc lập'],
    ['E', 'Số NCS CBHD chính'],
    ['F', 'Số NCS CBHD phụ'],
    ['G', 'Tổng số lượt NCS'],
    ['H', 'Trong đó: Từ Thạc sĩ'],
    ['I', 'Trong đó: Từ cử nhân'],
    ['P', 'Tổng giờ chuẩn quy đổi'],
  ];
  for (const [col, label] of singleHeaders) {
    ws.mergeCells(`${col}7:${col}8`);
    ws.getCell(`${col}7`).value = label;
  }

  ws.mergeCells('J7:K7');
  ws.getCell('J7').value = 'Giờ chuẩn CBHD độc lập';
  ws.getCell('J8').value = 'Từ cử nhân';
  ws.getCell('K8').value = 'Từ Thạc sĩ';

  ws.mergeCells('L7:M7');
  ws.getCell('L7').value = 'Giờ chuẩn CBHD chính';
  ws.getCell('L8').value = 'Từ cử nhân';
  ws.getCell('M8').value = 'Từ Thạc sĩ';

  ws.mergeCells('N7:O7');
  ws.getCell('N7').value = 'Giờ chuẩn CBHD phụ';
  ws.getCell('N8').value = 'Từ cử nhân';
  ws.getCell('O8').value = 'Từ Thạc sĩ';

  ws.getRow(7).height = 24;
  ws.getRow(8).height = 26;
  for (let r = 7; r <= 8; r++) {
    for (let c = 1; c <= 16; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF111827' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = THIN_BORDER;
    }
  }

  // Data rows (starting at Row 9)
  const startRow = 9;
  if (result.rows.length === 0) {
    ws.mergeCells(`A${startRow}:P${startRow}`);
    const emptyCell = ws.getCell(`A${startRow}`);
    emptyCell.value = 'Không có dữ liệu Cán bộ hướng dẫn phù hợp điều kiện lọc.';
    emptyCell.font = { name: FONT_NAME, size: 10, italic: true };
    emptyCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(startRow).height = 24;
    for (let c = 1; c <= 16; c++) ws.getCell(startRow, c).border = THIN_BORDER;
  } else {
    result.rows.forEach((item, idx) => {
      const r = startRow + idx;
      const row = ws.getRow(r);
      row.height = 20;

      row.getCell(1).value = idx + 1;
      row.getCell(2).value = item.displayName;
      row.getCell(3).value = item.workUnit || '—';
      row.getCell(4).value = item.independentCount;
      row.getCell(5).value = item.primaryCount;
      row.getCell(6).value = item.secondaryCount;
      row.getCell(7).value =
        item.coCount === 0
          ? { formula: `SUM(D${r}:F${r})`, result: item.totalPhdCount }
          : item.totalPhdCount;
      row.getCell(8).value = item.masterCount;
      row.getCell(9).value = item.bachelorCount;
      row.getCell(10).value = item.hoursIndependentBachelor;
      row.getCell(11).value = item.hoursIndependentMaster;
      row.getCell(12).value = item.hoursPrimaryBachelor;
      row.getCell(13).value = item.hoursPrimaryMaster;
      row.getCell(14).value = item.hoursSecondaryBachelor;
      row.getCell(15).value = item.hoursSecondaryMaster;
      row.getCell(16).value =
        item.hoursCo === 0
          ? { formula: `ROUND(SUM(J${r}:O${r}), 2)`, result: item.totalHours }
          : item.totalHours;

      for (let c = 1; c <= 16; c++) {
        const cell = row.getCell(c);
        cell.font = { name: FONT_NAME, size: 10, bold: c === 16 };
        cell.border = THIN_BORDER;
        if (c === 1) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (c === 2 || c === 3) {
          cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
        } else {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = c <= 9 ? '#,##0' : '#,##0.##';
        }
      }
    });
  }

  // Total row
  const lastDataRow = result.rows.length > 0 ? startRow + result.rows.length - 1 : startRow;
  const totalRowNum = lastDataRow + 1;
  ws.mergeCells(`A${totalRowNum}:C${totalRowNum}`);
  ws.getCell(`A${totalRowNum}`).value = `TỔNG CỘNG (${result.totals.supervisorCount} CBHD)`;
  ws.getRow(totalRowNum).height = 22;

  const colLetters = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'];
  const expectedTotals = [
    result.totals.independentCount,
    result.totals.primaryCount,
    result.totals.secondaryCount,
    result.totals.totalPhdCount,
    result.totals.masterCount,
    result.totals.bachelorCount,
    result.totals.hoursIndependentBachelor,
    result.totals.hoursIndependentMaster,
    result.totals.hoursPrimaryBachelor,
    result.totals.hoursPrimaryMaster,
    result.totals.hoursSecondaryBachelor,
    result.totals.hoursSecondaryMaster,
    result.totals.totalHours,
  ];

  colLetters.forEach((col, i) => {
    const cell = ws.getCell(`${col}${totalRowNum}`);
    const isHourCol = i >= 6;
    if (result.rows.length > 0) {
      cell.value = {
        formula: isHourCol ? `ROUND(SUM(${col}${startRow}:${col}${lastDataRow}), 2)` : `SUM(${col}${startRow}:${col}${lastDataRow})`,
        result: expectedTotals[i],
      };
    } else {
      cell.value = 0;
    }
    cell.numFmt = isHourCol ? '#,##0.##' : '#,##0';
  });

  for (let c = 1; c <= 16; c++) {
    const cell = ws.getCell(totalRowNum, c);
    cell.font = { name: FONT_NAME, size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_FILL } };
    cell.border = THIN_BORDER;
    cell.alignment = { horizontal: c <= 3 ? 'center' : 'right', vertical: 'middle' };
  }

  // Footnote if any PhD lacked admission_category/deadline or had co-supervision
  let footerCursor = totalRowNum + 2;
  if (
    result.totals.missingCategoryCount > 0 ||
    result.totals.missingDeadlineCount > 0 ||
    result.totals.coCount > 0
  ) {
    ws.mergeCells(`A${footerCursor}:P${footerCursor}`);
    const notes: string[] = [];
    if (result.totals.missingCategoryCount > 0) {
      notes.push(`${result.totals.missingCategoryCount} lượt NCS chưa điền đối tượng đầu vào (tạm tính theo Từ Thạc sĩ)`);
    }
    if (result.totals.missingDeadlineCount > 0) {
      notes.push(`${result.totals.missingDeadlineCount} lượt NCS chưa có ngày hạn đào tạo chuẩn`);
    }
    if (result.totals.coCount > 0) {
      notes.push(`gồm ${result.totals.coCount} lượt Đồng hướng dẫn (${result.totals.hoursCo} giờ chuẩn đã cộng vào Tổng số lượt và Tổng giờ chuẩn)`);
    }
    const noteCell = ws.getCell(`A${footerCursor}`);
    noteCell.value = `Ghi chú đối soát: ${notes.join('; ')}.`;
    noteCell.font = { name: FONT_NAME, size: 9, italic: true };
    footerCursor += 2;
  }

  // Official Signature Block
  const d = result.options.asOfDate;
  ws.mergeCells(`K${footerCursor}:P${footerCursor}`);
  ws.getCell(`K${footerCursor}`).value = `Hà Nội, ngày ${d.slice(8, 10)} tháng ${d.slice(5, 7)} năm ${d.slice(0, 4)}`;
  ws.getCell(`K${footerCursor}`).font = { name: FONT_NAME, size: 10, italic: true };
  ws.getCell(`K${footerCursor}`).alignment = { horizontal: 'center', vertical: 'middle' };

  const sigRow = footerCursor + 1;
  ws.mergeCells(`B${sigRow}:E${sigRow}`);
  ws.getCell(`B${sigRow}`).value = 'NGƯỜI LẬP BIỂU';
  ws.getCell(`B${sigRow}`).font = { name: FONT_NAME, size: 10, bold: true };
  ws.getCell(`B${sigRow}`).alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(`K${sigRow}:P${sigRow}`);
  ws.getCell(`K${sigRow}`).value = 'TRƯỞNG PHÒNG CÔNG TÁC SINH VIÊN';
  ws.getCell(`K${sigRow}`).font = { name: FONT_NAME, size: 10, bold: true };
  ws.getCell(`K${sigRow}`).alignment = { horizontal: 'center', vertical: 'middle' };

  const subSigRow = sigRow + 1;
  ws.mergeCells(`B${subSigRow}:E${subSigRow}`);
  ws.getCell(`B${subSigRow}`).value = '(Ký và ghi rõ họ tên)';
  ws.getCell(`B${subSigRow}`).font = { name: FONT_NAME, size: 9, italic: true };
  ws.getCell(`B${subSigRow}`).alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(`K${subSigRow}:P${subSigRow}`);
  ws.getCell(`K${subSigRow}`).value = '(Ký, đóng dấu và ghi rõ họ tên)';
  ws.getCell(`K${subSigRow}`).font = { name: FONT_NAME, size: 9, italic: true };
  ws.getCell(`K${subSigRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
}

function addDetailAuditSheet(wb: ExcelJS.Workbook, details: SupervisorPhdDetailRow[], opts: Required<SupervisorStatsOptions>) {
  const ws = wb.addWorksheet('Chi tiết đối soát', {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '4:4',
    },
  });

  ws.columns = [
    { key: 'stt', width: 6 },
    { key: 'sci', width: 26 },
    { key: 'unit', width: 26 },
    { key: 'scope', width: 12 },
    { key: 'code', width: 14 },
    { key: 'phd', width: 24 },
    { key: 'cohort', width: 14 },
    { key: 'status', width: 16 },
    { key: 'track', width: 18 },
    { key: 'role', width: 16 },
    { key: 'deadline', width: 14 },
    { key: 'term', width: 14 },
    { key: 'hours', width: 13 },
  ];

  ws.mergeCells('A1:M1');
  ws.getCell('A1').value = 'BẢNG CHI TIẾT ĐỐI SOÁT HƯỚNG DẪN NGHIÊN CỨU SINH';
  ws.getCell('A1').font = { name: FONT_NAME, size: 12, bold: true };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 22;

  ws.mergeCells('A2:M2');
  ws.getCell('A2').value = buildSheetSubtitle(opts);
  ws.getCell('A2').font = { name: FONT_NAME, size: 9, italic: true };
  ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 6;

  const headers = [
    'STT',
    'Cán bộ hướng dẫn',
    'Đơn vị công tác',
    'Phân loại ĐV',
    'Mã NCS',
    'Họ tên NCS',
    'Khóa',
    'Tình trạng NCS',
    'Đối tượng đầu vào',
    'Vai trò CBHD',
    'Hạn chuẩn',
    'Phân loại hạn',
    'Giờ chuẩn',
  ];
  const hRow = ws.getRow(4);
  hRow.height = 24;
  headers.forEach((h, i) => {
    const cell = hRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: FONT_NAME, size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  ws.autoFilter = 'A4:M4';

  const sorted = [...details].sort((a, b) => {
    const sCmp = a.scientistName.localeCompare(b.scientistName, 'vi');
    if (sCmp !== 0) return sCmp;
    return a.phdCode.localeCompare(b.phdCode);
  });

  sorted.forEach((d, idx) => {
    const r = 5 + idx;
    const row = ws.getRow(r);
    row.height = 19;
    row.values = [
      idx + 1,
      d.scientistName,
      d.workUnit || '—',
      d.isInternal ? 'Trong UET' : 'Ngoài UET',
      d.phdCode,
      d.phdName,
      d.cohort || '—',
      STUDY_STATUS_LABELS[d.studyStatus] || d.studyStatus,
      d.admissionCategory,
      SUPERVISION_ROLE_LABELS[d.role] || d.role,
      formatIsoToVN(d.standardDeadline) || 'Chưa có',
      d.termStatus === 'in_term' ? 'Trong hạn' : d.termStatus === 'overdue' ? 'Quá hạn' : 'Chưa rõ',
      d.hours,
    ];
    for (let c = 1; c <= 13; c++) {
      const cell = row.getCell(c);
      cell.font = { name: FONT_NAME, size: 10 };
      cell.border = THIN_BORDER;
      if (c === 1 || c === 4 || c === 5 || c === 11 || c === 12) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (c === 13) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '#,##0.##';
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      }
    }
  });
}

export async function buildSupervisorStatsFilteredWorkbook(result: SupervisorStatsResult): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'UET PhDHub - Phòng Công tác sinh viên';
  wb.created = new Date();

  const sheetLabel =
    result.options.scope === 'internal'
      ? 'CBHD Trong UET'
      : result.options.scope === 'external'
        ? 'CBHD Ngoài UET'
        : 'Thống kê CBHD';

  addSummarySheet(wb, sheetLabel, result);
  addDetailAuditSheet(wb, result.details, result.options);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

export async function buildSupervisorStatsFullPackWorkbook(
  rawRows: Parameters<typeof computeSupervisorStats>[0],
  baseOptions: Omit<SupervisorStatsOptions, 'scope' | 'term'>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'UET PhDHub - Phòng Công tác sinh viên';
  wb.created = new Date();

  const internalInTerm = computeSupervisorStats(rawRows, { ...baseOptions, scope: 'internal', term: 'in_term' });
  const internalOverdue = computeSupervisorStats(rawRows, { ...baseOptions, scope: 'internal', term: 'overdue' });
  const externalInTerm = computeSupervisorStats(rawRows, { ...baseOptions, scope: 'external', term: 'in_term' });
  const externalOverdue = computeSupervisorStats(rawRows, { ...baseOptions, scope: 'external', term: 'overdue' });
  const allCombined = computeSupervisorStats(rawRows, { ...baseOptions, scope: 'all', term: 'all' });

  addSummarySheet(wb, 'Trong UET - Trong hạn', internalInTerm);
  addSummarySheet(wb, 'Trong UET - Quá hạn', internalOverdue);
  addSummarySheet(wb, 'Ngoài UET - Trong hạn', externalInTerm);
  addSummarySheet(wb, 'Ngoài UET - Quá hạn', externalOverdue);
  addDetailAuditSheet(wb, allCombined.details, allCombined.options);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

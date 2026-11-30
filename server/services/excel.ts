import crypto from 'crypto';
import * as XLSX from 'xlsx';
import {
  computeDeadlinesCountdown,
  formatTitleDisplay,
  STUDY_STATUS_LABELS,
  SUPERVISION_ROLE_LABELS,
} from '../../shared/regulation3638';
import type {
  AuthUser,
  CommitteeMemberRole,
  CommitteeType,
  Regulation3638Config,
  StudyStatus,
  SupervisionRole,
  TrainingChangeItem,
} from '../../shared/types';
import { db, executeBatch } from '../db';
import { recordAudit } from './audit';

// ==================== Text, Date, Phone, CCCD & Name Hygiene ====================

export function nfc(v: unknown): string {
  return String(v ?? '').normalize('NFC').trim();
}

export function normHeader(h: unknown): string {
  return nfc(h)
    .toLowerCase()
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNameKey(raw: unknown): string {
  let s = nfc(raw).toLowerCase();
  // Strip academic title prefixes repeatedly
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s
      .replace(/^(gs\.?\s*tskh\.?|pgs\.?\s*tskh\.?|gs\.?\s*ts\.?|pgs\.?\s*ts\.?|gs\.?|pgs\.?|tskh\.?|ts\.?|ths\.?|cn\.?|ks\.?|prof\.?|assoc\.?\s*prof\.?|dr\.?)\s*/i, '')
      .trim();
  }
  return s.replace(/[.,;]+$/g, '').replace(/\s+/g, ' ').trim();
}

export function cleanVietnamesePhone(raw: unknown, warnings?: string[]): string {
  if (raw === null || raw === undefined || raw === '') return '';
  let s = nfc(raw).replace(/\s+/g, '').replace(/[-.()]/g, '');
  if (!s) return '';
  // Multiple phones separated by / or ; -> keep first clean part, preserve second in note if needed
  const parts = s.split(/[\/;,]/).filter(Boolean);
  let primary = parts[0] || s;
  if (/^[35789]\d{8}$/.test(primary)) {
    primary = '0' + primary;
    warnings?.push(`Khôi phục số 0 đầu SĐT (${primary})`);
  }
  return parts.length > 1 ? [primary, ...parts.slice(1)].join(' / ') : primary;
}

export function cleanCccd(raw: unknown, warnings?: string[]): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const isNum = typeof raw === 'number';
  let s = nfc(raw).replace(/\s+/g, '');
  if (!s) return '';
  // Pure digits: Vietnam CCCD is 12 digits (starts with 001..096), Excel strips leading 0s when stored as number
  if (/^\d+$/.test(s)) {
    if (s.length === 10 || s.length === 11) {
      const padded = s.padStart(12, '0');
      warnings?.push(`Khôi phục số 0 đầu CCCD (${s} → ${padded})`);
      return padded;
    }
    if (isNum && s.length < 9) {
      warnings?.push(`CCCD/Hộ chiếu có độ dài bất thường (${s.length} ký tự)`);
    }
  }
  return s;
}

export function parseFlexibleExcelDate(
  val: unknown,
  warnings?: string[],
  fieldLabel?: string
): { iso: string; extraNote: string } {
  if (val === null || val === undefined || val === '') return { iso: '', extraNote: '' };

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return { iso: `${y}-${m}-${d}`, extraNote: '' };
  }

  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 1900 && parsed.y <= 2100) {
      return {
        iso: `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`,
        extraNote: '',
      };
    }
  }

  const s = nfc(val).replace(/\.$/, '');
  if (!s) return { iso: '', extraNote: '' };

  // ISO YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    return {
      iso: `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`,
      extraNote: s.length > isoMatch[0].length + 2 ? s : '',
    };
  }

  // Handle 3-digit typo year like "25/07/224" -> "2024-07-25"
  const typoYearMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](2\d{2})(?:\D|$)/);
  if (typoYearMatch) {
    const day = Number(typoYearMatch[1]);
    const month = Number(typoYearMatch[2]);
    const rawY = typoYearMatch[3]; // e.g. 224 -> 2024
    const fixedYear = `20${rawY.slice(1)}`;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const fixedIso = `${fixedYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      warnings?.push(`Tự sửa lỗi gõ năm ở ${fieldLabel || 'Ngày'}: "${s}" → ${fixedIso}`);
      return { iso: fixedIso, extraNote: '' };
    }
  }

  // Standard VN DD/MM/YYYY (possibly followed by " và DD/MM/YYYY" or notes)
  const vnMatch = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (vnMatch) {
    let p1 = Number(vnMatch[1]);
    let p2 = Number(vnMatch[2]);
    const y = vnMatch[3];
    // If p2 > 12 and p1 <= 12, it was US M/D/YYYY
    if (p2 > 12 && p1 <= 12) {
      [p1, p2] = [p2, p1];
    }
    if (p2 >= 1 && p2 <= 12 && p1 >= 1 && p1 <= 31) {
      const iso = `${y}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
      const hasMultipleDates = /và|&|,|;/.test(s.slice((vnMatch.index || 0) + vnMatch[0].length));
      if (hasMultipleDates) {
        warnings?.push(`${fieldLabel || 'Ngày'} chứa nhiều mốc ("${s}") — lấy mốc đầu ${iso} và lưu ghi chú`);
        return { iso, extraNote: `${fieldLabel || 'Ngày'}: ${s}` };
      }
      return { iso, extraNote: '' };
    }
  }

  // Short 2-digit year D/M/YY
  const shortMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
  if (shortMatch) {
    let p1 = Number(shortMatch[1]);
    let p2 = Number(shortMatch[2]);
    const yy = Number(shortMatch[3]);
    const y = yy >= 70 ? 1900 + yy : 2000 + yy;
    if (p2 > 12 && p1 <= 12) [p1, p2] = [p2, p1];
    if (p2 >= 1 && p2 <= 12 && p1 >= 1 && p1 <= 31) {
      return { iso: `${y}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`, extraNote: '' };
    }
  }

  warnings?.push(`Không nhận diện được định dạng ngày ở ${fieldLabel || 'Ngày'}: "${s}"`);
  return { iso: s, extraNote: '' };
}

export function normalizeCohortLabel(raw: unknown, warnings?: string[]): string {
  const s = nfc(raw).replace(/\s+/g, ' ');
  if (!s) return '';
  if (s === 'QH-2019') {
    warnings?.push('Chuẩn hóa khóa "QH-2019" → "QH-2019 (K26)"');
    return 'QH-2019 (K26)';
  }
  return s.replace(/^(QH-\d{4})\s*\((K\d+)\)$/i, '$1 ($2)');
}

export function normalizeAdmissionCategory(raw: unknown, warnings?: string[]): string {
  const s = nfc(raw);
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'kinh' || low === 'hoa') {
    warnings?.push(`Chuyển cột Đối tượng "${s}" → "Từ Thạc sĩ" (khớp hạn đào tạo +3/+6)`);
    return 'Từ Thạc sĩ';
  }
  if (low === 'ths' || low === 'từ thạc sĩ' || low === 'thạc sĩ') return 'Từ Thạc sĩ';
  if (low === 'cn' || low === 'từ cử nhân' || low === 'từ đại học' || low === 'cử nhân') return 'Từ cử nhân';
  return s;
}

export function classifyStudyStatus(
  rawText: unknown,
  hasDiplomaEvidence = false
): { status: StudyStatus; isCompleted: number; detail: string } {
  const detail = nfc(rawText);
  const s = detail.toLowerCase().replace(/\s+/g, ' ');

  if (!s) {
    if (hasDiplomaEvidence) return { status: 'graduated', isCompleted: 1, detail: '' };
    return { status: 'studying', isCompleted: 0, detail: '' };
  }

  // Priority 1: Transferred
  if (s.includes('chuyển cơ sở') || s.includes('chuyển csđt') || s === 'transferred') {
    return { status: 'transferred', isCompleted: 1, detail };
  }
  // Priority 2: Withdrawn / Terminated (check BEFORE "đang học" for rows like "thôi học...\nNCS đang học tại UTS")
  if (
    s.includes('thôi học') ||
    s.includes('chấm dứt ctđt') ||
    s.includes('chấm dứt chương trình') ||
    s.includes('hết hạn') ||
    s === 'withdrawn'
  ) {
    return { status: 'withdrawn', isCompleted: 1, detail };
  }
  // Priority 3: Graduated / Received or Awarded degree (check BEFORE "đang triển khai..." for rows like "Đang triển khai..., đã nhận bằng TS")
  if (
    s.includes('nhận bằng') ||
    s.includes('có bằng') ||
    s.includes('cấp bằng') ||
    s.includes('công nhận học vị') ||
    s.includes('tốt nghiệp') ||
    s === 'graduated'
  ) {
    return { status: 'graduated', isCompleted: 1, detail };
  }
  // Priority 4: Deferred
  if (s.includes('bảo lưu') || s.includes('tạm dừng') || s === 'deferred') {
    return { status: 'deferred', isCompleted: 0, detail };
  }
  // Priority 5: Defended (still counted in CBHD Quota until graduated per UET rule!)
  if (
    s.includes('đã bảo vệ') ||
    s.includes('hoàn thành hồ sơ sau bảo vệ') ||
    s.includes('đã đánh giá lats') ||
    s === 'defended'
  ) {
    return { status: 'defended', isCompleted: 0, detail };
  }
  // Priority 6: Ready for defense / in defense pipeline
  if (
    s.includes('chờ bảo vệ') ||
    s.includes('quy trình đánh giá lats') ||
    s.includes('quy trình đglats') ||
    s.includes('quá trình đglats') ||
    s === 'ready_defense'
  ) {
    return { status: 'ready_defense', isCompleted: 0, detail };
  }
  // Priority 7: Extended
  if (s.includes('gia hạn') || s === 'extended') {
    return { status: 'extended', isCompleted: 0, detail };
  }

  if (hasDiplomaEvidence && !s.includes('đang học')) {
    return { status: 'graduated', isCompleted: 1, detail };
  }
  return { status: 'studying', isCompleted: 0, detail };
}

export interface ParsedScientistInfo {
  fullName: string;
  academicRank: string;
  academicDegree: string;
  titleDisplay: string;
  workUnit: string;
  email: string;
  phone: string;
  isInternal: number;
  nameKey: string;
}

export function detectIsInternalWorkUnit(workUnit: string, email = ''): number {
  if (email && email.toLowerCase().endsWith('@vnu.edu.vn')) {
    // Only UET or general VNU-UET emails; check if work_unit explicitly names another VNU member school
    const wu = nfc(workUnit).toLowerCase();
    if (wu && /(khoa học tự nhiên|khtn|việt nhật|vju|quốc tế|kinh tế|ngoại ngữ|y dược|giáo dục|luật|nhân văn)/.test(wu)) {
      return 0;
    }
    return 1;
  }
  const wu = nfc(workUnit).toLowerCase();
  if (!wu) return 0;
  // Carefully distinguish "Công nghệ" (UET) from "Công nghiệp" (HaUI) and "Công nghệ BC-VT" (PTIT) and "Công nghệ Sydney" (UTS)
  if (/công nghệ\s*bc|bưu chính|sydney|công nghiệp|giao thông|thông tin và truyền thông/.test(wu)) return 0;
  if (/(đh|đại học)\s*công nghệ|trường\s*đhcn|\bđhcn\b|\buet\b/.test(wu)) return 1;
  return 0;
}

export function splitRankAndDegree(combined: string, rankRaw = '', degreeRaw = '') {
  let rank = nfc(rankRaw);
  let degree = nfc(degreeRaw);
  const c = nfc(combined).toUpperCase();
  if (!rank) {
    if (/\bPGS\b|PHÓ GIÁO SƯ/.test(c)) rank = 'PGS';
    else if (/\bGS\b|GIÁO SƯ/.test(c)) rank = 'GS';
  }
  if (!degree) {
    if (/\bTSKH\b/.test(c)) degree = 'TSKH';
    else if (/\bTS\b|TIẾN SĨ/.test(c)) degree = 'TS';
    else if (/\bTHS\b|THẠC SĨ/.test(c)) degree = 'ThS';
  }
  return { rank, degree, titleDisplay: formatTitleDisplay(rank, degree) };
}

export function parseScientistCell(raw: unknown): ParsedScientistInfo | null {
  const text = nfc(raw);
  if (!text) return null;
  if (/đặc cách|bỏ qua quy trình|^(không|chưa có|n\/a|-+)$/i.test(text)) return null;

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let email = '';
  let phone = '';
  const bodyLines: string[] = [];

  for (const line of lines) {
    const emailMatch = line.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (/^email\s*:/i.test(line)) {
      if (emailMatch && !email) email = emailMatch[0].toLowerCase();
      continue;
    }
    if (/^(sđt|đt|điện thoại|tel|phone)\s*:/i.test(line)) {
      const pRaw = line.replace(/^(sđt|đt|điện thoại|tel|phone)\s*:/i, '').trim();
      if (pRaw && !phone) phone = cleanVietnamesePhone(pRaw);
      continue;
    }
    if (emailMatch && !email && bodyLines.length > 0) {
      email = emailMatch[0].toLowerCase();
      continue;
    }
    bodyLines.push(line);
  }

  if (bodyLines.length === 0) return null;

  // Combine person + affiliation lines and strip stray role label prefixes like "CBHD: "
  const mainText = bodyLines
    .join(', ')
    .replace(/,\s*,/g, ',')
    .replace(/^(?:cbhd|cán bộ hướng dẫn|pbđl|phản biện độc lập|phản biện)\s*[:.-]\s*/i, '')
    .trim();

  // Extract academic title prefix (also handles missing space after dot like "GS.Massimo Piccardi")
  let academicRank = '';
  let academicDegree = '';
  let rest = mainText;
  const titlePrefixMatch = rest.match(
    /^((?:PGS|GS|TSKH|TS|ThS|Prof|Assoc\.?\s*Prof|Dr)(?:\.(?:\s*(?:TSKH|TS|ThS|PGS|GS)\.?)*\s*|\s+(?:(?:TSKH|TS|ThS|PGS|GS)\.?\s+)*))/i
  );
  if (titlePrefixMatch && rest.slice(titlePrefixMatch[0].length).trim().length >= 2) {
    const parsedTitle = splitRankAndDegree(titlePrefixMatch[1]);
    academicRank = parsedTitle.rank;
    academicDegree = parsedTitle.degree;
    rest = rest.slice(titlePrefixMatch[0].length).trim();
  }

  let fullName = rest;
  let workUnit = '';

  const commaIdx = rest.indexOf(',');
  if (commaIdx > 0) {
    fullName = rest.slice(0, commaIdx).trim();
    workUnit = rest.slice(commaIdx + 1).trim();
  }
  // Even when a comma exists (e.g. "Nguyễn Đình Đức Trường ĐH Công nghệ, ĐHQGHN"),
  // split institutional keywords out of fullName and prepend them to workUnit!
  const instMatch = fullName.match(/\s+(Trường|Đại học|ĐH\b|Viện|Học viện|HV\b|Khoa\b|Trung tâm|Tập đoàn|Công ty|ĐHQG)/);
  if (instMatch && instMatch.index && instMatch.index > 3) {
    const instPrefix = fullName.slice(instMatch.index).trim();
    fullName = fullName.slice(0, instMatch.index).trim();
    workUnit = workUnit ? `${instPrefix}, ${workUnit}` : instPrefix;
  }

  // Clean stray trailing dashes/parentheses on name
  fullName = fullName.replace(/[-–,;]+$/, '').trim();
  if (!fullName || fullName.length < 2) return null;

  if (!academicDegree && (academicRank === 'GS' || academicRank === 'PGS')) {
    academicDegree = 'TS';
  }
  const titleDisplay = formatTitleDisplay(academicRank, academicDegree);
  const nameKey = normalizeNameKey(fullName);

  return {
    fullName,
    academicRank,
    academicDegree,
    titleDisplay,
    workUnit,
    email,
    phone,
    isInternal: detectIsInternalWorkUnit(workUnit, email),
    nameKey,
  };
}

export function parseTrainingChangesText(raw: unknown): TrainingChangeItem[] {
  const text = nfc(raw);
  if (!text) return [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const decMatch = line.match(/(?:QĐ\s*(?:số\s*)?)?([0-9]+[A-Za-z]?\/QĐ-[^\s,()]+)/i);
    const dateMatch = line.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
    const dateIso = dateMatch
      ? `${dateMatch[3]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}`
      : '';
    const low = line.toLowerCase();
    let changeType = 'khac';
    if (low.includes('gia hạn')) changeType = 'gia_han';
    else if (low.includes('bảo lưu') || low.includes('tạm dừng')) changeType = 'bao_luu';
    else if (low.includes('hướng dẫn') || low.includes('cbhd')) changeType = 'thay_doi_cbhd';
    else if (low.includes('đề tài')) changeType = 'doi_de_tai';
    else if (low.includes('thôi học') || low.includes('trả ncs')) changeType = 'thoi_hoc';
    return {
      date: dateIso,
      changeType,
      decisionNo: decMatch ? decMatch[1] : '',
      description: line,
    };
  });
}

function isExampleOrInstructionRow(rawRow: unknown[], phdCode: string, fullName: string): string | null {
  const joined = rawRow.map((c) => nfc(c)).join(' | ');
  if (!phdCode && !fullName) return 'Dòng trống hoặc chỉ chứa ký tự/công thức rác';
  if (/o nay tinh tu dong|chu y de dinh dang ngay|học từ cử nhân lên thì viết/i.test(joined)) {
    return 'Dòng hướng dẫn nhập liệu';
  }
  const vdMatches = (joined.match(/\bVD\s*:/g) || []).length;
  if (
    vdMatches >= 2 ||
    /pgs\.?\s*nguyễn thị x|gs\.?\s*nguyễn văn a|cái này anh thiệu đang làm|9h ngày 22\/x\/xxxx/i.test(joined)
  ) {
    return 'Dòng ví dụ mẫu minh họa (không phải NCS thật)';
  }
  return null;
}

function mapCommitteeRole(raw: unknown, reviewerSeqCounter: { count: number }): CommitteeMemberRole {
  const s = normHeader(raw);
  if (s.includes('chủ tịch') || s.includes('trưởng tiểu ban')) return 'chair';
  if (s.includes('thư ký')) return 'secretary';
  if (s.includes('phản biện')) {
    if (s.includes('1')) return 'reviewer_1';
    if (s.includes('2')) return 'reviewer_2';
    if (s.includes('3')) return 'reviewer_3';
    reviewerSeqCounter.count += 1;
    if (reviewerSeqCounter.count === 1) return 'reviewer_1';
    if (reviewerSeqCounter.count === 2) return 'reviewer_2';
    return 'reviewer_3';
  }
  return 'member';
}

// ==================== Header Aliases (Full 76-col DL gốc đang dùng + Templates) ====================

const PHD_HEADER_ALIASES: Record<string, string[]> = {
  cccd_passport: ['cccd/ hộ chiếu', 'cccd/hộ chiếu', 'số cccd', 'cccd', 'hộ chiếu', 'cccd_passport'],
  phd_code: ['mã ncs', 'ma ncs', 'phd_code', 'mã học viên', 'mã sv'],
  full_name: ['họ và tên', 'ho va ten', 'họ tên', 'full_name'],
  gender: ['giới tính', 'gioi tinh', 'gender'],
  dob: ['ngày sinh', 'ngay sinh', 'dob'],
  birth_place: ['nơi sinh', 'noi sinh', 'birth_place'],
  faculty_name: ['khoa/viện', 'khoa', 'đơn vị đào tạo'],
  major_name: ['ngành/chuyên ngành đào tạo', 'ngành đào tạo', 'ngành', 'chuyên ngành'],
  major_code: ['mã ngành đào tạo', 'mã ngành', 'major_code'],
  cohort: ['khóa/đợt', 'khóa', 'đợt tuyển sinh', 'cohort'],
  phone: ['sđt', 'điện thoại', 'số điện thoại', 'phone'],
  email: ['email', 'email liên hệ', 'email vnu'],
  work_unit: ['đơn vị công tác', 'cơ quan công tác', 'work_unit'],
  admission_category: ['đối tượng', 'doi tuong'],
  entrance_foreign_language: ['cđ vào ngoại ngữ', 'chuẩn đầu vào ngoại ngữ', 'cđv ngoại ngữ', 'ngoại ngữ đầu vào'],
  graduated_major_applied: ['ngành tốt nghiệp ths/đh (đăng ký dự thi)', 'ngành tốt nghiệp ths/đh', 'ngành tốt nghiệp'],
  supplementary_courses: ['học bổ sung'],
  degree_verification_status: ['xác minh văn bằng, cc', 'xác minh văn bằng'],
  enrollment_date: ['ngày nhập học'],
  admission_decision_no: ['qđ công nhận ncs', 'số qđ công nhận ncs'],
  training_start_date: ['thời điểm bắt đầu tính thời gian đào tạo', 'thời điểm bắt đầu tính tgđt', 'ngày bắt đầu đào tạo'],
  standard_deadline: ['ngày hết hạn đào tạo chuẩn', 'ngày hết hạn đt chuẩn', 'hạn đào tạo chuẩn'],
  max_deadline: ['ngày hết hạn đào tạo tối đa', 'ngày hết hạn đt tối đa', 'hạn đào tạo tối đa'],
  output_foreign_language: ['cđr ngoại ngữ', 'chuẩn đầu ra ngoại ngữ', 'chuẩn đầu ta ngoại ngữ'],
  output_fl_review_deadline: ['thời hạn phải xét lại cđr nn', 'thời hạn xét lại cđr nn', 'hạn xét lại cđr nn'],
  accumulated_credits: ['số tctl', 'số tín chỉ tích lũy', 'tín chỉ tích lũy'],
  accumulated_courses_summary: ['thông tin các hp đã tích lũy', 'các hp đã tích lũy', 'học phần đã tích lũy'],
  study_status: ['trình trạng học', 'tình trạng học', 'trạng thái'],
  dissertation_title: ['tên đề tài lats', 'tên đề tài', 'đề tài luận án'],
  supervisor_primary_raw: ['cbhd chính/đồng hd', 'cbhd chính', 'cb hướng dẫn chính', 'cbhd độc lập'],
  supervisor_secondary_raw: ['cbhd phụ/đồng hd', 'cbhd phụ', 'cb hướng dẫn phụ', 'cb đồng hướng dẫn'],
  topic_supervisor_decision_no: ['qđ giao đề tài và cbhd', 'số qđ giao đề tài'],
  training_changes_raw: ['những thay đổi trong quá trình đào tạo', 'thay đổi quá trình đào tạo'],
  doctoral_seminars_summary: ['các chuyên đề tiến sĩ, tltq', 'chuyên đề tiến sĩ'],
  teaching_and_academic_activities: ['công tác trợ giảng, sinh hoạt chuyên môn', 'công tác trợ giảng, shcm', 'công tác trợ giảng'],
  publications_raw_note: ['kết quả công bố'],
  publications_extra_raw: ['bài báo/ đề tài nckh', 'bài báo/đề tài nckh'],
  thesis_progress_by_term: ['tiến độ luận án update theo kỳ', 'tiến độ luận án theo kỳ', 'tiến độ luận án'],
  seminar_decision_no: ['số qđ hđ seminar tổng thể/cấp cơ sở', 'số qđ hđ seminar tổng thể', 'số qđ seminar'],
  seminar_date: ['ngày seminar tổng thể/bv cấp cơ sở', 'ngày seminar tổng thể', 'ngày seminar'],
  seminar_result: ['kết quả đánh giá tổng thể/cấp cơ sở', 'kết quả đánh giá tổng thể', 'kết quả seminar'],
  title_change_decision_no: ['số qđ điều chỉnh tên đề tài'],
  adjusted_dissertation_title: ['tên đề tài mới'],
  ir1_info: ['thông tin phản biện độc lập 1', 'pbđl 1'],
  ir1_sent_date: ['ngày gửi phản biện độc lập 1', 'ngày gửi pbđl 1'],
  ir2_info: ['thông tin phản biện độc lập 2', 'pbđl 2'],
  ir2_sent_date: ['ngày gửi phản biện độc lập 2', 'ngày gửi pbđl 2'],
  ir_due_date: ['hạn nộp nhận xét pbđl'],
  ir_declined_info: ['thông tin phản biện độc lập từ chối', 'pbđl từ chối'],
  ir3_info: ['thông tin phản biện độc lập 3', 'pbđl 3'],
  ir3_sent_date: ['ngày gửi phản biện độc lập 3', 'ngày gửi pbđl 3'],
  ir_result: ['kết quả phản biện đl', 'kết quả phản biện độc lập'],
  defense_council_decision_no: ['số qđ hội đồng đánh giá lats', 'số qđ hđ đánh giá lats', 'số qđ hội đồng'],
  defense_council_decision_date: ['ngày qđ thành lập hội đồng đánh giá lats', 'ngày qđ thành lập hđ', 'ngày qđ'],
  defense_date: ['ngày bảo vệ'],
  post_defense_resubmit_date: ['ngày nộp lại theo quyết nghị hội đồng', 'ngày nộp lại theo qn hđ'],
  dossier_completion_evidences: ['các minh chứng hoàn thiện hồ sơ', 'minh chứng hoàn thiện hồ sơ'],
  library_deposit_date: ['ngày nộp lưu chiểu'],
  final_dossier_submit_date: ['ngày nộp hồ sơ cuối cùng'],
  appraisal_combined: ['thẩm định, kết quả'],
  appraisal_status: ['thẩm định'],
  appraisal_result: ['kết quả thẩm định'],
  diploma_serial_no: ['số hiệu bằng'],
  diploma_registry_no: ['số vào sổ'],
  degree_award_decision_no: ['số qđ công nhận học vị và cấp bằng', 'số qđ công nhận học vị & cấp bằng'],
  diploma_signed_date: ['ngày ký cấp bằng'],
  graduation_year: ['năm tốt nghiệp'],
  diploma_received_date: ['ngày nhận bằng (ncs nhận bằng)', 'ngày nhận bằng'],
  other_notes: ['ghi chú khác', 'ghi chú'],
  progress_report_summary: ['báo cáo tiến độ'],
  diploma_appendix_status: ['q trình ký phụ lục văn bằng', 'quy trình ký phụ lục văn bằng', 'phụ lục văn bằng'],
};

const SCIENTIST_HEADER_ALIASES: Record<string, string[]> = {
  full_name: ['họ và tên', 'hh, hv, họ và tên', 'họ tên cbhd', 'họ tên', 'full_name'],
  academic_rank: ['học hàm', 'chức danh'],
  academic_degree: ['học vị', 'trình độ'],
  title_combined: ['học vị, học hàm', 'học hàm/học vị', 'học hàm / học vị'],
  recognition_year: ['năm công nhận học hàm/học vị', 'năm công nhận'],
  specialization: ['chuyên ngành-lĩnh vực chuyên môn', 'chuyên ngành/ lĩnh vực chuyên môn', 'chuyên ngành', 'lĩnh vực chuyên môn'],
  work_unit: ['đơn vị công tác hiện tại', 'đơn vị công tác', 'cơ quan công tác', 'nơi làm việc', 'cơ quan'],
  email: ['email'],
  phone: ['điện thoại', 'sđt', 'số điện thoại', 'đt', 'phone'],
  google_scholar_url: ['link google scholar', 'google scholar'],
  bank_account: ['số tài khoản', 'stk'],
  bank_name: ['tại ngân hàng', 'ngân hàng'],
  cccd: ['số cccd', 'căn cước công dân', 'cccd', 'cmnd/cccd'],
  cccd_issue_date: ['ngày cấp cccd', 'ngày cấp'],
  tax_code: ['mã số thuế tncn', 'mã số thuế', 'mst'],
  tax_code_issue_date: ['ngày cấp mst', 'cấp ngày'],
  roles_text: ['vai trò', 'nhóm danh sách', 'loại cán bộ'],
};

function mapHeaderColumns(headerRow: unknown[], aliasMap: Record<string, string[]>): Map<number, string> {
  const result = new Map<number, string>();
  const usedFields = new Set<string>();

  // Pass 1: exact matches first (prevents "ngày qđ" colliding with longer headers or "thẩm định" beating "thẩm định, kết quả")
  headerRow.forEach((cell, idx) => {
    const h = normHeader(cell);
    if (!h) return;
    for (const [field, aliases] of Object.entries(aliasMap)) {
      if (usedFields.has(field)) continue;
      if (aliases.some((a) => h === a)) {
        result.set(idx, field);
        usedFields.add(field);
        break;
      }
    }
  });

  // Pass 2: prefix / substring matches for remaining columns
  headerRow.forEach((cell, idx) => {
    if (result.has(idx)) return;
    const h = normHeader(cell);
    if (!h) return;
    for (const [field, aliases] of Object.entries(aliasMap)) {
      if (usedFields.has(field)) continue;
      if (aliases.some((a) => h.startsWith(a + ' (') || (a.length >= 6 && h.includes(a)))) {
        result.set(idx, field);
        usedFields.add(field);
        break;
      }
    }
  });

  return result;
}

function resolveMajorAndFaculty(
  majorCodeRaw: string,
  majorNameRaw: string,
  facultyNameRaw: string,
  faculties: any[],
  majors: any[]
): { faculty_id?: number; major_id?: number } {
  const res: { faculty_id?: number; major_id?: number } = {};
  const mCode = nfc(majorCodeRaw).toLowerCase();
  const mNameClean = normHeader(majorNameRaw)
    .replace(/\s*\(chuyên ngành\)\s*/g, '')
    .replace(/^mmt\s+và/, 'mạng máy tính và')
    .trim();

  let foundMaj = mCode ? majors.find((m) => normHeader(m.code) === mCode) : null;
  if (!foundMaj && mNameClean) {
    foundMaj =
      majors.find((m) => normHeader(m.name) === mNameClean) ||
      majors.find((m) => normHeader(m.name).includes(mNameClean) || mNameClean.includes(normHeader(m.name)));
  }
  if (foundMaj) {
    res.major_id = Number(foundMaj.id);
    res.faculty_id = Number(foundMaj.faculty_id);
  }

  if (!res.faculty_id && facultyNameRaw) {
    const fn = normHeader(facultyNameRaw);
    const foundFac = faculties.find(
      (f) =>
        normHeader(f.name) === fn ||
        normHeader(f.code) === fn ||
        normHeader(f.short_name) === fn ||
        normHeader(f.name).includes(fn)
    );
    if (foundFac) res.faculty_id = Number(foundFac.id);
  }
  return res;
}

// ==================== Templates ====================

export function buildPhdTemplateWorkbook(): Buffer {
  const headers = [
    'CCCD/Hộ chiếu', 'Mã NCS', 'Họ và tên', 'Giới tính', 'Ngày sinh', 'Nơi sinh',
    'Khóa', 'Ngành/chuyên ngành đào tạo', 'Mã ngành đào tạo', 'SĐT', 'Email',
    'Đơn vị công tác', 'Đối tượng', 'CĐ vào ngoại ngữ', 'Ngành tốt nghiệp ThS/ĐH (đăng ký dự thi)',
    'Học bổ sung', 'Xác minh văn bằng, CC', 'Ngày nhập học', 'QĐ Công nhận NCS',
    'Thời điểm bắt đầu tính thời gian đào tạo', 'Ngày hết hạn đào tạo chuẩn', 'Ngày hết hạn đào tạo tối đa',
    'CĐR ngoại ngữ', 'Thời hạn phải xét lại CĐR NN', 'Số TCTL', 'Thông tin các HP đã tích lũy',
    'Tình trạng học', 'Tên đề tài LATS', 'CBHD chính/đồng HD', 'CBHD phụ/đồng HD',
    'QĐ giao đề tài và CBHD', 'Những thay đổi trong quá trình đào tạo', 'Các chuyên đề tiến sĩ, TLTQ',
    'Công tác trợ giảng, sinh hoạt chuyên môn', 'Tiến độ luận án update theo kỳ', 'Ghi chú',
  ];
  const sample = [
    '001096012345', '25028099', 'Nguyễn Văn Mẫu', 'Nam', '12/05/1996', 'Hà Nội',
    'QH-2025 (K32)', 'Khoa học máy tính', '9480101', '0912345678', 'ncs25028099@vnu.edu.vn',
    'Trường ĐH Công nghệ, ĐHQGHN', 'Từ Thạc sĩ', 'IELTS 6.5', 'Khoa học máy tính (ThS)',
    'Không', 'Đã xác minh', '01/09/2025', '1234/QĐ-ĐHCN ngày 01/09/2025',
    '01/09/2025', '01/09/2028', '01/09/2031',
    'IELTS 6.5 (đạt)', '01/09/2027', 99, 'Đã hoàn thành 03/03 HP trong CTĐT',
    'Đang học', 'Nghiên cứu mô hình ngôn ngữ lớn tin cậy cho tiếng Việt',
    'PGS.TS. Nguyễn Văn A, Trường ĐH Công nghệ, ĐHQGHN', 'TS. Trần Thị B, Trường ĐH Công nghệ, ĐHQGHN',
    '1450/QĐ-ĐHCN ngày 15/11/2025', '', 'Đang thực hiện CĐ1',
    'Có tham gia', 'Hoàn thiện Tổng quan nghiên cứu', '',
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, sample]);
  XLSX.utils.book_append_sheet(wb, ws, 'DL gốc đang dùng');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildScientistTemplateWorkbook(): Buffer {
  const headers = [
    'Họ và Tên', 'Học hàm/Học vị', 'Năm công nhận học hàm/học vị', 'Chuyên ngành/ Lĩnh vực chuyên môn',
    'Đơn vị công tác hiện tại', 'Email', 'Điện thoại', 'Link Google Scholar',
    'Số tài khoản', 'Tại ngân hàng', 'Số CCCD', 'Ngày cấp CCCD', 'Mã số thuế TNCN', 'Ngày cấp MST', 'Vai trò',
  ];
  const sample = [
    'Nguyễn Minh Khoa', 'PGS.TS', '2021', 'Khoa học máy tính / Trí tuệ nhân tạo',
    'Khoa Công nghệ Thông tin, Trường ĐH Công nghệ - ĐHQGHN', 'khoanm@vnu.edu.vn', '0988112233',
    'https://scholar.google.com/citations?user=example',
    '19034567890011', 'Techcombank - CN Cầu Giấy', '001082012345', '15/08/2021', '8023456789', '01/03/2018',
    'CBHD, Seminar, PBĐL, Hội đồng',
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, sample]);
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSach_CanBo');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

// ==================== Core Single-Sheet DL gốc Parser (shared by Single & Master Importer) ====================

interface ParsedDlGocResult {
  sheetName: string;
  phdRows: any[];
  skippedRows: Array<{ rowNumber: number; reason: string }>;
  inferredSupervisions: Array<{
    phd_code: string;
    scientist: ParsedScientistInfo;
    role: SupervisionRole;
    source: 'dl_goc';
  }>;
  inferredIrScientists: Array<{
    phd_code: string;
    slot: 1 | 2 | 3;
    scientist: ParsedScientistInfo;
  }>;
  warningsCount: number;
}

async function parseDlGocWorksheet(ws: XLSX.WorkSheet, sheetName: string): Promise<ParsedDlGocResult> {
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true });
  if (rawRows.length < 2) throw new Error(`Sheet "${sheetName}" không có dòng dữ liệu nào.`);

  const colMap = mapHeaderColumns(rawRows[0], PHD_HEADER_ALIASES);
  if (!Array.from(colMap.values()).includes('phd_code') && !Array.from(colMap.values()).includes('full_name')) {
    throw new Error(`Sheet "${sheetName}" không tìm thấy cột "Mã NCS" hoặc "Họ và tên".`);
  }

  // Detect unlabelled trailing columns in real UET sheet:
  // BV (right after BU="Báo cáo tiến độ" and before BW="Q trình ký Phụ lục văn bằng") -> diploma_process_notes
  // BX (right after BW) -> status milestone note
  const colIdxByField = new Map<string, number>();
  colMap.forEach((f, idx) => colIdxByField.set(f, idx));
  const bwIdx = colIdxByField.get('diploma_appendix_status');
  const buIdx = colIdxByField.get('progress_report_summary');
  if (bwIdx !== undefined && bwIdx > 0 && !colMap.has(bwIdx - 1) && normHeader(rawRows[0][bwIdx - 1]) === '') {
    colMap.set(bwIdx - 1, 'diploma_process_notes');
    colIdxByField.set('diploma_process_notes', bwIdx - 1);
  } else if (buIdx !== undefined && !colMap.has(buIdx + 1) && normHeader(rawRows[0][buIdx + 1]) === '') {
    colMap.set(buIdx + 1, 'diploma_process_notes');
    colIdxByField.set('diploma_process_notes', buIdx + 1);
  }
  if (bwIdx !== undefined && !colMap.has(bwIdx + 1) && normHeader(rawRows[0][bwIdx + 1]) === '') {
    colMap.set(bwIdx + 1, 'trailing_stage_note');
    colIdxByField.set('trailing_stage_note', bwIdx + 1);
  }

  // Index horizontal merges spanning IR columns (AV..BC) so merged "Đặc cách PBĐL" rows are detected cleanly!
  const ir1Idx = colIdxByField.get('ir1_info');
  const irEndIdx = Math.max(
    colIdxByField.get('ir3_sent_date') ?? -1,
    colIdxByField.get('ir2_sent_date') ?? -1,
    colIdxByField.get('ir_due_date') ?? -1
  );
  const mergedIrExemptByRow = new Map<number, string>();
  for (const m of ws['!merges'] || []) {
    if (ir1Idx !== undefined && m.s.r === m.e.r && m.s.c >= ir1Idx && m.s.c <= Math.max(ir1Idx + 2, irEndIdx) && m.e.c > m.s.c) {
      const topLeft = ws[XLSX.utils.encode_cell(m.s)];
      const txt = nfc(topLeft?.v);
      if (txt) mergedIrExemptByRow.set(m.s.r, txt);
    }
  }

  const [facultiesRes, majorsRes, existingPhdsRes] = await Promise.all([
    db.execute('SELECT id, code, name, short_name FROM faculties'),
    db.execute('SELECT id, code, name, faculty_id FROM majors'),
    db.execute('SELECT id, phd_code, email, full_name FROM phd_students'),
  ]);
  const faculties = facultiesRes.rows as any[];
  const majors = majorsRes.rows as any[];
  const existingPhds = existingPhdsRes.rows as any[];
  const byCode = new Map(existingPhds.map((p) => [nfc(p.phd_code).toLowerCase(), p]));
  const byEmail = new Map(existingPhds.filter((p) => p.email).map((p) => [nfc(p.email).toLowerCase(), p]));

  const dateFields = new Set([
    'dob', 'enrollment_date', 'training_start_date', 'standard_deadline', 'max_deadline',
    'output_fl_review_deadline', 'seminar_date', 'ir1_sent_date', 'ir2_sent_date',
    'ir_due_date', 'ir3_sent_date', 'defense_council_decision_date', 'defense_date',
    'post_defense_resubmit_date', 'library_deposit_date', 'final_dossier_submit_date',
    'diploma_signed_date', 'diploma_received_date',
  ]);

  const phdRows: any[] = [];
  const skippedRows: Array<{ rowNumber: number; reason: string }> = [];
  const inferredSupervisions: ParsedDlGocResult['inferredSupervisions'] = [];
  const inferredIrScientists: ParsedDlGocResult['inferredIrScientists'] = [];
  let warningsCount = 0;
  const seenCodesInFile = new Set<string>();

  for (let i = 1; i < rawRows.length; i++) {
    const raw = rawRows[i];
    if (!raw || raw.every((c) => nfc(c) === '')) continue;

    const codeIdx = colIdxByField.get('phd_code');
    const nameIdx = colIdxByField.get('full_name');
    const rawCode = codeIdx !== undefined ? nfc(raw[codeIdx]) : '';
    const rawName = nameIdx !== undefined ? nfc(raw[nameIdx]) : '';

    const skipReason = isExampleOrInstructionRow(raw, rawCode, rawName);
    if (skipReason) {
      skippedRows.push({ rowNumber: i + 1, reason: skipReason });
      continue;
    }

    const record: Record<string, any> = {};
    const warnings: string[] = [];
    const extraNotes: string[] = [];

    // Check Unicode NFD normalization on name
    if (nameIdx !== undefined && typeof raw[nameIdx] === 'string' && raw[nameIdx] !== raw[nameIdx].normalize('NFC')) {
      warnings.push('Chuẩn hóa tiếng Việt Unicode NFC');
    }

    colMap.forEach((field, idx) => {
      const val = raw[idx];
      if (field === 'phone') {
        record.phone = cleanVietnamesePhone(val, warnings);
      } else if (field === 'cccd_passport') {
        record.cccd_passport = cleanCccd(val, warnings);
      } else if (dateFields.has(field)) {
        const parsed = parseFlexibleExcelDate(val, warnings, field);
        record[field] = parsed.iso;
        if (parsed.extraNote) extraNotes.push(parsed.extraNote);
      } else {
        record[field] = nfc(val);
      }
    });

    const errors: string[] = [];
    if (!record.phd_code) errors.push('Thiếu Mã NCS');
    if (!record.full_name) errors.push('Thiếu Họ và tên');
    if (record.phd_code) {
      const lc = record.phd_code.toLowerCase();
      if (seenCodesInFile.has(lc)) {
        warnings.push(`Trùng Mã NCS "${record.phd_code}" trong cùng tệp Excel`);
      }
      seenCodesInFile.add(lc);
    }

    // Cohort & Admission category normalization
    if (record.cohort) record.cohort = normalizeCohortLabel(record.cohort, warnings);
    if (record.admission_category) record.admission_category = normalizeAdmissionCategory(record.admission_category, warnings);

    // Faculty & Major matching (Major code first, then Major name, then Faculty)
    const resolvedOrg = resolveMajorAndFaculty(
      record.major_code || '',
      record.major_name || '',
      record.faculty_name || '',
      faculties,
      majors
    );
    if (resolvedOrg.faculty_id) record.faculty_id = resolvedOrg.faculty_id;
    if (resolvedOrg.major_id) record.major_id = resolvedOrg.major_id;
    else if (record.major_name || record.major_code) {
      warnings.push(`Chưa khớp danh mục ngành: "${record.major_name || record.major_code}"`);
    }

    // Credits & graduation year
    if (record.accumulated_credits) {
      const cr = Number(String(record.accumulated_credits).replace(',', '.'));
      record.accumulated_credits = Number.isFinite(cr) ? cr : 0;
    } else {
      delete record.accumulated_credits;
    }
    if (record.graduation_year) {
      const gy = Number(record.graduation_year);
      record.graduation_year = Number.isFinite(gy) && gy >= 1990 && gy <= 2100 ? gy : null;
    } else {
      delete record.graduation_year;
    }

    // Email (keep empty as undefined so DB stores NULL instead of violating UNIQUE on "")
    if (record.email) {
      const em = record.email.toLowerCase().split(/[;,\s]+/)[0];
      record.email = em || '';
    }

    // Combined appraisal column (BL: "Thẩm định, kết quả")
    if (record.appraisal_combined) {
      record.appraisal_status = /đạt/i.test(record.appraisal_combined) ? 'Đã thẩm định (Đạt)' : 'Đã có công văn thẩm định';
      record.appraisal_result = record.appraisal_combined;
      delete record.appraisal_combined;
    }

    // Merge publications columns AM + BS
    if (record.publications_extra_raw) {
      record.publications_raw_note = [record.publications_raw_note, record.publications_extra_raw].filter(Boolean).join('\n\n');
      delete record.publications_extra_raw;
    }

    // Training changes structured JSON from Col AI
    if (record.training_changes_raw) {
      const parsedChanges = parseTrainingChangesText(record.training_changes_raw);
      if (parsedChanges.length > 0) {
        record.training_changes_json = JSON.stringify(parsedChanges);
      }
      delete record.training_changes_raw;
    }

    // Trailing unlabelled milestone col BX (e.g. "đã bảo vệ", "đã seminar")
    if (record.trailing_stage_note) {
      extraNotes.push(`Ghi chú tiến trình: ${record.trailing_stage_note}`);
      delete record.trailing_stage_note;
    }

    // Detect IR Exemption ("Đặc cách PBĐL" from horizontal merges AV:AY/AV:BC or text in AV / BD)
    const mergedIrText = mergedIrExemptByRow.get(i) || '';
    const ir1Text = record.ir1_info || '';
    const irResText = record.ir_result || '';
    const exemptSource = [mergedIrText, ir1Text, irResText].find((t) =>
      /đặc cách|bỏ qua quy trình phản biện độc lập/i.test(t)
    );
    if (exemptSource) {
      record.ir_exempt = 1;
      record.ir_exempt_decision_no = exemptSource;
      if (/đặc cách|bỏ qua quy trình/i.test(record.ir1_info || '')) {
        record.ir1_info = '';
      }
      warnings.push('Phát hiện hồ sơ Đặc cách bỏ qua quy trình PBĐL');
    } else {
      record.ir_exempt = 0;
    }

    // Study status 2-tier classification (enum + full verbatim detail)
    const hasDiplomaEvidence = Boolean(record.diploma_serial_no || record.degree_award_decision_no);
    const statusParsed = classifyStudyStatus(record.study_status, hasDiplomaEvidence);
    record.study_status = statusParsed.status;
    record.study_status_detail = statusParsed.detail;
    record.is_completed = statusParsed.isCompleted;

    // Append any extra preserved notes to other_notes
    if (extraNotes.length > 0) {
      record.other_notes = [record.other_notes, ...extraNotes].filter(Boolean).join('\n');
    }

    // Extract supervisors from AF (supervisor_primary_raw) and AG (supervisor_secondary_raw)
    const supPrimaryRaw = record.supervisor_primary_raw || '';
    const supSecondaryRaw = record.supervisor_secondary_raw || '';
    delete record.supervisor_primary_raw;
    delete record.supervisor_secondary_raw;

    const parsedPrimary = parseScientistCell(supPrimaryRaw);
    const parsedSecondary = parseScientistCell(supSecondaryRaw);
    if (record.phd_code) {
      if (parsedPrimary && parsedSecondary) {
        inferredSupervisions.push({ phd_code: record.phd_code, scientist: parsedPrimary, role: 'primary', source: 'dl_goc' });
        inferredSupervisions.push({ phd_code: record.phd_code, scientist: parsedSecondary, role: 'secondary', source: 'dl_goc' });
      } else if (parsedPrimary) {
        inferredSupervisions.push({ phd_code: record.phd_code, scientist: parsedPrimary, role: 'independent', source: 'dl_goc' });
      } else if (parsedSecondary) {
        // Edge case like R17 where only AG is populated
        inferredSupervisions.push({ phd_code: record.phd_code, scientist: parsedSecondary, role: 'secondary', source: 'dl_goc' });
        warnings.push('Chỉ có CBHD ở cột phụ (AG), trống cột chính (AF)');
      }

      // Extract PBĐL scientists from AV / AX / BB (when not exempt)
      if (!record.ir_exempt) {
        const irSlots: Array<[1 | 2 | 3, string]> = [
          [1, record.ir1_info || ''],
          [2, record.ir2_info || ''],
          [3, record.ir3_info || ''],
        ];
        for (const [slot, text] of irSlots) {
          const parsedIr = parseScientistCell(text);
          if (parsedIr) {
            inferredIrScientists.push({ phd_code: record.phd_code, slot, scientist: parsedIr });
          }
        }
      }
    }

    const matched =
      (record.phd_code && byCode.get(record.phd_code.toLowerCase())) ||
      (record.email && byEmail.get(record.email.toLowerCase())) ||
      null;

    const action = errors.length > 0 ? 'error' : matched ? 'update' : 'create';
    warningsCount += warnings.length;

    phdRows.push({
      rowNumber: i + 1,
      action,
      existingId: matched ? Number(matched.id) : null,
      errors,
      warnings,
      data: record,
      supervisorsPreview: [
        parsedPrimary ? `${parsedPrimary.titleDisplay} ${parsedPrimary.fullName} (${parsedSecondary ? 'Chính' : 'Độc lập'})` : '',
        parsedSecondary ? `${parsedSecondary.titleDisplay} ${parsedSecondary.fullName} (Phụ)` : '',
      ].filter(Boolean),
    });
  }

  return {
    sheetName,
    phdRows,
    skippedRows,
    inferredSupervisions,
    inferredIrScientists,
    warningsCount,
  };
}

// ==================== Multi-Sheet Master Workbook Import (5 UET Sheets) ====================

interface UnifiedScientistDraft {
  nameKey: string;
  full_name: string;
  academic_rank: string;
  academic_degree: string;
  title_display: string;
  specialization: string;
  work_unit: string;
  is_internal: number;
  email: string;
  phone: string;
  google_scholar_url: string;
  bank_account: string;
  bank_name: string;
  cccd: string;
  cccd_issue_date: string;
  tax_code: string;
  tax_code_issue_date: string;
  is_supervisor: number;
  is_seminar_member: number;
  is_independent_reviewer: number;
  is_defense_council_member: number;
}

function mergeScientistDraft(
  map: Map<string, UnifiedScientistDraft>,
  patch: Partial<UnifiedScientistDraft> & { full_name: string }
): UnifiedScientistDraft | null {
  const fullName = nfc(patch.full_name);
  const nameKey = normalizeNameKey(fullName);
  if (!nameKey || nameKey.length < 2) return null;

  const existing = map.get(nameKey);
  if (!existing) {
    const rank = nfc(patch.academic_rank);
    const degree = nfc(patch.academic_degree) || (rank ? 'TS' : '');
    const created: UnifiedScientistDraft = {
      nameKey,
      full_name: fullName,
      academic_rank: rank,
      academic_degree: degree,
      title_display: nfc(patch.title_display) || formatTitleDisplay(rank, degree),
      specialization: nfc(patch.specialization),
      work_unit: nfc(patch.work_unit),
      is_internal: patch.is_internal ?? detectIsInternalWorkUnit(patch.work_unit || '', patch.email || ''),
      email: nfc(patch.email).toLowerCase(),
      phone: nfc(patch.phone),
      google_scholar_url: nfc(patch.google_scholar_url),
      bank_account: nfc(patch.bank_account),
      bank_name: nfc(patch.bank_name),
      cccd: nfc(patch.cccd),
      cccd_issue_date: nfc(patch.cccd_issue_date),
      tax_code: nfc(patch.tax_code),
      tax_code_issue_date: nfc(patch.tax_code_issue_date),
      is_supervisor: patch.is_supervisor ? 1 : 0,
      is_seminar_member: patch.is_seminar_member ? 1 : 0,
      is_independent_reviewer: patch.is_independent_reviewer ? 1 : 0,
      is_defense_council_member: patch.is_defense_council_member ? 1 : 0,
    };
    map.set(nameKey, created);
    return created;
  }

  // Upgrade title/rank/degree if richer
  const rankOrder: Record<string, number> = { '': 0, PGS: 1, GS: 2 };
  const degOrder: Record<string, number> = { '': 0, ThS: 1, TS: 2, TSKH: 3 };
  if (patch.academic_rank && (rankOrder[patch.academic_rank] || 0) > (rankOrder[existing.academic_rank] || 0)) {
    existing.academic_rank = patch.academic_rank;
  }
  if (patch.academic_degree && (degOrder[patch.academic_degree] || 0) > (degOrder[existing.academic_degree] || 0)) {
    existing.academic_degree = patch.academic_degree;
  }
  existing.title_display = formatTitleDisplay(existing.academic_rank, existing.academic_degree);

  // Prefer fuller work_unit / contact / financial fields
  if (patch.work_unit && patch.work_unit.length > existing.work_unit.length) existing.work_unit = nfc(patch.work_unit);
  if (patch.specialization && !existing.specialization) existing.specialization = nfc(patch.specialization);
  if (patch.email && !existing.email) existing.email = nfc(patch.email).toLowerCase();
  if (patch.phone && !existing.phone) existing.phone = nfc(patch.phone);
  if (patch.google_scholar_url && !existing.google_scholar_url) existing.google_scholar_url = nfc(patch.google_scholar_url);
  if (patch.bank_account && !existing.bank_account) existing.bank_account = nfc(patch.bank_account);
  if (patch.bank_name && !existing.bank_name) existing.bank_name = nfc(patch.bank_name);
  if (patch.cccd && !existing.cccd) existing.cccd = nfc(patch.cccd);
  if (patch.cccd_issue_date && !existing.cccd_issue_date) existing.cccd_issue_date = nfc(patch.cccd_issue_date);
  if (patch.tax_code && !existing.tax_code) existing.tax_code = nfc(patch.tax_code);
  if (patch.tax_code_issue_date && !existing.tax_code_issue_date) existing.tax_code_issue_date = nfc(patch.tax_code_issue_date);

  existing.is_supervisor = existing.is_supervisor || (patch.is_supervisor ? 1 : 0);
  existing.is_seminar_member = existing.is_seminar_member || (patch.is_seminar_member ? 1 : 0);
  existing.is_independent_reviewer = existing.is_independent_reviewer || (patch.is_independent_reviewer ? 1 : 0);
  existing.is_defense_council_member = existing.is_defense_council_member || (patch.is_defense_council_member ? 1 : 0);
  if (!existing.is_internal) {
    existing.is_internal = detectIsInternalWorkUnit(existing.work_unit, existing.email);
  }
  return existing;
}

export async function previewWorkbookImport(buffer: Buffer, filename: string, userId: number) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellFormula: true });
  if (!wb.SheetNames.length) throw new Error('File Excel không có sheet dữ liệu nào.');

  const findSheet = (matcher: (norm: string) => boolean) =>
    wb.SheetNames.find((n) => matcher(normHeader(n))) || null;

  const dlGocName =
    findSheet((n) => n.includes('dl gốc') || n.includes('dl goc') || n === 'danhsach_ncs') || wb.SheetNames[0];
  const cbhdName = findSheet((n) => n === 'cbhd');
  const pbdlName = findSheet((n) => n === 'ds pbdl' || n.includes('pbdl'));
  const hoiDongName = findSheet((n) => n.includes('danh sách hội đồng') || n.includes('danh sach hoi dong'));
  const seminarName = findSheet((n) => n.includes('tiểu ban seminar') || n.includes('tieu ban seminar'));

  const dlParsed = await parseDlGocWorksheet(wb.Sheets[dlGocName], dlGocName);

  const scientistMap = new Map<string, UnifiedScientistDraft>();
  const supervisionMap = new Map<string, { phd_code: string; scientistNameKey: string; role: SupervisionRole; source: string }>();
  const committeeLinks: Array<{
    phd_code: string;
    phd_name_key: string;
    scientistNameKey: string;
    committee_type: CommitteeType;
    member_role: CommitteeMemberRole;
    event_date: string;
    decision_no: string;
  }> = [];
  const irLinks: Array<{ phd_code: string; slot: 1 | 2 | 3; scientistNameKey: string }> = [];
  const libraryDepositByPhdCode = new Map<string, string>();
  const globalWarnings: string[] = [];

  // Map phd_name -> phd_code from DL gốc for sheets that only list NCS name (like DS tiểu ban seminar)
  const phdCodeByNameKey = new Map<string, string>();
  for (const row of dlParsed.phdRows) {
    if (row.data.phd_code && row.data.full_name) {
      phdCodeByNameKey.set(normalizeNameKey(row.data.full_name), row.data.phd_code);
    }
  }

  // 1. Seed scientists & inferred supervisions from DL gốc
  for (const sup of dlParsed.inferredSupervisions) {
    mergeScientistDraft(scientistMap, {
      full_name: sup.scientist.fullName,
      academic_rank: sup.scientist.academicRank,
      academic_degree: sup.scientist.academicDegree,
      title_display: sup.scientist.titleDisplay,
      work_unit: sup.scientist.workUnit,
      email: sup.scientist.email,
      phone: sup.scientist.phone,
      is_internal: sup.scientist.isInternal,
      is_supervisor: 1,
    });
    const key = `${sup.phd_code}::${sup.scientist.nameKey}`;
    supervisionMap.set(key, {
      phd_code: sup.phd_code,
      scientistNameKey: sup.scientist.nameKey,
      role: sup.role,
      source: 'dl_goc',
    });
  }

  for (const ir of dlParsed.inferredIrScientists) {
    mergeScientistDraft(scientistMap, {
      full_name: ir.scientist.fullName,
      academic_rank: ir.scientist.academicRank,
      academic_degree: ir.scientist.academicDegree,
      title_display: ir.scientist.titleDisplay,
      work_unit: ir.scientist.workUnit,
      email: ir.scientist.email,
      phone: ir.scientist.phone,
      is_internal: ir.scientist.isInternal,
      is_independent_reviewer: 1,
    });
    irLinks.push({ phd_code: ir.phd_code, slot: ir.slot, scientistNameKey: ir.scientist.nameKey });
  }

  // 2. Sheet "CBHD" — authoritative explicit role codes (1-chính, 2-phụ, 3-đồng, 4-độc lập)!
  let cbhdParsedCount = 0;
  if (cbhdName && wb.Sheets[cbhdName]) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[cbhdName], { header: 1, defval: '', raw: true });
    // Find header row containing "Họ tên CBHD" or "MÃ NCS"
    const headerIdx = rows.findIndex((r) => r.some((c) => /họ tên cbhd|mã ncs/i.test(normHeader(c))));
    if (headerIdx >= 0) {
      const hdr = rows[headerIdx].map(normHeader);
      const iName = hdr.findIndex((h) => h.includes('họ tên cbhd'));
      const iTitle = hdr.findIndex((h) => h.includes('học vị') || h.includes('học hàm'));
      const iUnit = hdr.findIndex((h) => h.includes('nơi làm việc') || h.includes('đơn vị'));
      const iCode = hdr.findIndex((h) => h === 'mã ncs');
      const iRole = hdr.findIndex((h) => h.includes('hướng dẫn'));

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        const sName = iName >= 0 ? nfc(row[iName]) : '';
        const phdCode = iCode >= 0 ? nfc(row[iCode]) : '';
        if (!sName || !phdCode) continue;
        const { rank, degree, titleDisplay } = splitRankAndDegree(iTitle >= 0 ? nfc(row[iTitle]) : '');
        const unit = iUnit >= 0 ? nfc(row[iUnit]) : '';
        const draft = mergeScientistDraft(scientistMap, {
          full_name: sName,
          academic_rank: rank,
          academic_degree: degree,
          title_display: titleDisplay,
          work_unit: unit,
          is_supervisor: 1,
        });
        if (!draft) continue;
        const roleRaw = iRole >= 0 ? nfc(row[iRole]) : '';
        let role: SupervisionRole = 'primary';
        if (roleRaw === '4' || /độc lập/i.test(roleRaw)) role = 'independent';
        else if (roleRaw === '1' || /chính/i.test(roleRaw)) role = 'primary';
        else if (roleRaw === '2' || /phụ/i.test(roleRaw)) role = 'secondary';
        else if (roleRaw === '3' || /đồng/i.test(roleRaw)) role = 'co';

        // Override inferred DL gốc role with authoritative CBHD sheet role!
        const key = `${phdCode}::${draft.nameKey}`;
        supervisionMap.set(key, { phd_code: phdCode, scientistNameKey: draft.nameKey, role, source: 'cbhd_sheet' });
        cbhdParsedCount++;
      }
    }
  }

  // 3. Sheet "DS PBDL" — Independent Reviewers directory + Google Scholar URL!
  let pbdlParsedCount = 0;
  if (pbdlName && wb.Sheets[pbdlName]) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[pbdlName], { header: 1, defval: '', raw: true });
    if (rows.length >= 2) {
      const hdr = rows[0].map(normHeader);
      const iName = hdr.findIndex((h) => h.includes('họ và tên') || h.includes('hh, hv'));
      const iUnit = hdr.findIndex((h) => h.includes('cơ quan') || h.includes('đơn vị'));
      const iPhone = hdr.findIndex((h) => h === 'đt' || h.includes('điện thoại') || h === 'sđt');
      const iEmail = hdr.findIndex((h) => h.includes('email'));
      const iScholar = hdr.findIndex((h) => h.includes('scholar'));
      const iSpec = hdr.findIndex((h) => h.includes('ngành'));

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const rawPerson = iName >= 0 ? nfc(row[iName]) : '';
        if (!rawPerson) continue;
        const parsed = parseScientistCell(rawPerson);
        if (!parsed) continue;
        mergeScientistDraft(scientistMap, {
          full_name: parsed.fullName,
          academic_rank: parsed.academicRank,
          academic_degree: parsed.academicDegree,
          title_display: parsed.titleDisplay,
          work_unit: iUnit >= 0 ? nfc(row[iUnit]) : parsed.workUnit,
          phone: iPhone >= 0 ? cleanVietnamesePhone(row[iPhone]) : parsed.phone,
          email: iEmail >= 0 ? nfc(row[iEmail]).toLowerCase() : parsed.email,
          google_scholar_url: iScholar >= 0 ? nfc(row[iScholar]) : '',
          specialization: iSpec >= 0 ? nfc(row[iSpec]) : '',
          is_independent_reviewer: 1,
        });
        pbdlParsedCount++;
      }
    }
  }

  // 4. Sheet "danh sách hội đồng" — Defense Council members + CCCD/MST/STK + Library Deposit Date!
  let defenseRowsCount = 0;
  if (hoiDongName && wb.Sheets[hoiDongName]) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[hoiDongName], { header: 1, defval: '', raw: true });
    if (rows.length >= 2) {
      const hdr = rows[0].map(normHeader);
      const iName = hdr.findIndex((h) => h.includes('họ và tên'));
      const iUnit = hdr.findIndex((h) => h.includes('đơn vị'));
      const iRole = hdr.findIndex((h) => h.includes('vai trò'));
      const iSpec = hdr.findIndex((h) => h.includes('chuyên ngành'));
      const iCccd = hdr.findIndex((h) => h.includes('căn cước') || h.includes('cccd'));
      const iCccdDate = hdr.findIndex((h) => h === 'ngày cấp' || h.includes('ngày cấp cccd'));
      const iMst = hdr.findIndex((h) => h.includes('mã số thuế') || h === 'mst');
      const iMstDate = hdr.findIndex((h) => h === 'cấp ngày' || h.includes('ngày cấp mst'));
      const iStk = hdr.findIndex((h) => h.includes('số tài khoản') || h === 'stk');
      const iBank = hdr.findIndex((h) => h.includes('ngân hàng'));
      const iEmail = hdr.findIndex((h) => h.includes('email'));
      const iPhone = hdr.findIndex((h) => h === 'sđt' || h.includes('điện thoại'));
      const iPhdCode = hdr.findIndex((h) => h === 'mã ncs');
      const iPhdName = hdr.findIndex((h) => h.includes('hội đồng ncs'));
      const iDate = hdr.findIndex((h) => h.includes('thời gian họp'));
      const iDeposit = hdr.findIndex((h) => h.includes('lưu chiểu'));
      const iDec = hdr.findIndex((h) => h.includes('qđ cấp bằng'));

      const reviewerCounterByPhd = new Map<string, { count: number }>();

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const rawPerson = iName >= 0 ? nfc(row[iName]) : '';
        if (!rawPerson) continue;
        const parsed = parseScientistCell(rawPerson);
        if (!parsed) continue;
        const cccd = iCccd >= 0 ? cleanCccd(row[iCccd]) : '';
        const cccdDate = iCccdDate >= 0 ? parseFlexibleExcelDate(row[iCccdDate]).iso : '';
        const mst = iMst >= 0 ? nfc(row[iMst]) : '';
        const mstDate = iMstDate >= 0 ? parseFlexibleExcelDate(row[iMstDate]).iso : '';
        const stk = iStk >= 0 ? nfc(row[iStk]) : '';
        const bank = iBank >= 0 ? nfc(row[iBank]) : '';

        const draft = mergeScientistDraft(scientistMap, {
          full_name: parsed.fullName,
          academic_rank: parsed.academicRank,
          academic_degree: parsed.academicDegree,
          title_display: parsed.titleDisplay,
          work_unit: iUnit >= 0 ? nfc(row[iUnit]) : parsed.workUnit,
          specialization: iSpec >= 0 ? nfc(row[iSpec]) : '',
          cccd,
          cccd_issue_date: cccdDate,
          tax_code: mst,
          tax_code_issue_date: mstDate,
          bank_account: stk,
          bank_name: bank,
          email: iEmail >= 0 ? nfc(row[iEmail]).toLowerCase() : parsed.email,
          phone: iPhone >= 0 ? cleanVietnamesePhone(row[iPhone]) : parsed.phone,
          is_defense_council_member: 1,
        });
        if (!draft) continue;

        let phdCode = iPhdCode >= 0 ? nfc(row[iPhdCode]) : '';
        const phdNameRaw = iPhdName >= 0 ? nfc(row[iPhdName]) : '';
        const phdNameKey = normalizeNameKey(phdNameRaw);
        if (!phdCode && phdNameKey && phdCodeByNameKey.has(phdNameKey)) {
          phdCode = phdCodeByNameKey.get(phdNameKey)!;
        }
        const eventDate = iDate >= 0 ? parseFlexibleExcelDate(row[iDate]).iso : '';
        const depositDate = iDeposit >= 0 ? parseFlexibleExcelDate(row[iDeposit]).iso : '';
        if (phdCode && depositDate && !libraryDepositByPhdCode.has(phdCode)) {
          libraryDepositByPhdCode.set(phdCode, depositDate);
        }

        if (phdCode || phdNameKey) {
          const phdKey = phdCode || phdNameKey;
          if (!reviewerCounterByPhd.has(phdKey)) reviewerCounterByPhd.set(phdKey, { count: 0 });
          const role = mapCommitteeRole(iRole >= 0 ? row[iRole] : '', reviewerCounterByPhd.get(phdKey)!);
          committeeLinks.push({
            phd_code: phdCode,
            phd_name_key: phdNameKey,
            scientistNameKey: draft.nameKey,
            committee_type: 'defense',
            member_role: role,
            event_date: eventDate,
            decision_no: iDec >= 0 ? nfc(row[iDec]) : '',
          });
        }
        defenseRowsCount++;
      }
    }
  }

  // 5. Sheet "DS tiểu ban seminar" — Seminar Subcommittee members!
  let seminarRowsCount = 0;
  if (seminarName && wb.Sheets[seminarName]) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[seminarName], { header: 1, defval: '', raw: true });
    if (rows.length >= 2) {
      const hdr = rows[0].map(normHeader);
      const iName = hdr.findIndex((h) => h.includes('họ và tên'));
      const iSpec = hdr.findIndex((h) => h.includes('chuyên ngành'));
      const iUnit = hdr.findIndex((h) => h.includes('đơn vị'));
      const iRole = hdr.findIndex((h) => h.includes('vai trò'));
      const iPhdName = hdr.findIndex((h) => h.includes('hội đồng ncs') || h.includes('ncs'));
      const iDate = hdr.findIndex((h) => h.includes('thời gian họp'));

      const reviewerCounterByPhd = new Map<string, { count: number }>();

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const rawPerson = iName >= 0 ? nfc(row[iName]) : '';
        if (!rawPerson) continue;
        const parsed = parseScientistCell(rawPerson);
        if (!parsed) continue;
        const draft = mergeScientistDraft(scientistMap, {
          full_name: parsed.fullName,
          academic_rank: parsed.academicRank,
          academic_degree: parsed.academicDegree,
          title_display: parsed.titleDisplay,
          specialization: iSpec >= 0 ? nfc(row[iSpec]) : '',
          work_unit: iUnit >= 0 ? nfc(row[iUnit]) : parsed.workUnit,
          is_seminar_member: 1,
        });
        if (!draft) continue;

        const phdNameRaw = iPhdName >= 0 ? nfc(row[iPhdName]) : '';
        const phdNameKey = normalizeNameKey(phdNameRaw);
        const phdCode = phdNameKey ? phdCodeByNameKey.get(phdNameKey) || '' : '';
        const eventDate = iDate >= 0 ? parseFlexibleExcelDate(row[iDate]).iso : '';
        if (phdCode || phdNameKey) {
          const phdKey = phdCode || phdNameKey;
          if (!reviewerCounterByPhd.has(phdKey)) reviewerCounterByPhd.set(phdKey, { count: 0 });
          const role = mapCommitteeRole(iRole >= 0 ? row[iRole] : '', reviewerCounterByPhd.get(phdKey)!);
          committeeLinks.push({
            phd_code: phdCode,
            phd_name_key: phdNameKey,
            scientistNameKey: draft.nameKey,
            committee_type: 'seminar',
            member_role: role,
            event_date: eventDate,
            decision_no: '',
          });
        }
        seminarRowsCount++;
      }
    }
  }

  // Enrich phdRows with library_deposit_date from "danh sách hội đồng"
  for (const row of dlParsed.phdRows) {
    const dep = libraryDepositByPhdCode.get(row.data.phd_code);
    if (dep && !row.data.library_deposit_date) {
      row.data.library_deposit_date = dep;
    }
  }

  const createCount = dlParsed.phdRows.filter((r) => r.action === 'create').length;
  const updateCount = dlParsed.phdRows.filter((r) => r.action === 'update').length;
  const errorCount = dlParsed.phdRows.filter((r) => r.action === 'error').length;

  const scientistsList = Array.from(scientistMap.values());
  const supervisionsList = Array.from(supervisionMap.values());

  if (dlParsed.skippedRows.length > 0) {
    globalWarnings.push(`Đã tự động bỏ qua ${dlParsed.skippedRows.length} dòng ví dụ/hướng dẫn/rác (VD: Row ${dlParsed.skippedRows.slice(0, 4).map((s) => s.rowNumber).join(', ')})`);
  }
  if (dlParsed.warningsCount > 0) {
    globalWarnings.push(`Đã tự động chuẩn hóa ${dlParsed.warningsCount} cảnh báo dữ liệu (SĐT/CCCD số 0 đầu, lỗi năm 25/07/224, Đặc cách PBĐL, Unicode NFC, Đối tượng QH-2026)`);
  }

  const detectedSheets = [
    { key: 'dl_goc', name: dlGocName, count: dlParsed.phdRows.length },
    ...(cbhdName ? [{ key: 'cbhd', name: cbhdName, count: cbhdParsedCount }] : []),
    ...(pbdlName ? [{ key: 'ds_pbdl', name: pbdlName, count: pbdlParsedCount }] : []),
    ...(hoiDongName ? [{ key: 'hoi_dong', name: hoiDongName, count: defenseRowsCount }] : []),
    ...(seminarName ? [{ key: 'seminar', name: seminarName, count: seminarRowsCount }] : []),
  ];

  const previewId = crypto.randomUUID();
  const summary = {
    total: dlParsed.phdRows.length,
    create: createCount,
    update: updateCount,
    error: errorCount,
    skipped: dlParsed.skippedRows.length,
    warningsCount: dlParsed.warningsCount,
    scientistsTotal: scientistsList.length,
    supervisionsTotal: supervisionsList.length,
    committeesTotal: committeeLinks.length,
    irLinksTotal: irLinks.length,
    sheetName: dlGocName,
    detectedSheets,
    globalWarnings,
  };

  const payloadToStore = {
    phdRows: dlParsed.phdRows,
    scientists: scientistsList,
    supervisions: supervisionsList,
    committees: committeeLinks,
    irLinks,
  };

  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await db.execute({
    sql: `INSERT INTO import_previews (id, import_type, created_by_user_id, filename, summary_json, rows_json, status, expires_at)
          VALUES (?, 'workbook_master', ?, ?, ?, ?, 'preview', ?)`,
    args: [previewId, userId, filename, JSON.stringify(summary), JSON.stringify(payloadToStore), expiresAt],
  });

  return {
    previewId,
    filename,
    summary,
    skippedRows: dlParsed.skippedRows,
    rows: dlParsed.phdRows,
    scientistsPreview: scientistsList.slice(0, 50),
  };
}

const PHD_IMPORTABLE_COLUMNS = [
  'cccd_passport', 'full_name', 'dob', 'birth_place', 'gender', 'email', 'phone',
  'faculty_id', 'major_id', 'cohort', 'cohort_id', 'work_unit', 'admission_category',
  'entrance_foreign_language', 'graduated_major_applied', 'supplementary_courses',
  'degree_verification_status', 'enrollment_date', 'admission_decision_no',
  'training_start_date', 'standard_deadline', 'max_deadline',
  'output_foreign_language', 'output_fl_review_deadline',
  'accumulated_credits', 'accumulated_courses_summary', 'study_status', 'study_status_detail',
  'dissertation_title', 'topic_supervisor_decision_no', 'training_changes_json',
  'doctoral_seminars_summary', 'teaching_and_academic_activities', 'publications_raw_note',
  'thesis_progress_by_term', 'progress_report_summary',
  'seminar_decision_no', 'seminar_date', 'seminar_result',
  'title_change_decision_no', 'adjusted_dissertation_title',
  'ir_exempt', 'ir_exempt_decision_no',
  'ir1_info', 'ir1_sent_date', 'ir2_info', 'ir2_sent_date', 'ir_due_date',
  'ir_declined_info', 'ir3_info', 'ir3_sent_date', 'ir_result', 'ir_notes',
  'defense_council_decision_no', 'defense_council_decision_date', 'defense_date',
  'post_defense_resubmit_date', 'dossier_completion_evidences', 'library_deposit_date',
  'final_dossier_submit_date', 'appraisal_status', 'appraisal_result',
  'diploma_serial_no', 'diploma_registry_no', 'degree_award_decision_no',
  'diploma_signed_date', 'graduation_year', 'diploma_received_date',
  'diploma_process_notes', 'diploma_appendix_status', 'other_notes', 'is_completed',
];

async function ensureCohortsExist(phdRows: any[]): Promise<Map<string, number>> {
  const existing = (await db.execute('SELECT id, code FROM cohorts')).rows as Array<{ id: number; code: string }>;
  const map = new Map<string, number>(existing.map((c) => [nfc(c.code), Number(c.id)]));
  const defVer = (await db.execute('SELECT id FROM regulation_versions WHERE is_default = 1 LIMIT 1')).rows[0] as any;
  const defVerId = defVer?.id ? Number(defVer.id) : null;

  const missingCohorts = new Map<string, string>();
  for (const r of phdRows) {
    const code = nfc(r.data?.cohort);
    if (code && !map.has(code) && !missingCohorts.has(code)) {
      const yrMatch = code.match(/(20\d{2})/);
      const startDate = r.data?.training_start_date || (yrMatch ? `${yrMatch[1]}-09-01` : '');
      missingCohorts.set(code, startDate);
    }
  }

  const batchStmts: Array<{ sql: string; args?: any[] }> = [];
  for (const [code, startDate] of missingCohorts.entries()) {
    batchStmts.push({
      sql: `INSERT OR IGNORE INTO cohorts (code, name, regulation_version_id, start_date, standard_months_master, max_months_master, standard_months_bachelor, max_months_bachelor, active)
            VALUES (?, ?, ?, ?, 36, 72, 48, 84, 1)`,
      args: [code, `Khóa ${code}`, defVerId, startDate],
    });
  }
  if (batchStmts.length > 0) {
    await executeBatch(batchStmts);
    const refreshed = (await db.execute('SELECT id, code FROM cohorts')).rows as Array<{ id: number; code: string }>;
    refreshed.forEach((c) => map.set(nfc(c.code), Number(c.id)));
  }
  return map;
}

export async function commitWorkbookImport(previewId: string, actor: AuthUser) {
  const row = (
    await db.execute({ sql: "SELECT * FROM import_previews WHERE id = ? AND import_type = 'workbook_master'", args: [previewId] })
  ).rows[0] as any;
  if (!row) throw new Error('Không tìm thấy bản xem trước import Workbook.');
  if (row.status === 'committed') {
    return { alreadyCommitted: true, summary: JSON.parse(row.summary_json) };
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error('Bản xem trước đã hết hạn (quá 60 phút). Vui lòng tải lại file Excel.');
  }

  const payload = JSON.parse(row.rows_json) as {
    phdRows: any[];
    scientists: UnifiedScientistDraft[];
    supervisions: Array<{ phd_code: string; scientistNameKey: string; role: SupervisionRole; source: string }>;
    committees: Array<{
      phd_code: string;
      phd_name_key: string;
      scientistNameKey: string;
      committee_type: CommitteeType;
      member_role: CommitteeMemberRole;
      event_date: string;
      decision_no: string;
    }>;
    irLinks: Array<{ phd_code: string; slot: 1 | 2 | 3; scientistNameKey: string }>;
  };

  // 1. Ensure all referenced cohorts exist
  const cohortMap = await ensureCohortsExist(payload.phdRows);

  // 2. Upsert phd_students in batches
  const existingPhds = (await db.execute('SELECT id, phd_code, email FROM phd_students')).rows as any[];
  const phdIdByCode = new Map<string, number>(existingPhds.map((p) => [nfc(p.phd_code).toLowerCase(), Number(p.id)]));
  const usedEmails = new Set<string>(existingPhds.filter((p) => p.email).map((p) => nfc(p.email).toLowerCase()));

  let phdCreated = 0;
  let phdUpdated = 0;
  let phdSkipped = 0;
  const phdStatements: Array<{ sql: string; args?: any[] }> = [];

  for (const item of payload.phdRows) {
    if (item.action === 'error') {
      phdSkipped++;
      continue;
    }
    const d = { ...item.data };
    if (d.cohort && cohortMap.has(nfc(d.cohort))) {
      d.cohort_id = cohortMap.get(nfc(d.cohort));
    }
    const codeKey = nfc(d.phd_code).toLowerCase();
    const existingId = phdIdByCode.get(codeKey) || item.existingId || null;

    // Avoid UNIQUE collision on email across different rows
    if (d.email) {
      const emLow = String(d.email).toLowerCase();
      if (!existingId && usedEmails.has(emLow)) {
        d.email = '';
      } else {
        usedEmails.add(emLow);
      }
    }

    if (existingId) {
      const sets: string[] = [];
      const args: any[] = [];
      for (const f of PHD_IMPORTABLE_COLUMNS) {
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          sets.push(`${f} = ?`);
          args.push(d[f]);
        } else if (f === 'is_completed' || f === 'ir_exempt') {
          if (d[f] !== undefined) {
            sets.push(`${f} = ?`);
            args.push(d[f] ? 1 : 0);
          }
        }
      }
      if (sets.length > 0) {
        sets.push("updated_at = datetime('now', '+7 hours')");
        sets.push('revision = revision + 1');
        args.push(existingId);
        phdStatements.push({ sql: `UPDATE phd_students SET ${sets.join(', ')} WHERE id = ?`, args });
        phdUpdated++;
      } else {
        phdSkipped++;
      }
    } else {
      const cols = ['phd_code'];
      const vals: any[] = [d.phd_code];
      for (const f of PHD_IMPORTABLE_COLUMNS) {
        if (f === 'email' && !d[f]) continue; // store NULL
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          cols.push(f);
          vals.push(d[f]);
        } else if ((f === 'is_completed' || f === 'ir_exempt') && d[f] !== undefined) {
          cols.push(f);
          vals.push(d[f] ? 1 : 0);
        }
      }
      phdStatements.push({
        sql: `INSERT INTO phd_students (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        args: vals,
      });
      phdCreated++;
    }
  }
  if (phdStatements.length > 0) await executeBatch(phdStatements);

  // Reload phd_students id map (by code and by normalized name)
  const allPhdsNow = (await db.execute('SELECT id, phd_code, full_name FROM phd_students')).rows as any[];
  const phdIdMap = new Map<string, number>();
  const phdIdByName = new Map<string, number>();
  for (const p of allPhdsNow) {
    phdIdMap.set(nfc(p.phd_code).toLowerCase(), Number(p.id));
    phdIdByName.set(normalizeNameKey(p.full_name), Number(p.id));
  }

  // 3. Upsert scientists in batches
  const existingScis = (await db.execute('SELECT * FROM scientists')).rows as any[];
  const sciByEmail = new Map<string, any>(existingScis.filter((s) => s.email).map((s) => [nfc(s.email).toLowerCase(), s]));
  const sciByNameKey = new Map<string, any>(existingScis.map((s) => [normalizeNameKey(s.full_name), s]));
  const usedSciEmails = new Set<string>(existingScis.filter((s) => s.email).map((s) => nfc(s.email).toLowerCase()));

  let sciCreated = 0;
  let sciUpdated = 0;
  const sciStatements: Array<{ sql: string; args?: any[] }> = [];

  for (const s of payload.scientists) {
    const matched = (s.email && sciByEmail.get(s.email)) || sciByNameKey.get(s.nameKey) || null;
    if (matched) {
      const sets: string[] = [];
      const args: any[] = [];
      const mergeStr = (col: string, val: string) => {
        if (val && (!matched[col] || (col === 'work_unit' && val.length > String(matched[col]).length))) {
          sets.push(`${col} = ?`);
          args.push(val);
        }
      };
      mergeStr('academic_rank', s.academic_rank);
      mergeStr('academic_degree', s.academic_degree);
      mergeStr('title_display', s.title_display);
      mergeStr('specialization', s.specialization);
      mergeStr('work_unit', s.work_unit);
      if (s.email && !matched.email && !usedSciEmails.has(s.email)) {
        sets.push('email = ?');
        args.push(s.email);
        usedSciEmails.add(s.email);
      }
      mergeStr('phone', s.phone);
      mergeStr('google_scholar_url', s.google_scholar_url);
      mergeStr('bank_account', s.bank_account);
      mergeStr('bank_name', s.bank_name);
      mergeStr('cccd', s.cccd);
      mergeStr('cccd_issue_date', s.cccd_issue_date);
      mergeStr('tax_code', s.tax_code);
      mergeStr('tax_code_issue_date', s.tax_code_issue_date);
      if (s.is_supervisor && !matched.is_supervisor) { sets.push('is_supervisor = 1'); }
      if (s.is_seminar_member && !matched.is_seminar_member) { sets.push('is_seminar_member = 1'); }
      if (s.is_independent_reviewer && !matched.is_independent_reviewer) { sets.push('is_independent_reviewer = 1'); }
      if (s.is_defense_council_member && !matched.is_defense_council_member) { sets.push('is_defense_council_member = 1'); }

      if (sets.length > 0) {
        sets.push("updated_at = datetime('now', '+7 hours')");
        args.push(Number(matched.id));
        sciStatements.push({ sql: `UPDATE scientists SET ${sets.join(', ')} WHERE id = ?`, args });
        sciUpdated++;
      }
    } else {
      let emailVal: string | null = s.email || null;
      if (emailVal && usedSciEmails.has(emailVal)) emailVal = null;
      if (emailVal) usedSciEmails.add(emailVal);

      sciStatements.push({
        sql: `INSERT INTO scientists (
                full_name, academic_rank, academic_degree, title_display, specialization, work_unit, is_internal,
                email, phone, google_scholar_url, bank_account, bank_name, cccd, cccd_issue_date, tax_code, tax_code_issue_date,
                is_supervisor, is_seminar_member, is_independent_reviewer, is_defense_council_member
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          s.full_name, s.academic_rank, s.academic_degree, s.title_display, s.specialization, s.work_unit, s.is_internal,
          emailVal, s.phone, s.google_scholar_url, s.bank_account, s.bank_name, s.cccd, s.cccd_issue_date, s.tax_code, s.tax_code_issue_date,
          s.is_supervisor, s.is_seminar_member, s.is_independent_reviewer, s.is_defense_council_member,
        ],
      });
      sciCreated++;
    }
  }
  if (sciStatements.length > 0) await executeBatch(sciStatements);

  // Reload scientist id map by normalized name key
  const allScisNow = (await db.execute('SELECT id, full_name FROM scientists')).rows as any[];
  const sciIdByNameKey = new Map<string, number>();
  for (const s of allScisNow) {
    sciIdByNameKey.set(normalizeNameKey(s.full_name), Number(s.id));
  }

  // 4. Upsert phd_supervisions (idempotent by phd_student_id + scientist_id)
  const existingSups = (await db.execute('SELECT id, phd_student_id, scientist_id, role FROM phd_supervisions')).rows as any[];
  const existingSupMap = new Map<string, { id: number; role: string }>();
  for (const sp of existingSups) {
    existingSupMap.set(`${sp.phd_student_id}:${sp.scientist_id}`, { id: Number(sp.id), role: sp.role });
  }

  const supStatements: Array<{ sql: string; args?: any[] }> = [];
  let supervisionsLinked = 0;
  for (const sup of payload.supervisions) {
    const pid = phdIdMap.get(nfc(sup.phd_code).toLowerCase());
    const sid = sciIdByNameKey.get(sup.scientistNameKey);
    if (!pid || !sid) continue;
    const key = `${pid}:${sid}`;
    const ex = existingSupMap.get(key);
    if (ex) {
      if (ex.role !== sup.role) {
        supStatements.push({ sql: 'UPDATE phd_supervisions SET role = ? WHERE id = ?', args: [sup.role, ex.id] });
        ex.role = sup.role;
      }
    } else {
      supStatements.push({
        sql: 'INSERT INTO phd_supervisions (phd_student_id, scientist_id, role, is_active) VALUES (?, ?, ?, 1)',
        args: [pid, sid, sup.role],
      });
      existingSupMap.set(key, { id: -1, role: sup.role });
      supervisionsLinked++;
    }
  }
  if (supStatements.length > 0) await executeBatch(supStatements);

  // 5. Link ir1_scientist_id / ir2_scientist_id / ir3_scientist_id on phd_students
  const irUpdates: Array<{ sql: string; args?: any[] }> = [];
  for (const link of payload.irLinks) {
    const pid = phdIdMap.get(nfc(link.phd_code).toLowerCase());
    const sid = sciIdByNameKey.get(link.scientistNameKey);
    if (!pid || !sid) continue;
    const col = link.slot === 1 ? 'ir1_scientist_id' : link.slot === 2 ? 'ir2_scientist_id' : 'ir3_scientist_id';
    irUpdates.push({ sql: `UPDATE phd_students SET ${col} = ? WHERE id = ? AND ${col} IS NULL`, args: [sid, pid] });
  }
  if (irUpdates.length > 0) await executeBatch(irUpdates);

  // 6. Upsert phd_committee_members (defense + seminar)
  const existingComms = (await db.execute('SELECT phd_student_id, scientist_id, committee_type FROM phd_committee_members')).rows as any[];
  const existingCommSet = new Set<string>(existingComms.map((c) => `${c.phd_student_id}:${c.scientist_id}:${c.committee_type}`));
  const commStatements: Array<{ sql: string; args?: any[] }> = [];
  let committeesLinked = 0;

  for (const cm of payload.committees) {
    const pid =
      (cm.phd_code && phdIdMap.get(nfc(cm.phd_code).toLowerCase())) ||
      (cm.phd_name_key && phdIdByName.get(cm.phd_name_key)) ||
      null;
    const sid = sciIdByNameKey.get(cm.scientistNameKey);
    if (!pid || !sid) continue;
    const key = `${pid}:${sid}:${cm.committee_type}`;
    if (existingCommSet.has(key)) continue;
    commStatements.push({
      sql: `INSERT INTO phd_committee_members (phd_student_id, scientist_id, committee_type, member_role, decision_no, event_date)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [pid, sid, cm.committee_type, cm.member_role, cm.decision_no || '', cm.event_date || ''],
    });
    existingCommSet.add(key);
    committeesLinked++;
  }
  if (commStatements.length > 0) await executeBatch(commStatements);

  await db.execute({ sql: "UPDATE import_previews SET status = 'committed' WHERE id = ?", args: [previewId] });
  await recordAudit(
    actor,
    'import_workbook_commit',
    'workbook_master',
    previewId,
    `Import Workbook tổng (${row.filename}): NCS +${phdCreated}/~${phdUpdated}, Cán bộ +${sciCreated}/~${sciUpdated}, Phân công CBHD +${supervisionsLinked}, Hội đồng +${committeesLinked}`
  );

  return {
    phdCreated,
    phdUpdated,
    phdSkipped,
    sciCreated,
    sciUpdated,
    supervisionsLinked,
    committeesLinked,
  };
}

// ==================== Single-Sheet PhD Import (Backward Compatible + Upgraded Parser) ====================

export async function previewPhdImport(buffer: Buffer, filename: string, userId: number) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellFormula: true });
  const sheetName =
    wb.SheetNames.find((n) => /dl gốc|dl goc|danhsach_ncs/i.test(normHeader(n))) || wb.SheetNames[0];
  if (!sheetName) throw new Error('File Excel không có sheet dữ liệu.');

  const parsed = await parseDlGocWorksheet(wb.Sheets[sheetName], sheetName);
  const createCount = parsed.phdRows.filter((r) => r.action === 'create').length;
  const updateCount = parsed.phdRows.filter((r) => r.action === 'update').length;
  const errorCount = parsed.phdRows.filter((r) => r.action === 'error').length;

  const previewId = crypto.randomUUID();
  const summary = {
    total: parsed.phdRows.length,
    create: createCount,
    update: updateCount,
    error: errorCount,
    skipped: parsed.skippedRows.length,
    warningsCount: parsed.warningsCount,
    sheetName,
  };
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  await db.execute({
    sql: `INSERT INTO import_previews (id, import_type, created_by_user_id, filename, summary_json, rows_json, status, expires_at)
          VALUES (?, 'phd_students', ?, ?, ?, ?, 'preview', ?)`,
    args: [previewId, userId, filename, JSON.stringify(summary), JSON.stringify(parsed.phdRows), expiresAt],
  });

  return { previewId, filename, summary, skippedRows: parsed.skippedRows, rows: parsed.phdRows };
}

export async function commitPhdImport(previewId: string, actor: AuthUser) {
  const row = (
    await db.execute({ sql: "SELECT * FROM import_previews WHERE id = ? AND import_type = 'phd_students'", args: [previewId] })
  ).rows[0] as any;
  if (!row) throw new Error('Không tìm thấy bản xem trước import.');
  if (row.status === 'committed') {
    return { alreadyCommitted: true, summary: JSON.parse(row.summary_json) };
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error('Bản xem trước đã hết hạn (quá 30 phút). Vui lòng tải lại file Excel.');
  }

  const items = JSON.parse(row.rows_json) as any[];
  const cohortMap = await ensureCohortsExist(items);
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const statements: Array<{ sql: string; args?: any[] }> = [];

  for (const item of items) {
    if (item.action === 'error') {
      skipped++;
      continue;
    }
    const d = { ...item.data };
    if (d.cohort && cohortMap.has(nfc(d.cohort))) d.cohort_id = cohortMap.get(nfc(d.cohort));

    if (item.action === 'update' && item.existingId) {
      const sets: string[] = [];
      const args: any[] = [];
      for (const f of PHD_IMPORTABLE_COLUMNS) {
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          sets.push(`${f} = ?`);
          args.push(d[f]);
        } else if ((f === 'is_completed' || f === 'ir_exempt') && d[f] !== undefined) {
          sets.push(`${f} = ?`);
          args.push(d[f] ? 1 : 0);
        }
      }
      if (sets.length > 0) {
        sets.push("updated_at = datetime('now', '+7 hours')");
        sets.push('revision = revision + 1');
        args.push(item.existingId);
        statements.push({ sql: `UPDATE phd_students SET ${sets.join(', ')} WHERE id = ?`, args });
        updated++;
      } else {
        skipped++;
      }
    } else {
      const cols = ['phd_code'];
      const vals: any[] = [d.phd_code];
      for (const f of PHD_IMPORTABLE_COLUMNS) {
        if (f === 'email' && !d[f]) continue;
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          cols.push(f);
          vals.push(d[f]);
        } else if ((f === 'is_completed' || f === 'ir_exempt') && d[f] !== undefined) {
          cols.push(f);
          vals.push(d[f] ? 1 : 0);
        }
      }
      statements.push({
        sql: `INSERT INTO phd_students (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        args: vals,
      });
      created++;
    }
  }

  if (statements.length > 0) await executeBatch(statements);
  await db.execute({ sql: "UPDATE import_previews SET status = 'committed' WHERE id = ?", args: [previewId] });
  await recordAudit(actor, 'import_commit', 'phd_students', previewId, `Import Excel NCS (${row.filename}): tạo mới ${created}, cập nhật ${updated}, bỏ qua ${skipped}`);
  return { created, updated, skipped };
}

// ==================== Single-Sheet Scientist Import ====================

export async function previewScientistImport(buffer: Buffer, filename: string, userId: number) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('File Excel không có sheet dữ liệu.');
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, defval: '', raw: true });
  if (rawRows.length < 2) throw new Error('File Excel không có dòng dữ liệu nào.');

  const colMap = mapHeaderColumns(rawRows[0], SCIENTIST_HEADER_ALIASES);
  if (!Array.from(colMap.values()).includes('full_name')) {
    throw new Error('Không tìm thấy cột "Họ và Tên". Vui lòng dùng file mẫu chuẩn của hệ thống.');
  }

  const existing = (await db.execute('SELECT id, email, full_name FROM scientists')).rows as any[];
  const byEmail = new Map(existing.filter((s) => s.email).map((s) => [nfc(s.email).toLowerCase(), s]));
  const byName = new Map(existing.map((s) => [normalizeNameKey(s.full_name), s]));

  const rows: any[] = [];
  let createCount = 0;
  let updateCount = 0;
  let errorCount = 0;

  for (let i = 1; i < rawRows.length; i++) {
    const raw = rawRows[i];
    if (!raw || raw.every((c) => nfc(c) === '')) continue;

    const rec: Record<string, any> = {};
    const warnings: string[] = [];
    colMap.forEach((field, idx) => {
      if (field === 'phone') rec[field] = cleanVietnamesePhone(raw[idx], warnings);
      else if (field === 'cccd') rec[field] = cleanCccd(raw[idx], warnings);
      else if (field === 'cccd_issue_date' || field === 'tax_code_issue_date') {
        rec[field] = parseFlexibleExcelDate(raw[idx], warnings, field).iso;
      } else {
        rec[field] = nfc(raw[idx]);
      }
    });

    const errors: string[] = [];
    const parsedName = parseScientistCell(rec.full_name || '');
    if (parsedName) {
      rec.full_name = parsedName.fullName;
      if (!rec.academic_rank && parsedName.academicRank) rec.academic_rank = parsedName.academicRank;
      if (!rec.academic_degree && parsedName.academicDegree) rec.academic_degree = parsedName.academicDegree;
    }
    if (!rec.full_name) errors.push('Thiếu Họ và tên');

    const { rank, degree, titleDisplay } = splitRankAndDegree(rec.title_combined || '', rec.academic_rank || '', rec.academic_degree || '');
    rec.academic_rank = rank;
    rec.academic_degree = degree;
    rec.title_display = titleDisplay;
    rec.recognition_year = rec.recognition_year ? Number(rec.recognition_year) || null : null;
    if (rec.email) rec.email = rec.email.toLowerCase();

    const rt = normHeader(rec.roles_text || 'cbhd');
    rec.is_supervisor = rt.includes('cbhd') || rt.includes('hướng dẫn') || !rec.roles_text ? 1 : 0;
    rec.is_seminar_member = rt.includes('seminar') || rt.includes('tổng thể') ? 1 : 0;
    rec.is_independent_reviewer = rt.includes('pbđl') || rt.includes('phản biện') ? 1 : 0;
    rec.is_defense_council_member = rt.includes('hội đồng') || rt.includes('hđ') ? 1 : 0;
    rec.is_internal = detectIsInternalWorkUnit(rec.work_unit || '', rec.email || '');

    const matched =
      (rec.email && byEmail.get(rec.email)) ||
      (rec.full_name && byName.get(normalizeNameKey(rec.full_name))) ||
      null;

    const action = errors.length > 0 ? 'error' : matched ? 'update' : 'create';
    if (action === 'error') errorCount++;
    else if (action === 'update') updateCount++;
    else createCount++;

    rows.push({
      rowNumber: i + 1,
      action,
      existingId: matched ? Number(matched.id) : null,
      errors,
      warnings,
      data: rec,
    });
  }

  const previewId = crypto.randomUUID();
  const summary = { total: rows.length, create: createCount, update: updateCount, error: errorCount, sheetName };
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  await db.execute({
    sql: `INSERT INTO import_previews (id, import_type, created_by_user_id, filename, summary_json, rows_json, status, expires_at)
          VALUES (?, 'scientists', ?, ?, ?, ?, 'preview', ?)`,
    args: [previewId, userId, filename, JSON.stringify(summary), JSON.stringify(rows), expiresAt],
  });

  return { previewId, filename, summary, rows };
}

export async function commitScientistImport(previewId: string, actor: AuthUser) {
  const row = (
    await db.execute({ sql: "SELECT * FROM import_previews WHERE id = ? AND import_type = 'scientists'", args: [previewId] })
  ).rows[0] as any;
  if (!row) throw new Error('Không tìm thấy bản xem trước import Cán bộ.');
  if (row.status === 'committed') {
    return { alreadyCommitted: true, summary: JSON.parse(row.summary_json) };
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error('Bản xem trước đã hết hạn. Vui lòng tải lại file Excel.');
  }

  const items = JSON.parse(row.rows_json) as any[];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const fields = [
    'full_name', 'academic_rank', 'academic_degree', 'title_display', 'recognition_year',
    'specialization', 'work_unit', 'is_internal', 'email', 'phone', 'google_scholar_url',
    'bank_account', 'bank_name', 'cccd', 'cccd_issue_date', 'tax_code', 'tax_code_issue_date',
    'is_supervisor', 'is_seminar_member', 'is_independent_reviewer', 'is_defense_council_member',
  ];

  const statements: Array<{ sql: string; args?: any[] }> = [];
  for (const item of items) {
    if (item.action === 'error') {
      skipped++;
      continue;
    }
    const d = item.data;
    if (item.action === 'update' && item.existingId) {
      const sets: string[] = [];
      const args: any[] = [];
      for (const f of fields) {
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          sets.push(`${f} = ?`);
          args.push(d[f]);
        }
      }
      sets.push("updated_at = datetime('now', '+7 hours')");
      args.push(item.existingId);
      statements.push({ sql: `UPDATE scientists SET ${sets.join(', ')} WHERE id = ?`, args });
      updated++;
    } else {
      const cols: string[] = [];
      const vals: any[] = [];
      for (const f of fields) {
        if (f === 'email' && !d[f]) continue;
        if (d[f] !== undefined && d[f] !== '' && d[f] !== null) {
          cols.push(f);
          vals.push(d[f]);
        }
      }
      statements.push({
        sql: `INSERT INTO scientists (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        args: vals,
      });
      created++;
    }
  }

  if (statements.length > 0) await executeBatch(statements);
  await db.execute({ sql: "UPDATE import_previews SET status = 'committed' WHERE id = ?", args: [previewId] });
  await recordAudit(actor, 'import_commit', 'scientists', previewId, `Import Excel Cán bộ (${row.filename}): tạo mới ${created}, cập nhật ${updated}, bỏ qua ${skipped}`);
  return { created, updated, skipped };
}

// ==================== 5 Official UET Export Workbooks ====================

export function exportPhdListWorkbook(phds: any[], config: Regulation3638Config, includeConfidential: boolean): Buffer {
  const rows = phds.map((p, index) => {
    const dl = computeDeadlinesCountdown(p, config, includeConfidential);
    const fmtSup = (s: any) =>
      `${s.title_display ? `${s.title_display}. ` : ''}${s.full_name}${s.work_unit ? `, ${s.work_unit}` : ''}`.trim();
    const supPrimaryOrIndep = (p.supervisions || [])
      .filter((s: any) => s.role === 'independent' || s.role === 'primary')
      .map(fmtSup)
      .join('\n');
    const supSecondaryOrCo = (p.supervisions || [])
      .filter((s: any) => s.role === 'secondary' || s.role === 'co')
      .map(fmtSup)
      .join('\n');
    const changesText = Array.isArray(p.training_changes) && p.training_changes.length > 0
      ? p.training_changes.map((c: any) => c.description || `${c.decisionNo || ''} ${c.date || ''}`).join('\n')
      : '';

    const base: Record<string, any> = {
      'STT': index + 1,
      'CCCD/Hộ chiếu': includeConfidential ? (p.cccd_passport || '') : '',
      'Mã NCS': p.phd_code,
      'Họ và tên': p.full_name,
      'Giới tính': p.gender || '',
      'Ngày sinh': p.dob || '',
      'Nơi sinh': p.birth_place || '',
      'Khóa': p.cohort || '',
      'Khoa/Viện': p.faculty_name || '',
      'Ngành/chuyên ngành đào tạo': p.major_name || '',
      'Mã ngành đào tạo': p.major_code || '',
      'SĐT': p.phone || '',
      'Email': p.email || '',
      'Đơn vị công tác': p.work_unit || '',
      'Đối tượng': p.admission_category || '',
      'CĐ vào ngoại ngữ': p.entrance_foreign_language || '',
      'Ngành tốt nghiệp ThS/ĐH (đăng ký dự thi)': p.graduated_major_applied || '',
      'Học bổ sung': p.supplementary_courses || '',
      'Xác minh văn bằng, CC': p.degree_verification_status || '',
      'Ngày nhập học': p.enrollment_date || '',
      'QĐ Công nhận NCS': p.admission_decision_no || '',
      'Thời điểm bắt đầu tính thời gian đào tạo': p.training_start_date || '',
      'Ngày hết hạn đào tạo chuẩn': p.standard_deadline || '',
      'Ngày hết hạn đào tạo tối đa': p.max_deadline || '',
      'Đếm lùi hạn chuẩn': dl.standard.label,
      'Đếm lùi hạn tối đa': dl.max.label,
      'CĐR ngoại ngữ': p.output_foreign_language || '',
      'Thời hạn phải xét lại CĐR NN': p.output_fl_review_deadline || '',
      'Số TCTL': p.accumulated_credits || '',
      'Thông tin các HP đã tích lũy': p.accumulated_courses_summary || '',
      'Trạng thái chuẩn': STUDY_STATUS_LABELS[p.study_status as StudyStatus] || p.study_status,
      'Trình trạng học (Chi tiết)': p.study_status_detail || STUDY_STATUS_LABELS[p.study_status as StudyStatus] || '',
      'Tên đề tài LATS': p.dissertation_title || '',
      'CBHD chính/đồng HD': supPrimaryOrIndep,
      'CBHD phụ/đồng HD': supSecondaryOrCo,
      'QĐ giao đề tài và CBHD': p.topic_supervisor_decision_no || '',
      'Những thay đổi trong quá trình đào tạo': changesText,
      'Các chuyên đề tiến sĩ, TLTQ': p.doctoral_seminars_summary || '',
      'Công tác trợ giảng, sinh hoạt chuyên môn': p.teaching_and_academic_activities || '',
      'Kết quả công bố (Ghi chú gốc)': p.publications_raw_note || '',
      'Số công bố / Điểm 3638': `${p.publicationEvaluation?.totalCount ?? 0} CT (${p.publicationEvaluation?.totalPoints ?? 0}đ)`,
      'Mức độ đạt yêu cầu công bố': p.publicationEvaluation?.label || '',
      'Tiến độ luận án update theo kỳ': p.thesis_progress_by_term || '',
      'Số QĐ HĐ Seminar tổng thể/cấp cơ sở': p.seminar_decision_no || '',
      'Ngày Seminar tổng thể/BV cấp cơ sở': p.seminar_date || '',
      'Kết quả đánh giá tổng thể/cấp cơ sở': p.seminar_result || '',
      'Số QĐ Điều chỉnh tên đề tài': p.title_change_decision_no || '',
      'Tên đề tài mới': p.adjusted_dissertation_title || '',
    };

    if (includeConfidential) {
      Object.assign(base, {
        'Đặc cách PBĐL': p.ir_exempt ? (p.ir_exempt_decision_no || 'Đặc cách PBĐL') : '',
        'Thông tin phản biện độc lập 1': p.ir1_info || '',
        'Ngày gửi phản biện độc lập 1': p.ir1_sent_date || '',
        'Thông tin phản biện độc lập 2': p.ir2_info || '',
        'Ngày gửi phản biện độc lập 2': p.ir2_sent_date || '',
        'Hạn nộp nhận xét PBĐL': p.ir_due_date || '',
        'Thông tin phản biện độc lập từ chối': p.ir_declined_info || '',
        'Thông tin phản biện độc lập 3': p.ir3_info || '',
        'Ngày gửi phản biện độc lập 3': p.ir3_sent_date || '',
        'Kết quả phản biện ĐL': p.ir_result || '',
      });
    }

    Object.assign(base, {
      'Số QĐ hội đồng': p.defense_council_decision_no || '',
      'Ngày qđ': p.defense_council_decision_date || '',
      'Ngày bảo vệ': p.defense_date || '',
      'Ngày nộp lại theo quyết nghị hội đồng': p.post_defense_resubmit_date || '',
      'Các minh chứng hoàn thiện hồ sơ': p.dossier_completion_evidences || '',
      'Ngày nộp lưu chiểu': p.library_deposit_date || '',
      'Ngày nộp hồ sơ cuối cùng': p.final_dossier_submit_date || '',
      'Thẩm định, kết quả': [p.appraisal_status, p.appraisal_result].filter(Boolean).join(' — '),
      'Số hiệu bằng': p.diploma_serial_no || '',
      'Số vào sổ': p.diploma_registry_no || '',
      'Số QĐ Công nhận học vị và cấp bằng': p.degree_award_decision_no || '',
      'Ngày ký cấp bằng': p.diploma_signed_date || '',
      'Năm tốt nghiệp': p.graduation_year || '',
      'Ngày nhận bằng (NCS nhận bằng)': p.diploma_received_date || '',
      'Ghi chú': p.other_notes || '',
      'Báo cáo tiến độ': p.progress_report_summary || '',
      'Tiến trình trình ký cấp bằng': p.diploma_process_notes || '',
      'Q trình ký Phụ lục văn bằng': p.diploma_appendix_status || '',
      'Kết thúc': p.is_completed ? 'Đã kết thúc' : 'Đang quản lý',
    });

    return base;
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'Thông báo': 'Không có dữ liệu NCS' }]);
  XLSX.utils.book_append_sheet(wb, ws, 'DL gốc đang dùng');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/**
 * Báo cáo "TK quy mo": Ma trận Khoa / Ngành × Khóa × [Nhập học | Thôi học | Tốt nghiệp | Đang học]
 */
export function exportTrainingScaleWorkbook(phds: any[], faculties: any[], majors: any[]): Buffer {
  // Collect distinct sorted cohorts (by year ascending: QH-2014 .. QH-2026)
  const cohortSet = new Set<string>();
  for (const p of phds) {
    const c = nfc(p.cohort) || 'Khác';
    cohortSet.add(c);
  }
  const cohorts = Array.from(cohortSet).sort((a, b) => {
    const ya = Number(a.match(/(20\d{2})/)?.[1] || 9999);
    const yb = Number(b.match(/(20\d{2})/)?.[1] || 9999);
    return ya !== yb ? ya - yb : a.localeCompare(b, 'vi');
  });

  const classifyBucket = (p: any): 'withdrawn' | 'graduated' | 'studying' => {
    const st = String(p.study_status || 'studying');
    if (st === 'withdrawn' || st === 'transferred') return 'withdrawn';
    if (st === 'graduated') return 'graduated';
    return 'studying';
  };

  // Build 3-row header matching UET "TK quy mo"
  const row1: any[] = ['STT', 'Khoa / Ngành đào tạo'];
  const row2: any[] = ['', ''];
  const row3: any[] = ['', ''];
  const merges: XLSX.Range[] = [
    { s: { r: 0, c: 0 }, e: { r: 2, c: 0 } },
    { s: { r: 0, c: 1 }, e: { r: 2, c: 1 } },
  ];

  const colGroups = [...cohorts, 'TỔNG CỘNG'];
  if (colGroups.length > 0) {
    merges.push({ s: { r: 0, c: 2 }, e: { r: 0, c: 2 + colGroups.length * 4 - 1 } });
  }
  colGroups.forEach((label, idx) => {
    const startCol = 2 + idx * 4;
    row1.push(idx === 0 ? 'Khóa tuyển sinh' : '', '', '', '');
    row2.push(label, '', '', '');
    row3.push('Nhập học', 'Thôi học', 'Tốt nghiệp', 'Đang học');
    merges.push({ s: { r: 1, c: startCol }, e: { r: 1, c: startCol + 3 } });
  });

  const aoa: any[][] = [row1, row2, row3];

  const computeRowMetrics = (subset: any[]) => {
    const vals: number[] = [];
    let totIn = 0, totOut = 0, totGrad = 0, totAct = 0;
    for (const c of cohorts) {
      const sub = subset.filter((p) => (nfc(p.cohort) || 'Khác') === c);
      let out = 0, grad = 0, act = 0;
      for (const p of sub) {
        const b = classifyBucket(p);
        if (b === 'withdrawn') out++;
        else if (b === 'graduated') grad++;
        else act++;
      }
      vals.push(sub.length, out, grad, act);
      totIn += sub.length;
      totOut += out;
      totGrad += grad;
      totAct += act;
    }
    vals.push(totIn, totOut, totGrad, totAct);
    return vals;
  };

  let stt = 0;
  for (const fac of faculties) {
    const facPhds = phds.filter((p) => Number(p.faculty_id) === Number(fac.id));
    const facMajors = majors.filter((m) => Number(m.faculty_id) === Number(fac.id));
    if (facPhds.length === 0 && facMajors.length === 0) continue;
    // Faculty subtotal row
    aoa.push(['', fac.name, ...computeRowMetrics(facPhds)]);
    for (const maj of facMajors) {
      const majPhds = facPhds.filter((p) => Number(p.major_id) === Number(maj.id));
      if (majPhds.length === 0) continue;
      stt++;
      aoa.push([stt, `${maj.name} (${maj.code})`, ...computeRowMetrics(majPhds)]);
    }
  }

  // Unassigned major/faculty rows (if any)
  const unassigned = phds.filter((p) => !p.faculty_id);
  if (unassigned.length > 0) {
    aoa.push(['', 'Chưa phân Khoa/Ngành', ...computeRowMetrics(unassigned)]);
  }

  // Grand total row
  aoa.push(['', 'TỔNG TOÀN TRƯỜNG', ...computeRowMetrics(phds)]);

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = merges;
  XLSX.utils.book_append_sheet(wb, ws, 'TK quy mo');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/**
 * Báo cáo "TK số lượng HD LATS": Nhóm theo Khoa/Đơn vị -> CBHD -> Độc lập / Chính / Phụ / Đồng HD + DS "NCS, Khóa" + Tổng Quota & Giờ chuẩn
 */
export function exportSupervisorLoadWorkbook(scientists: any[], config: Regulation3638Config): Buffer {
  const countedSet = new Set<string>(config.quotaCountedStatuses || ['studying', 'extended', 'ready_defense', 'defended']);

  const activeSupervisors = scientists
    .filter((s) => s.is_supervisor || (s.supervisions || []).length > 0)
    .map((s) => {
      const activeSups = (s.supervisions || []).filter(
        (sp: any) =>
          sp.is_active !== 0 &&
          !sp.is_completed &&
          (!sp.study_status || countedSet.has(String(sp.study_status)))
      );
      const listByRole = (role: SupervisionRole) =>
        activeSups
          .filter((sp: any) => sp.role === role)
          .map((sp: any) => `${sp.phd_name || sp.phd_code}${sp.cohort ? `, ${sp.cohort}` : ''}`)
          .join('\n');
      const primaryFaculty =
        activeSups[0]?.faculty_short_name ||
        (s.is_internal ? 'UET' : 'Ngoài Trường');
      return {
        facultyGroup: primaryFaculty,
        scientist: s,
        indepList: listByRole('independent'),
        primList: listByRole('primary'),
        secList: listByRole('secondary'),
        coList: listByRole('co'),
      };
    })
    .sort((a, b) => a.facultyGroup.localeCompare(b.facultyGroup, 'vi') || a.scientist.full_name.localeCompare(b.scientist.full_name, 'vi'));

  const rows = activeSupervisors.map((item, idx) => {
    const s = item.scientist;
    const q = s.quotaEvaluation;
    return {
      'STT': idx + 1,
      'Khoa / Đơn vị': item.facultyGroup,
      'CBHD (Đầy đủ)': `${s.title_display ? `${s.title_display}. ` : ''}${s.full_name}${s.work_unit ? `, ${s.work_unit}` : ''}`,
      'Học hàm / Học vị': s.title_display || formatTitleDisplay(s.academic_rank, s.academic_degree),
      'HD độc lập': q?.countsByRole?.independent ?? 0,
      'NCS, Khóa (Độc lập)': item.indepList,
      'HD chính': q?.countsByRole?.primary ?? 0,
      'NCS, Khóa (Chính)': item.primList,
      'HD phụ': q?.countsByRole?.secondary ?? 0,
      'NCS, Khóa (Phụ)': item.secList,
      'Đồng HD': q?.countsByRole?.co ?? 0,
      'NCS, Khóa (Đồng HD)': item.coList,
      'Tổng quy đổi Quota': q?.equivalentLoad ?? 0,
      'Định mức hiệu lực': q?.effectiveQuota ?? 0,
      'Trạng thái Quota': q?.status === 'over_limit' ? 'Vượt định mức' : q?.status === 'near_limit' ? 'Cận định mức' : 'Hợp lệ',
      'Hệ số giờ chuẩn': q?.hoursLoad ?? 0,
      'Tổng giờ chuẩn HD': q?.standardHours ?? 0,
    };
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'Thông báo': 'Chưa có dữ liệu CBHD' }]);
  XLSX.utils.book_append_sheet(wb, ws, 'TK số lượng HD LATS');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function exportSupervisorQuotaWorkbook(scientists: any[]): Buffer {
  const rows = scientists.map((s, idx) => ({
    'STT': idx + 1,
    'Họ và Tên': s.full_name,
    'Học hàm/Học vị': s.title_display || formatTitleDisplay(s.academic_rank, s.academic_degree),
    'Năm công nhận': s.recognition_year || '',
    'Chuyên ngành': s.specialization || '',
    'Đơn vị công tác': s.work_unit || '',
    'Email': s.email || '',
    'NCS Độc lập': s.quotaEvaluation?.countsByRole?.independent ?? 0,
    'NCS Chính': s.quotaEvaluation?.countsByRole?.primary ?? 0,
    'NCS Phụ': s.quotaEvaluation?.countsByRole?.secondary ?? 0,
    'NCS Đồng HD': s.quotaEvaluation?.countsByRole?.co ?? 0,
    'Tổng quy đổi Quota': s.quotaEvaluation?.equivalentLoad ?? 0,
    'Định mức chuẩn': s.quotaEvaluation?.baseQuota ?? 0,
    'Định mức hiệu lực': s.quotaEvaluation?.effectiveQuota ?? 0,
    'Trạng thái Quota': s.quotaEvaluation?.status === 'over_limit' ? 'Vượt định mức' : s.quotaEvaluation?.status === 'near_limit' ? 'Cận định mức' : 'Hợp lệ',
    'Hệ số giờ chuẩn': s.quotaEvaluation?.hoursLoad ?? 0,
    'Tổng giờ chuẩn HD': s.quotaEvaluation?.standardHours ?? 0,
    'Điểm 3638 (5 năm)': s.researchEvaluation?.totalPoints ?? 0,
    'Đạt chuẩn CBHD 3638': s.researchEvaluation?.meetsSupervisor ? 'Đạt' : 'Chưa đạt',
    'Đủ điều kiện trình tăng định mức': s.quotaEvaluation?.eligibleForSpecialRequest ? 'Có' : 'Không',
    'Đã duyệt tăng định mức': s.special_quota_approved ? `Có (${s.special_quota_limit || ''} - ${s.special_quota_decision || ''})` : 'Không',
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'Thông báo': 'Chưa có dữ liệu CBHD' }]);
  XLSX.utils.book_append_sheet(wb, ws, 'Quota_GioHuongDan');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function exportScientistPaymentWorkbook(scientists: any[], sheetTitle = 'DanhSach_CanBo'): Buffer {
  const rows = scientists.map((s, idx) => ({
    'STT': idx + 1,
    'Họ và Tên': s.full_name,
    'Học hàm/Học vị': s.title_display || formatTitleDisplay(s.academic_rank, s.academic_degree),
    'Năm công nhận': s.recognition_year || '',
    'Chuyên ngành': s.specialization || '',
    'Đơn vị công tác hiện tại': s.work_unit || '',
    'Email': s.email || '',
    'Điện thoại': s.phone || '',
    'Link Google Scholar': s.google_scholar_url || '',
    'Số tài khoản': s.bank_account || '',
    'Tại ngân hàng': s.bank_name || '',
    'Số CCCD': s.cccd || '',
    'Ngày cấp CCCD': s.cccd_issue_date || '',
    'Mã số thuế TNCN': s.tax_code || '',
    'Ngày cấp MST': s.tax_code_issue_date || '',
    'Điểm công bố 3638 (5 năm)': s.researchEvaluation?.totalPoints ?? 0,
    'Số công bố (5 năm)': s.researchEvaluation?.pubCountInWindow ?? 0,
    'Vai trò CBHD': s.is_supervisor ? 'Có' : '',
    'Vai trò Seminar': s.is_seminar_member ? 'Có' : '',
    'Vai trò PBĐL': s.is_independent_reviewer ? 'Có' : '',
    'Vai trò HĐ Đánh giá': s.is_defense_council_member ? 'Có' : '',
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'Thông báo': 'Chưa có dữ liệu Cán bộ' }]);
  XLSX.utils.book_append_sheet(wb, ws, sheetTitle.slice(0, 31));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

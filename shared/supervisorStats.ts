import { formatTitleDisplay, getVietnamTodayIso } from './regulation3638';
import type { StudyStatus, SupervisionRole } from './types';

export type SupervisorScopeFilter = 'all' | 'internal' | 'external';
export type SupervisorTermFilter = 'all' | 'in_term' | 'overdue';
export type SupervisorHoursPeriod = 'year' | 'semester';
export type AdmissionTrack = 'master' | 'bachelor';

export const SUPERVISOR_HOURS_RATES = {
  year: {
    master: { independent: 60, primary: 40, secondary: 20, co: 30 },
    bachelor: { independent: 50, primary: 33.33, secondary: 16.67, co: 25 },
  },
  semester: {
    master: { independent: 30, primary: 20, secondary: 10, co: 15 },
    bachelor: { independent: 25, primary: 16.67, secondary: 8.33, co: 12.5 },
  },
} as const;

export interface SupervisorStatsOptions {
  scope?: SupervisorScopeFilter;
  term?: SupervisorTermFilter;
  period?: SupervisorHoursPeriod;
  asOfDate?: string;
  includeDefended?: boolean;
  countOverdueHours?: boolean;
}

export interface SupervisorPhdDetailRow {
  scientistId: number;
  scientistName: string;
  workUnit: string;
  isInternal: boolean;
  phdId: number;
  phdCode: string;
  phdName: string;
  cohort: string;
  facultyName: string;
  studyStatus: StudyStatus;
  admissionCategory: string;
  admissionTrack: AdmissionTrack;
  admissionMissing: boolean;
  role: SupervisionRole;
  standardDeadline: string | null;
  termStatus: 'in_term' | 'overdue' | 'unknown';
  hours: number;
}

export interface SupervisorStatsRow {
  scientistId: number;
  fullName: string;
  titleDisplay: string;
  displayName: string;
  workUnit: string;
  isInternal: boolean;
  independentCount: number;
  primaryCount: number;
  secondaryCount: number;
  coCount: number;
  totalPhdCount: number;
  masterCount: number;
  bachelorCount: number;
  hoursIndependentBachelor: number;
  hoursIndependentMaster: number;
  hoursPrimaryBachelor: number;
  hoursPrimaryMaster: number;
  hoursSecondaryBachelor: number;
  hoursSecondaryMaster: number;
  hoursCo: number;
  totalHours: number;
  inTermCount: number;
  overdueCount: number;
  missingCategoryCount: number;
  details: SupervisorPhdDetailRow[];
}

export interface SupervisorStatsTotals {
  supervisorCount: number;
  independentCount: number;
  primaryCount: number;
  secondaryCount: number;
  coCount: number;
  totalPhdCount: number;
  masterCount: number;
  bachelorCount: number;
  hoursIndependentBachelor: number;
  hoursIndependentMaster: number;
  hoursPrimaryBachelor: number;
  hoursPrimaryMaster: number;
  hoursSecondaryBachelor: number;
  hoursSecondaryMaster: number;
  hoursCo: number;
  totalHours: number;
  inTermCount: number;
  overdueCount: number;
  missingCategoryCount: number;
  missingDeadlineCount: number;
}

export interface SupervisorStatsResult {
  options: Required<SupervisorStatsOptions>;
  rows: SupervisorStatsRow[];
  totals: SupervisorStatsTotals;
  details: SupervisorPhdDetailRow[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function classifyAdmissionTrack(raw: string | null | undefined): {
  track: AdmissionTrack;
  missing: boolean;
} {
  const s = String(raw || '').trim();
  if (!s) return { track: 'master', missing: true };
  if (/cử\s*nhân|cu\s*nhan|đại\s*học|dai\s*hoc|kỹ\s*sư|ky\s*su|bachelor/i.test(s)) {
    return { track: 'bachelor', missing: false };
  }
  return { track: 'master', missing: false };
}

function addMonthsIso(iso: string, months: number): string | null {
  const trimmed = String(iso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const d = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function resolveEffectiveDeadline(
  phd: { standard_deadline?: string | null; training_start_date?: string | null },
  track: AdmissionTrack
): string | null {
  const std = String(phd.standard_deadline || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(std)) return std;
  const start = String(phd.training_start_date || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    return addMonthsIso(start, track === 'bachelor' ? 48 : 36);
  }
  return null;
}

export function computeSupervisorStats(
  supervisionRows: Array<{
    scientist_id: number;
    scientist_full_name: string;
    academic_rank?: string | null;
    academic_degree?: string | null;
    title_display?: string | null;
    work_unit?: string | null;
    is_internal?: number | boolean | null;
    role: SupervisionRole;
    phd_id: number;
    phd_code: string;
    phd_full_name: string;
    cohort?: string | null;
    faculty_name?: string | null;
    admission_category?: string | null;
    study_status?: string | null;
    is_completed?: number | boolean | null;
    standard_deadline?: string | null;
    training_start_date?: string | null;
  }>,
  rawOptions: SupervisorStatsOptions = {}
): SupervisorStatsResult {
  const options: Required<SupervisorStatsOptions> = {
    scope: rawOptions.scope || 'all',
    term: rawOptions.term || 'all',
    period: rawOptions.period || 'year',
    asOfDate:
      rawOptions.asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(rawOptions.asOfDate.trim())
        ? rawOptions.asOfDate.trim()
        : getVietnamTodayIso(),
    includeDefended: Boolean(rawOptions.includeDefended),
    countOverdueHours: Boolean(rawOptions.countOverdueHours),
  };

  const allowedStatuses = new Set<string>(['studying', 'extended', 'ready_defense']);
  if (options.includeDefended) allowedStatuses.add('defended');

  const rateTable = SUPERVISOR_HOURS_RATES[options.period];
  const byScientist = new Map<number, SupervisorStatsRow>();
  const allDetails: SupervisorPhdDetailRow[] = [];
  let missingDeadlineCount = 0;

  for (const r of supervisionRows) {
    if (Number(r.is_completed || 0) === 1) continue;
    const status = String(r.study_status || 'studying') as StudyStatus;
    if (!allowedStatuses.has(status)) continue;

    const isInternal = Boolean(Number(r.is_internal || 0));
    if (options.scope === 'internal' && !isInternal) continue;
    if (options.scope === 'external' && isInternal) continue;

    const { track, missing: admissionMissing } = classifyAdmissionTrack(r.admission_category);
    const deadlineDate = resolveEffectiveDeadline(r, track);
    let termStatus: 'in_term' | 'overdue' | 'unknown' = 'unknown';
    if (!deadlineDate) {
      missingDeadlineCount++;
    } else {
      termStatus = deadlineDate >= options.asOfDate ? 'in_term' : 'overdue';
    }

    if (options.term === 'in_term' && termStatus !== 'in_term') continue;
    if (options.term === 'overdue' && termStatus !== 'overdue') continue;

    const role: SupervisionRole =
      r.role === 'independent' || r.role === 'primary' || r.role === 'secondary' || r.role === 'co'
        ? r.role
        : 'secondary';

    const baseRate = rateTable[track][role];
    const hours = termStatus === 'overdue' && !options.countOverdueHours ? 0 : baseRate;

    const sid = Number(r.scientist_id);
    const titleDisplay = r.title_display || formatTitleDisplay(r.academic_rank, r.academic_degree);
    const displayName = `${titleDisplay} ${r.scientist_full_name}`.trim();

    if (!byScientist.has(sid)) {
      byScientist.set(sid, {
        scientistId: sid,
        fullName: r.scientist_full_name,
        titleDisplay,
        displayName,
        workUnit: String(r.work_unit || '').trim(),
        isInternal,
        independentCount: 0,
        primaryCount: 0,
        secondaryCount: 0,
        coCount: 0,
        totalPhdCount: 0,
        masterCount: 0,
        bachelorCount: 0,
        hoursIndependentBachelor: 0,
        hoursIndependentMaster: 0,
        hoursPrimaryBachelor: 0,
        hoursPrimaryMaster: 0,
        hoursSecondaryBachelor: 0,
        hoursSecondaryMaster: 0,
        hoursCo: 0,
        totalHours: 0,
        inTermCount: 0,
        overdueCount: 0,
        missingCategoryCount: 0,
        details: [],
      });
    }

    const row = byScientist.get(sid)!;
    if (role === 'independent') {
      row.independentCount += 1;
      if (track === 'bachelor') row.hoursIndependentBachelor = round2(row.hoursIndependentBachelor + hours);
      else row.hoursIndependentMaster = round2(row.hoursIndependentMaster + hours);
    } else if (role === 'primary') {
      row.primaryCount += 1;
      if (track === 'bachelor') row.hoursPrimaryBachelor = round2(row.hoursPrimaryBachelor + hours);
      else row.hoursPrimaryMaster = round2(row.hoursPrimaryMaster + hours);
    } else if (role === 'secondary') {
      row.secondaryCount += 1;
      if (track === 'bachelor') row.hoursSecondaryBachelor = round2(row.hoursSecondaryBachelor + hours);
      else row.hoursSecondaryMaster = round2(row.hoursSecondaryMaster + hours);
    } else {
      row.coCount += 1;
      row.hoursCo = round2(row.hoursCo + hours);
    }

    row.totalPhdCount += 1;
    if (track === 'bachelor') row.bachelorCount += 1;
    else row.masterCount += 1;

    if (termStatus === 'in_term') row.inTermCount += 1;
    else if (termStatus === 'overdue') row.overdueCount += 1;
    if (admissionMissing) row.missingCategoryCount += 1;

    row.totalHours = round2(
      row.hoursIndependentBachelor +
        row.hoursIndependentMaster +
        row.hoursPrimaryBachelor +
        row.hoursPrimaryMaster +
        row.hoursSecondaryBachelor +
        row.hoursSecondaryMaster +
        row.hoursCo
    );

    const detail: SupervisorPhdDetailRow = {
      scientistId: sid,
      scientistName: displayName,
      workUnit: row.workUnit,
      isInternal,
      phdId: Number(r.phd_id),
      phdCode: r.phd_code,
      phdName: r.phd_full_name,
      cohort: String(r.cohort || ''),
      facultyName: String(r.faculty_name || ''),
      studyStatus: status,
      admissionCategory: String(r.admission_category || '').trim() || 'Từ Thạc sĩ (mặc định)',
      admissionTrack: track,
      admissionMissing,
      role,
      standardDeadline: deadlineDate,
      termStatus,
      hours,
    };
    row.details.push(detail);
    allDetails.push(detail);
  }

  const rows = Array.from(byScientist.values()).sort((a, b) => {
    if (b.totalHours !== a.totalHours) return b.totalHours - a.totalHours;
    if (b.totalPhdCount !== a.totalPhdCount) return b.totalPhdCount - a.totalPhdCount;
    return a.fullName.localeCompare(b.fullName, 'vi');
  });

  const totals: SupervisorStatsTotals = {
    supervisorCount: rows.length,
    independentCount: 0,
    primaryCount: 0,
    secondaryCount: 0,
    coCount: 0,
    totalPhdCount: 0,
    masterCount: 0,
    bachelorCount: 0,
    hoursIndependentBachelor: 0,
    hoursIndependentMaster: 0,
    hoursPrimaryBachelor: 0,
    hoursPrimaryMaster: 0,
    hoursSecondaryBachelor: 0,
    hoursSecondaryMaster: 0,
    hoursCo: 0,
    totalHours: 0,
    inTermCount: 0,
    overdueCount: 0,
    missingCategoryCount: 0,
    missingDeadlineCount,
  };

  for (const r of rows) {
    totals.independentCount += r.independentCount;
    totals.primaryCount += r.primaryCount;
    totals.secondaryCount += r.secondaryCount;
    totals.coCount += r.coCount;
    totals.totalPhdCount += r.totalPhdCount;
    totals.masterCount += r.masterCount;
    totals.bachelorCount += r.bachelorCount;
    totals.hoursIndependentBachelor = round2(totals.hoursIndependentBachelor + r.hoursIndependentBachelor);
    totals.hoursIndependentMaster = round2(totals.hoursIndependentMaster + r.hoursIndependentMaster);
    totals.hoursPrimaryBachelor = round2(totals.hoursPrimaryBachelor + r.hoursPrimaryBachelor);
    totals.hoursPrimaryMaster = round2(totals.hoursPrimaryMaster + r.hoursPrimaryMaster);
    totals.hoursSecondaryBachelor = round2(totals.hoursSecondaryBachelor + r.hoursSecondaryBachelor);
    totals.hoursSecondaryMaster = round2(totals.hoursSecondaryMaster + r.hoursSecondaryMaster);
    totals.hoursCo = round2(totals.hoursCo + r.hoursCo);
    totals.totalHours = round2(totals.totalHours + r.totalHours);
    totals.inTermCount += r.inTermCount;
    totals.overdueCount += r.overdueCount;
    totals.missingCategoryCount += r.missingCategoryCount;
  }

  return { options, rows, totals, details: allDetails };
}

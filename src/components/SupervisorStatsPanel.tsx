import { AlertTriangle, Calendar, Download, ExternalLink, FileSpreadsheet, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getVietnamTodayIso, STUDY_STATUS_LABELS, SUPERVISION_ROLE_LABELS } from '../../shared/regulation3638';
import {
  SUPERVISOR_HOURS_RATES,
  type SupervisorHoursPeriod,
  type SupervisorScopeFilter,
  type SupervisorStatsResult,
  type SupervisorStatsRow,
  type SupervisorTermFilter,
} from '../../shared/supervisorStats';
import { matchesVietnameseQuery } from '../../shared/text';
import { apiFetch, downloadBlob } from '../shared/api';
import { formatDateVN } from '../shared/format';
import { Button, Drawer, MetricStrip, Panel, SegmentedControl, Skeleton, Tag } from '../shared/ui';

function fmtHours(n: number): string {
  if (!n) return '0';
  return Number.isInteger(n)
    ? n.toLocaleString('vi-VN')
    : n.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function fmtInt(n: number): string {
  return n.toLocaleString('vi-VN');
}

export function SupervisorStatsPanel() {
  const navigate = useNavigate();

  const [scope, setScope] = useState<SupervisorScopeFilter>('all');
  const [term, setTerm] = useState<SupervisorTermFilter>('all');
  const [period, setPeriod] = useState<SupervisorHoursPeriod>('year');
  const [asOfDate, setAsOfDate] = useState<string>(() => getVietnamTodayIso());
  const [includeDefended, setIncludeDefended] = useState(false);
  const [countOverdueHours, setCountOverdueHours] = useState(false);
  const [search, setSearch] = useState('');

  const [data, setData] = useState<SupervisorStatsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportingMode, setExportingMode] = useState<'filtered' | 'full_pack' | null>(null);
  const [selectedRow, setSelectedRow] = useState<SupervisorStatsRow | null>(null);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('scope', scope);
    p.set('term', term);
    p.set('period', period);
    if (asOfDate) p.set('asOfDate', asOfDate);
    if (includeDefended) p.set('includeDefended', 'true');
    if (countOverdueHours) p.set('countOverdueHours', 'true');
    return p.toString();
  }, [scope, term, period, asOfDate, includeDefended, countOverdueHours]);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<SupervisorStatsResult>(`/api/reports/supervisor-stats?${queryParams}`);
      setData(res);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể tải thống kê Cán bộ hướng dẫn.');
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const visibleRows = useMemo(() => {
    const rows = data?.rows || [];
    if (!search.trim()) return rows;
    return rows.filter((r) =>
      matchesVietnameseQuery(search, [
        r.displayName,
        r.fullName,
        r.workUnit,
        ...r.details.map((d) => `${d.phdCode} ${d.phdName}`),
      ])
    );
  }, [data, search]);

  const displayTotals = useMemo(() => {
    const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
    const acc = {
      supervisorCount: visibleRows.length,
      independentCount: 0,
      primaryCount: 0,
      secondaryCount: 0,
      totalPhdCount: 0,
      masterCount: 0,
      bachelorCount: 0,
      hoursIndependentBachelor: 0,
      hoursIndependentMaster: 0,
      hoursPrimaryBachelor: 0,
      hoursPrimaryMaster: 0,
      hoursSecondaryBachelor: 0,
      hoursSecondaryMaster: 0,
      totalHours: 0,
      inTermCount: 0,
      overdueCount: 0,
    };
    for (const r of visibleRows) {
      acc.independentCount += r.independentCount;
      acc.primaryCount += r.primaryCount;
      acc.secondaryCount += r.secondaryCount;
      acc.totalPhdCount += r.totalPhdCount;
      acc.masterCount += r.masterCount;
      acc.bachelorCount += r.bachelorCount;
      acc.hoursIndependentBachelor = round2(acc.hoursIndependentBachelor + r.hoursIndependentBachelor);
      acc.hoursIndependentMaster = round2(acc.hoursIndependentMaster + r.hoursIndependentMaster);
      acc.hoursPrimaryBachelor = round2(acc.hoursPrimaryBachelor + r.hoursPrimaryBachelor);
      acc.hoursPrimaryMaster = round2(acc.hoursPrimaryMaster + r.hoursPrimaryMaster);
      acc.hoursSecondaryBachelor = round2(acc.hoursSecondaryBachelor + r.hoursSecondaryBachelor);
      acc.hoursSecondaryMaster = round2(acc.hoursSecondaryMaster + r.hoursSecondaryMaster);
      acc.totalHours = round2(acc.totalHours + r.totalHours);
      acc.inTermCount += r.inTermCount;
      acc.overdueCount += r.overdueCount;
    }
    return acc;
  }, [visibleRows]);

  const handleExport = async (mode: 'filtered' | 'full_pack') => {
    setExportingMode(mode);
    try {
      const dateTag = asOfDate || getVietnamTodayIso();
      const scopeTag = scope === 'internal' ? 'TrongUET' : scope === 'external' ? 'NgoaiUET' : 'TatCa';
      const termTag = term === 'in_term' ? 'TrongHan' : term === 'overdue' ? 'QuaHan' : 'TatCaHan';
      const periodTag = period === 'semester' ? 'HocKy' : 'NamHoc';
      const filename =
        mode === 'full_pack'
          ? `UET_ThongKe_CBHD_DayDu_5Sheet_${dateTag}.xlsx`
          : `UET_ThongKe_CBHD_${scopeTag}_${termTag}_${periodTag}_${dateTag}.xlsx`;

      await downloadBlob(`/api/excel/export/supervisor-stats?mode=${mode}&${queryParams}`, filename);
      toast.success(`Đã xuất file ${filename}`);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể xuất file Excel thống kê CBHD.');
    } finally {
      setExportingMode(null);
    }
  };

  const activeRates = SUPERVISOR_HOURS_RATES[period];
  const rateUnit = period === 'semester' ? 'g/HK' : 'g/năm';
  const scopeHeading =
    scope === 'internal'
      ? 'CBHD trong Trường ĐH Công nghệ (UET)'
      : scope === 'external'
        ? 'CBHD ngoài Trường ĐH Công nghệ (UET)'
        : 'Toàn bộ Cán bộ hướng dẫn (Trong & Ngoài UET)';

  const termHeading =
    term === 'in_term' ? 'Trong hạn đào tạo' : term === 'overdue' ? 'Quá hạn đào tạo' : 'Tất cả thời hạn';

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <MetricStrip
        items={[
          {
            label: 'Tổng số CBHD',
            value: loading && !data ? '—' : fmtInt(displayTotals.supervisorCount),
            sub: scope === 'internal' ? 'Trong UET' : scope === 'external' ? 'Ngoài UET' : 'Trong & Ngoài UET',
          },
          {
            label: 'Tổng số lượt NCS',
            value: loading && !data ? '—' : fmtInt(displayTotals.totalPhdCount),
            sub: `${fmtInt(displayTotals.masterCount)} Thạc sĩ · ${fmtInt(displayTotals.bachelorCount)} Cử nhân`,
          },
          {
            label: 'Tổng giờ chuẩn quy đổi',
            value: loading && !data ? '—' : `${fmtHours(displayTotals.totalHours)}g`,
            valueClassName: 'text-[#034ea1]',
            sub: period === 'semester' ? 'Định mức theo Học kỳ' : 'Định mức theo Năm học',
          },
          {
            label: 'Phân loại hạn đào tạo',
            value: loading && !data ? '—' : `${fmtInt(displayTotals.inTermCount)} trong hạn`,
            sub: `${fmtInt(displayTotals.overdueCount)} quá hạn`,
            valueClassName: displayTotals.overdueCount > 0 && term === 'overdue' ? 'text-rose-700' : undefined,
          },
        ]}
      />

      {/* Filter & Export Controls */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 space-y-3">
          {/* Row 1: Primary 3 Segmented Filters + Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl<SupervisorScopeFilter>
                value={scope}
                onChange={setScope}
                items={[
                  { value: 'all', label: 'Tất cả ĐV' },
                  { value: 'internal', label: 'Trong UET' },
                  { value: 'external', label: 'Ngoài UET' },
                ]}
              />
              <SegmentedControl<SupervisorTermFilter>
                value={term}
                onChange={setTerm}
                items={[
                  { value: 'all', label: 'Tất cả hạn' },
                  { value: 'in_term', label: 'Trong hạn' },
                  { value: 'overdue', label: 'Quá hạn' },
                ]}
              />
              <SegmentedControl<SupervisorHoursPeriod>
                value={period}
                onChange={setPeriod}
                items={[
                  { value: 'year', label: 'Năm học' },
                  { value: 'semester', label: 'Học kỳ' },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={exportingMode !== null}
                leadingIcon={<Download size={13} />}
                onClick={() => handleExport('filtered')}
              >
                {exportingMode === 'filtered' ? 'Đang xuất...' : 'Xuất Excel (đang lọc)'}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={exportingMode !== null}
                leadingIcon={<FileSpreadsheet size={13} />}
                onClick={() => handleExport('full_pack')}
              >
                {exportingMode === 'full_pack' ? 'Đang xuất...' : 'Xuất Bộ đầy đủ (5 sheet)'}
              </Button>
            </div>
          </div>

          {/* Row 2: Search, As-of Date & Rule Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[210px] max-w-xs">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên CBHD, đơn vị, mã NCS..."
                  className="!pl-8"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Calendar size={13} className="text-slate-500 shrink-0" />
                <span className="whitespace-nowrap">Ngày chốt:</span>
                <input
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="!w-[146px] tabular"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeDefended}
                  onChange={(e) => setIncludeDefended(e.target.checked)}
                  className="rounded border-slate-300 text-[#034ea1] focus:ring-[#034ea1]"
                />
                <span>Gồm Đã bảo vệ LATS</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={countOverdueHours}
                  onChange={(e) => setCountOverdueHours(e.target.checked)}
                  className="rounded border-slate-300 text-[#034ea1] focus:ring-[#034ea1]"
                />
                <span>Vẫn tính giờ cho quá hạn</span>
              </label>
            </div>
          </div>

          {/* Slim Institutional Formula Reference Line */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600 border-t border-slate-100">
            <div>
              <span className="font-medium text-slate-800">{scopeHeading}</span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span>{termHeading}</span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span>
                {countOverdueHours
                  ? 'Đang tính giờ cho cả NCS quá hạn'
                  : 'NCS quá hạn: vẫn đếm lượt, giờ chuẩn = 0'}
              </span>
            </div>
            <div className="tabular text-slate-600">
              Định mức ThS: <strong className="text-slate-800">{activeRates.master.independent}/{activeRates.master.primary}/{activeRates.master.secondary}</strong>
              {' · '}
              Cử nhân: <strong className="text-slate-800">{fmtHours(activeRates.bachelor.independent)}/{fmtHours(activeRates.bachelor.primary)}/{fmtHours(activeRates.bachelor.secondary)}</strong> ({rateUnit})
            </div>
          </div>
        </div>

        {/* Data Hygiene Warning (only shown when records lack admission_category or deadline) */}
        {data && (data.totals.missingCategoryCount > 0 || data.totals.missingDeadlineCount > 0) && (
          <div className="px-4 sm:px-5 py-2 border-b border-amber-200/80 bg-amber-50/60 text-xs text-amber-900 flex flex-wrap items-center gap-2">
            <AlertTriangle size={13} className="text-amber-700 shrink-0" />
            <span>
              Dữ liệu cần rà soát:{' '}
              {data.totals.missingCategoryCount > 0 && (
                <span>
                  <strong>{data.totals.missingCategoryCount}</strong> lượt NCS chưa khai báo đối tượng đầu vào (tạm tính Từ Thạc sĩ)
                </span>
              )}
              {data.totals.missingCategoryCount > 0 && data.totals.missingDeadlineCount > 0 && '; '}
              {data.totals.missingDeadlineCount > 0 && (
                <span>
                  <strong>{data.totals.missingDeadlineCount}</strong> lượt NCS chưa có ngày hạn đào tạo chuẩn
                </span>
              )}
              . Bấm vào từng dòng CBHD để đối soát chi tiết.
            </span>
          </div>
        )}

        {/* 16-Column 2-Tier Merged Table (mirrors UET administrative Excel form) */}
        <div className="overflow-x-auto">
          {loading && !data ? (
            <div className="p-5 space-y-2.5">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-slate-500">
              Không tìm thấy Cán bộ hướng dẫn phù hợp với bộ lọc hiện tại.
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                  <th rowSpan={2} className="px-2.5 py-2 font-semibold text-center border-r border-slate-200 w-10">
                    STT
                  </th>
                  <th rowSpan={2} className="px-3 py-2 font-semibold text-left border-r border-slate-200 min-w-[200px]">
                    Họ và tên Cán bộ hướng dẫn
                  </th>
                  <th rowSpan={2} className="px-3 py-2 font-semibold text-left border-r border-slate-200 min-w-[180px]">
                    Đơn vị công tác
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Số NCS CBHD độc lập
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Số NCS CBHD chính
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Số NCS CBHD phụ
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Tổng số lượt NCS
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Trong đó: Từ Thạc sĩ
                  </th>
                  <th rowSpan={2} className="px-2 py-2 font-semibold text-center border-r border-slate-200 w-16 leading-tight">
                    Trong đó: Từ cử nhân
                  </th>
                  <th colSpan={2} className="px-2 py-1.5 font-semibold text-center border-r border-b border-slate-200 bg-slate-100">
                    Giờ chuẩn CBHD độc lập
                  </th>
                  <th colSpan={2} className="px-2 py-1.5 font-semibold text-center border-r border-b border-slate-200 bg-slate-100">
                    Giờ chuẩn CBHD chính
                  </th>
                  <th colSpan={2} className="px-2 py-1.5 font-semibold text-center border-r border-b border-slate-200 bg-slate-100">
                    Giờ chuẩn CBHD phụ
                  </th>
                  <th rowSpan={2} className="px-2.5 py-2 font-semibold text-center w-24 leading-tight">
                    Tổng giờ chuẩn quy đổi
                  </th>
                </tr>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ cử nhân</th>
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ Thạc sĩ</th>
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ cử nhân</th>
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ Thạc sĩ</th>
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ cử nhân</th>
                  <th className="px-2 py-1.5 font-medium text-center border-r border-slate-200 whitespace-nowrap">Từ Thạc sĩ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.map((row, idx) => (
                  <tr
                    key={row.scientistId}
                    onClick={() => setSelectedRow(row)}
                    className="hover:bg-[#eff5fc]/60 cursor-pointer transition-colors"
                  >
                    <td className="px-2.5 py-2 text-center tabular text-slate-500 border-r border-slate-100">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-100">
                      <div className="font-medium text-slate-900">{row.displayName}</div>
                      {(row.overdueCount > 0 || row.coCount > 0) && (
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular flex flex-wrap items-center gap-x-2">
                          {row.overdueCount > 0 && (
                            <span>
                              {row.inTermCount} trong hạn · <span className="text-rose-700 font-medium">{row.overdueCount} quá hạn</span>
                            </span>
                          )}
                          {row.coCount > 0 && (
                            <span>Gồm {row.coCount} Đồng HD ({fmtHours(row.hoursCo)}g)</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 border-r border-slate-100">
                      <div className="line-clamp-2">{row.workUnit || '—'}</div>
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.independentCount ? 'text-slate-900 font-medium' : 'text-slate-500'}`}>
                      {row.independentCount}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.primaryCount ? 'text-slate-900 font-medium' : 'text-slate-500'}`}>
                      {row.primaryCount}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.secondaryCount ? 'text-slate-900 font-medium' : 'text-slate-500'}`}>
                      {row.secondaryCount}
                    </td>
                    <td className="px-2 py-2 text-right tabular font-semibold text-slate-900 border-r border-slate-100 bg-slate-50/40">
                      {row.totalPhdCount}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.masterCount ? 'text-slate-800' : 'text-slate-500'}`}>
                      {row.masterCount}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.bachelorCount ? 'text-slate-800' : 'text-slate-500'}`}>
                      {row.bachelorCount}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursIndependentBachelor ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursIndependentBachelor)}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursIndependentMaster ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursIndependentMaster)}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursPrimaryBachelor ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursPrimaryBachelor)}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursPrimaryMaster ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursPrimaryMaster)}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursSecondaryBachelor ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursSecondaryBachelor)}
                    </td>
                    <td className={`px-2 py-2 text-right tabular border-r border-slate-100 ${row.hoursSecondaryMaster ? 'text-slate-800' : 'text-slate-500'}`}>
                      {fmtHours(row.hoursSecondaryMaster)}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular font-semibold text-[#034ea1] bg-slate-50/40">
                      {fmtHours(row.totalHours)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100/90 border-t-2 border-slate-300 font-semibold text-slate-900">
                  <td colSpan={3} className="px-3 py-2.5 text-center border-r border-slate-200">
                    TỔNG CỘNG ({fmtInt(displayTotals.supervisorCount)} CBHD)
                  </td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.independentCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.primaryCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.secondaryCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.totalPhdCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.masterCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtInt(displayTotals.bachelorCount)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursIndependentBachelor)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursIndependentMaster)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursPrimaryBachelor)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursPrimaryMaster)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursSecondaryBachelor)}</td>
                  <td className="px-2 py-2.5 text-right tabular border-r border-slate-200">{fmtHours(displayTotals.hoursSecondaryMaster)}</td>
                  <td className="px-2.5 py-2.5 text-right tabular text-[#034ea1]">{fmtHours(displayTotals.totalHours)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </Panel>

      {/* CBHD Audit Detail Drawer */}
      <Drawer
        open={Boolean(selectedRow)}
        onOpenChange={(open) => {
          if (!open) setSelectedRow(null);
        }}
        title={selectedRow?.displayName || 'Chi tiết CBHD'}
        subtitle={selectedRow?.workUnit || 'Chưa cập nhật đơn vị công tác'}
      >
        {selectedRow && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone={selectedRow.isInternal ? 'info' : 'neutral'}>
                {selectedRow.isInternal ? 'Trong UET' : 'Ngoài UET'}
              </Tag>
              <Tag tone="neutral">{selectedRow.totalPhdCount} lượt NCS</Tag>
              <Tag tone="success">{fmtHours(selectedRow.totalHours)} giờ chuẩn ({period === 'semester' ? 'Học kỳ' : 'Năm học'})</Tag>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50/70">
                <div className="text-slate-500">CBHD độc lập</div>
                <div className="mt-0.5 font-semibold text-slate-900 tabular">
                  {selectedRow.independentCount} NCS · {fmtHours(selectedRow.hoursIndependentMaster + selectedRow.hoursIndependentBachelor)}g
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50/70">
                <div className="text-slate-500">CBHD chính</div>
                <div className="mt-0.5 font-semibold text-slate-900 tabular">
                  {selectedRow.primaryCount} NCS · {fmtHours(selectedRow.hoursPrimaryMaster + selectedRow.hoursPrimaryBachelor)}g
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50/70">
                <div className="text-slate-500">CBHD phụ</div>
                <div className="mt-0.5 font-semibold text-slate-900 tabular">
                  {selectedRow.secondaryCount} NCS · {fmtHours(selectedRow.hoursSecondaryMaster + selectedRow.hoursSecondaryBachelor)}g
                </div>
              </div>
            </div>
            {selectedRow.coCount > 0 && (
              <div className="px-3 py-2 rounded-md border border-slate-200 bg-slate-50/70 text-xs text-slate-700 tabular">
                Đồng hướng dẫn: <strong className="text-slate-900">{selectedRow.coCount} NCS · {fmtHours(selectedRow.hoursCo)}g</strong>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Danh sách NCS thuộc bộ lọc hiện tại ({selectedRow.details.length})
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-md overflow-hidden">
                {selectedRow.details.map((d) => (
                  <div key={`${d.phdId}-${d.role}`} className="px-3.5 py-2.5 flex items-start justify-between gap-3 bg-white hover:bg-slate-50/70">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="mono text-xs font-semibold text-[#034ea1]">{d.phdCode}</span>
                        <span className="text-xs font-medium text-slate-900">{d.phdName}</span>
                        {d.cohort && <span className="text-[11px] text-slate-500">({d.cohort})</span>}
                      </div>
                      <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{SUPERVISION_ROLE_LABELS[d.role] || d.role}</span>
                        <span>·</span>
                        <span className={d.admissionMissing ? 'text-amber-800 font-medium' : ''}>
                          {d.admissionCategory}
                        </span>
                        <span>·</span>
                        <span>{STUDY_STATUS_LABELS[d.studyStatus] || d.studyStatus}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 tabular">
                        Hạn chuẩn: <strong className="text-slate-800">{formatDateVN(d.standardDeadline)}</strong>
                        {' · '}
                        {d.termStatus === 'in_term' ? (
                          <span className="text-emerald-700 font-semibold">Trong hạn</span>
                        ) : d.termStatus === 'overdue' ? (
                          <span className="text-rose-700 font-semibold">Quá hạn</span>
                        ) : (
                          <span className="text-amber-700 font-semibold">Chưa có hạn</span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="tabular text-xs font-semibold text-[#034ea1]">
                        {fmtHours(d.hours)}g
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRow(null);
                          navigate(`/ncs/${d.phdId}`);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-[#034ea1] cursor-pointer"
                      >
                        <span>Hồ sơ</span>
                        <ExternalLink size={11} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

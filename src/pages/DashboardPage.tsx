import { ArrowUpRight, Download, Edit3, Lock, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser } from '../../shared/types';
import { QuickStatusModal, type QuickStatusTarget } from '../components/QuickStatusModal';
import { apiFetch, downloadBlob, getCachedApi } from '../shared/api';
import { formatDateVN } from '../shared/format';
import { Button, MetricStrip, PageTop, Panel, SegmentedControl, Skeleton } from '../shared/ui';

type AlertFilter = 'upcoming' | 'overdue' | 'ir_due';

export function DashboardPage({ user }: { user: AuthUser }) {
  const navigate = useNavigate();
  const isStaff = user.role === 'admin' || user.role === 'staff';
  const initialCached = getCachedApi<any>('/api/dashboard/summary');
  const [data, setData] = useState<any>(initialCached);
  const [loading, setLoading] = useState(!initialCached);
  const [alertTab, setAlertTab] = useState<AlertFilter>('upcoming');
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [showAllFaculties, setShowAllFaculties] = useState(false);
  const [quickTarget, setQuickTarget] = useState<QuickStatusTarget | null>(null);

  const loadSummary = useCallback((signal?: AbortSignal) => {
    const cached = getCachedApi<any>('/api/dashboard/summary');
    if (!cached) setLoading(true);
    return apiFetch('/api/dashboard/summary', { signal })
      .then((res) => {
        setData(res);
        const list = (res?.deadlineAlerts || []) as any[];
        const hasUpcoming = list.some((a) => a.level === 'urgent' || a.level === 'warning');
        if (!hasUpcoming && list.some((a) => a.level === 'overdue')) {
          setAlertTab('overdue');
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') toast.error(err.message);
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSummary(controller.signal);
    return () => controller.abort();
  }, [loadSummary]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-7 w-36" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-28" />
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="px-5 py-4 space-y-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-7 w-20" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Panel className="lg:col-span-8 p-5 space-y-3">
            <Skeleton className="h-5 w-40" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </Panel>
          <Panel className="lg:col-span-4 p-5 space-y-3">
            <Skeleton className="h-5 w-32" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </Panel>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
        Không tải được tổng quan.
      </div>
    );
  }

  const k = data.kpis;
  const allFaculties = [...((data.byFaculty || []) as any[])].sort(
    (a, b) => Number(b.total || 0) - Number(a.total || 0) || Number(b.studying || 0) - Number(a.studying || 0)
  );
  const nonEmptyFaculties = allFaculties.filter((f) => Number(f.total || 0) > 0);
  const visibleFaculties = showAllFaculties || nonEmptyFaculties.length === 0 ? allFaculties : nonEmptyFaculties;

  const allAlerts = (data.deadlineAlerts || []) as any[];
  const upcomingAlerts = allAlerts.filter((a) => a.level === 'urgent' || a.level === 'warning');
  const overdueAlerts = allAlerts.filter((a) => a.level === 'overdue');
  const irAlerts = allAlerts.filter((a) => a.kind === 'ir_due');
  const filteredAlerts =
    alertTab === 'upcoming' ? upcomingAlerts : alertTab === 'overdue' ? overdueAlerts : irAlerts;
  const visibleAlerts = showAllAlerts ? filteredAlerts : filteredAlerts.slice(0, 8);

  return (
    <div className="space-y-5">
      <PageTop
        title="Tổng quan"
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<Download size={14} />}
              onClick={async () => {
                try {
                  await downloadBlob('/api/excel/export/supervisor-quota', 'UET_Quota_CBHD.xlsx');
                  toast.success('Đã xuất bảng Quota CBHD.');
                } catch (e: any) {
                  toast.error(e.message);
                }
              }}
            >
              Xuất Quota
            </Button>
            <Button variant="primary" leadingIcon={<Plus size={14} />} onClick={() => navigate('/ncs?create=1')}>
              Thêm NCS
            </Button>
          </>
        }
      />

      {/* Unified Continuous KPI Metric Strip (replaces 4 generic separate SaaS boxes) */}
      <MetricStrip
        items={[
          {
            label: 'NCS đang học',
            value: Number(k.activePhds || 0).toLocaleString('vi-VN'),
            sub: `/ ${Number(k.totalPhds || 0).toLocaleString('vi-VN')} hồ sơ`,
            onClick: () => navigate('/ncs'),
          },
          {
            label: 'Đạt công bố 3638',
            value: Number(k.pubMetCount || 0).toLocaleString('vi-VN'),
            sub: 'hồ sơ',
            valueClassName: Number(k.pubMetCount || 0) > 0 ? 'text-emerald-700' : 'text-slate-900',
            onClick: () => navigate('/ncs?pubStatus=met'),
          },
          {
            label: 'Cần chú ý thời hạn',
            value: Number(k.urgentDeadlineCount || 0).toLocaleString('vi-VN'),
            sub: 'quá hạn & ≤ 30 ngày',
            valueClassName: Number(k.urgentDeadlineCount || 0) > 0 ? 'text-rose-700' : 'text-slate-900',
            onClick: () => navigate('/ncs?deadlineAlert=urgent'),
          },
          {
            label: 'Tổng giờ chuẩn CBHD',
            value: `${Number(k.totalStandardHours || 0).toLocaleString('vi-VN')}g`,
            sub: `${Number(k.totalSupervisors || 0).toLocaleString('vi-VN')} CBHD`,
            valueClassName: 'text-[#034ea1]',
            onClick: () => navigate('/scientists?tab=supervisor'),
          },
        ]}
      />

      {/* Balanced 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 8 Cols: Actionable Deadlines (clean typography, zero badge wall) */}
        <Panel className="lg:col-span-8 overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-base font-semibold text-slate-900">Theo dõi thời hạn</h2>
              <SegmentedControl<AlertFilter>
                value={alertTab}
                onChange={(v) => {
                  setAlertTab(v);
                  setShowAllAlerts(false);
                }}
                items={[
                  { value: 'upcoming', label: 'Sắp đến hạn', count: upcomingAlerts.length },
                  { value: 'overdue', label: 'Quá hạn', count: overdueAlerts.length },
                  {
                    value: 'ir_due',
                    label: 'PBĐL',
                    count: irAlerts.length,
                    icon: <Lock size={11} className="text-amber-700" />,
                  },
                ]}
              />
            </div>
            <Link
              to="/notifications"
              className="text-xs font-medium text-[#034ea1] hover:underline inline-flex items-center gap-1"
            >
              Nhắc hạn <ArrowUpRight size={13} />
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="uet-table">
              <thead>
                <tr>
                  <th className="px-4 sm:px-5 py-2.5">Nghiên cứu sinh</th>
                  <th className="hidden sm:table-cell px-3 py-2.5">Mốc hạn</th>
                  <th className="px-3 py-2.5">Ngày hạn</th>
                  <th className="px-3 py-2.5 text-right">Trạng thái</th>
                  {isStaff && <th className="px-3 sm:px-4 py-2.5 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {visibleAlerts.length === 0 ? (
                  <tr>
                    <td colSpan={isStaff ? 5 : 4} className="px-5 py-10 text-center text-xs text-slate-500">
                      Không có hồ sơ trong nhóm này.
                    </td>
                  </tr>
                ) : (
                  visibleAlerts.map((a, i) => (
                    <tr
                      key={`${a.phdId}-${a.kind}-${i}`}
                      onClick={() => navigate(`/ncs/${a.phdId}`)}
                      className="cursor-pointer"
                    >
                      <td className="px-4 sm:px-5 py-2.5">
                        <div className="font-medium text-slate-900">{a.fullName}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          <span className="mono">{a.phdCode}</span>
                          {a.facultyName ? ` · ${a.facultyName}` : ''}
                          <span className="sm:hidden"> · {a.kindLabel}</span>
                        </div>
                      </td>
                      <td className="hidden sm:table-cell px-3 py-2.5 text-xs">
                        {a.kind === 'ir_due' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                            <Lock size={11} /> {a.kindLabel}
                          </span>
                        ) : (
                          <span className="text-slate-600">{a.kindLabel}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 mono text-xs text-slate-700 whitespace-nowrap">
                        {formatDateVN(a.date)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span
                          className={`tabular text-xs font-semibold ${
                            a.level === 'overdue'
                              ? 'text-rose-700'
                              : a.level === 'urgent'
                                ? 'text-amber-700'
                                : 'text-[#034ea1]'
                          }`}
                        >
                          {a.label}
                        </span>
                      </td>
                      {isStaff && (
                        <td className="px-3 sm:px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setQuickTarget({
                                id: Number(a.phdId),
                                phd_code: a.phdCode,
                                full_name: a.fullName,
                                study_status: a.studyStatus || 'studying',
                                defense_date: a.defenseDate || '',
                                graduation_year: a.graduationYear ?? null,
                                degree_award_decision_no: a.degreeAwardDecisionNo || '',
                                diploma_signed_date: a.diplomaSignedDate || '',
                                standard_deadline: a.standardDeadline || '',
                                study_status_detail: a.studyStatusDetail || '',
                                revision: a.revision,
                              });
                            }}
                            className="h-7 px-2 rounded border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
                            title="Cập nhật nhanh trạng thái NCS"
                            aria-label={`Cập nhật trạng thái ${a.fullName}`}
                          >
                            <Edit3 size={11} className="text-[#034ea1]" />
                            <span className="hidden md:inline">Cập nhật</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredAlerts.length > 8 && (
            <div className="px-4 sm:px-5 py-2.5 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between text-xs">
              <span className="text-slate-500 tabular">
                Đang hiển thị {visibleAlerts.length} / {filteredAlerts.length} mốc hạn
              </span>
              <button
                type="button"
                onClick={() => setShowAllAlerts((v) => !v)}
                className="font-medium text-[#034ea1] hover:underline cursor-pointer"
              >
                {showAllAlerts ? 'Thu gọn' : `Xem toàn bộ (${filteredAlerts.length})`}
              </button>
            </div>
          )}
        </Panel>

        {/* Right 4 Cols: Clean Institutional 3-Column Faculty Table (zero AI progress bars) + Quota Alerts */}
        <div className="lg:col-span-4 space-y-5">
          <Panel className="overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900">Theo Khoa / Viện</h2>
              {allFaculties.length > nonEmptyFaculties.length && nonEmptyFaculties.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllFaculties((v) => !v)}
                  className="text-xs font-medium text-[#034ea1] hover:underline cursor-pointer"
                >
                  {showAllFaculties ? 'Thu gọn' : `Tất cả (${allFaculties.length})`}
                </button>
              )}
            </div>
            <table className="uet-table">
              <thead>
                <tr>
                  <th className="px-4 sm:px-5 py-2.5">Đơn vị</th>
                  <th className="px-3 py-2.5 text-right">Đang học</th>
                  <th className="px-4 sm:px-5 py-2.5 text-right">Tổng</th>
                </tr>
              </thead>
              <tbody>
                {visibleFaculties.map((f) => (
                  <tr
                    key={f.facultyId}
                    onClick={() => navigate(`/ncs?facultyId=${f.facultyId}`)}
                    className="cursor-pointer group"
                  >
                    <td className="px-4 sm:px-5 py-2.5 text-xs font-medium text-slate-800 group-hover:text-[#034ea1]">
                      {f.name}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular text-xs text-slate-600">{f.studying}</td>
                    <td className="px-4 sm:px-5 py-2.5 text-right tabular text-xs font-semibold text-slate-900">
                      {f.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          {(data.quotaAlerts || []).length > 0 && (
            <Panel className="overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900">Cảnh báo Quota CBHD</h2>
                <Link to="/scientists?tab=supervisor" className="text-xs font-medium text-[#034ea1] hover:underline">
                  Danh sách
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {data.quotaAlerts.map((q: any) => (
                  <button
                    key={q.scientistId}
                    type="button"
                    onClick={() => navigate(`/scientists?tab=supervisor&search=${encodeURIComponent(q.fullName)}`)}
                    className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {q.titleDisplay} {q.fullName}
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">{q.workUnit}</div>
                    </div>
                    <span
                      className={`mono text-xs font-semibold shrink-0 ${
                        q.status === 'over_limit' ? 'text-rose-700' : 'text-amber-700'
                      }`}
                    >
                      {q.equivalentLoad} / {q.effectiveQuota}
                    </span>
                  </button>
                ))}
              </div>
            </Panel>
          )}
        </div>
      </div>

      <QuickStatusModal
        open={Boolean(quickTarget)}
        onOpenChange={(o) => !o && setQuickTarget(null)}
        target={quickTarget}
        onUpdated={() => loadSummary()}
      />
    </div>
  );
}

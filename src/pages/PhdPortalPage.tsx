import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Copy,
  FileCheck2,
  FilePlus2,
  Mail,
  Phone,
  UserCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { STUDY_STATUS_LABELS, SUPERVISION_ROLE_LABELS } from '../../shared/regulation3638';
import type { AuthUser, StudyStatus, SupervisionRole } from '../../shared/types';
import { apiFetch } from '../shared/api';
import {
  computePhdLifecycleStage,
  copyValue,
  formatDateVN,
  PHD_LIFECYCLE_STAGES,
} from '../shared/format';
import { Button, PageTop, Panel, StatusDot, Tag, type StatusTone } from '../shared/ui';

function deadlineTone(level?: string): StatusTone {
  if (level === 'overdue') return 'error';
  if (level === 'urgent' || level === 'warning') return 'warning';
  if (level === 'completed' || level === 'safe') return 'success';
  return 'neutral';
}

export function PhdPortalPage({ user: _user }: { user: AuthUser }) {
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/profile/me');
      setData(res);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading) {
    return <div className="py-12 text-center text-xs text-slate-400">Đang tải cổng Nghiên cứu sinh...</div>;
  }

  const phd = data?.phdProfile;
  if (!phd) {
    return (
      <Panel className="p-8 text-center space-y-3">
        <div className="text-sm font-semibold text-slate-900">Tài khoản chưa liên kết hồ sơ Nghiên cứu sinh</div>
        <Button variant="primary" onClick={() => navigate('/profile')}>
          Mở Hồ sơ cá nhân
        </Button>
      </Panel>
    );
  }

  const stageIdx = computePhdLifecycleStage(phd);
  const pubEval = phd.publicationEvaluation;
  const deadlines = phd.deadlines;
  const openCycles = (data.openReportingCycles || []) as any[];
  const pendingCycles = openCycles.filter((c) => Number(c.submitted_count || 0) === 0);
  const comp = data.completeness || { percent: 100, missing: [] };

  // Build actionable checklist items
  const actionItems: Array<{
    id: string;
    tone: StatusTone;
    title: string;
    meta?: string;
    ctaLabel: string;
    onClick: () => void;
  }> = [];

  for (const cycle of pendingCycles) {
    actionItems.push({
      id: `cycle-${cycle.id}`,
      tone: 'warning',
      title: `Nộp ${cycle.title}`,
      meta: cycle.due_date ? `Hạn nộp: ${formatDateVN(cycle.due_date)}` : undefined,
      ctaLabel: 'Nộp báo cáo',
      onClick: () => navigate(`/ncs/${phd.id}`),
    });
  }

  if (pubEval && pubEval.status !== 'met') {
    actionItems.push({
      id: 'pub-3638',
      tone: 'info',
      title: `Tích lũy công bố theo Quy chế 3638 (${pubEval.label})`,
      meta: `Hiện tại: ${pubEval.totalPoints}đ · ${pubEval.wosScopusCount} WoS/Scopus`,
      ctaLabel: 'Khai báo công bố',
      onClick: () => navigate(`/ncs/${phd.id}`),
    });
  }

  if (deadlines?.standard?.level === 'overdue' || deadlines?.standard?.level === 'urgent') {
    actionItems.push({
      id: 'deadline-std',
      tone: 'error',
      title: `Hạn đào tạo chuẩn: ${deadlines.standard.label}`,
      meta: formatDateVN(deadlines.standard.date),
      ctaLabel: 'Đề nghị gia hạn',
      onClick: () => navigate('/requests?new=extension'),
    });
  }

  if (deadlines?.outputFlReview?.level === 'overdue' || deadlines?.outputFlReview?.level === 'urgent') {
    actionItems.push({
      id: 'deadline-fl',
      tone: 'warning',
      title: `Hạn xét CĐR Ngoại ngữ: ${deadlines.outputFlReview.label}`,
      meta: formatDateVN(deadlines.outputFlReview.date),
      ctaLabel: 'Cập nhật / Hiệu đính',
      onClick: () => navigate('/profile'),
    });
  }

  return (
    <div className="space-y-5">
      <PageTop
        title={phd.full_name}
        meta={[phd.phd_code, phd.cohort, phd.major_name].filter(Boolean).join(' · ')}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/profile')}>
              Hồ sơ cá nhân
            </Button>
            <Button variant="primary" leadingIcon={<ArrowUpRight size={14} />} onClick={() => navigate(`/ncs/${phd.id}`)}>
              Hồ sơ chi tiết
            </Button>
          </>
        }
      />

      {comp.percent < 100 && (
        <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#eff5fc]/50 border-[#d2e4f8]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[#034ea1] tabular">Hồ sơ cá nhân {comp.percent}%</span>
            {(comp.missing || []).map((m: any) => (
              <Tag key={m.field} tone="warning">
                Thiếu {m.label}
              </Tag>
            ))}
          </div>
          <Button size="sm" variant="secondary" onClick={() => navigate('/profile')}>
            Bổ sung ngay
          </Button>
        </Panel>
      )}

      {/* Lifecycle Journey Stepper */}
      <Panel className="p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-900">Tiến trình đào tạo tiến sĩ</h2>
          <div className="flex items-center gap-2">
            <StatusDot tone={phd.study_status === 'graduated' ? 'success' : 'info'}>
              {STUDY_STATUS_LABELS[phd.study_status as StudyStatus] || phd.study_status}
            </StatusDot>
            {phd.study_status_detail && <Tag tone="neutral">{phd.study_status_detail}</Tag>}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {PHD_LIFECYCLE_STAGES.map((label, idx) => {
            const done = idx < stageIdx;
            const current = idx === stageIdx;
            return (
              <div
                key={label}
                className={`rounded-md px-3 py-2 border text-xs transition-colors ${
                  current
                    ? 'bg-[#eff5fc] border-[#034ea1]/40 text-[#034ea1] font-semibold'
                    : done
                      ? 'bg-emerald-50/60 border-emerald-200/80 text-emerald-900'
                      : 'bg-slate-50/70 border-slate-200/70 text-slate-400'
                }`}
              >
                <div className="mono text-[10px] opacity-75">Bước {idx + 1}</div>
                <div className="mt-0.5 leading-snug">{label}</div>
              </div>
            );
          })}
        </div>
      </Panel>

      {/* Action Checklist */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-900">Việc cần làm ngay</h2>
          <span className="tabular text-xs text-slate-400">{actionItems.length}</span>
        </div>
        {actionItems.length === 0 ? (
          <div className="px-5 py-4 flex items-center gap-2 text-xs text-emerald-700">
            <CheckCircle2 size={15} />
            <span>Tất cả tiến độ và chỉ tiêu hiện tại đang đúng kế hoạch.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {actionItems.map((item) => (
              <div key={item.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle
                    size={15}
                    className={`mt-0.5 shrink-0 ${
                      item.tone === 'error'
                        ? 'text-rose-600'
                        : item.tone === 'warning'
                          ? 'text-amber-600'
                          : 'text-[#034ea1]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900">{item.title}</div>
                    {item.meta && <div className="text-[11px] text-slate-500 mt-0.5">{item.meta}</div>}
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={item.onClick}>
                  {item.ctaLabel}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* 4 Key Countdown & 3638 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel className="px-4 py-3.5 space-y-1.5">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <CalendarClock size={13} className="text-slate-400" />
            <span>Hạn đào tạo chuẩn</span>
          </div>
          <div className="font-display text-lg font-semibold text-slate-900 tabular">
            {formatDateVN(deadlines?.standard?.date)}
          </div>
          <StatusDot tone={deadlineTone(deadlines?.standard?.level)}>{deadlines?.standard?.label || '—'}</StatusDot>
        </Panel>

        <Panel className="px-4 py-3.5 space-y-1.5">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <CalendarClock size={13} className="text-slate-400" />
            <span>Hạn đào tạo tối đa</span>
          </div>
          <div className="font-display text-lg font-semibold text-slate-900 tabular">
            {formatDateVN(deadlines?.max?.date)}
          </div>
          <StatusDot tone={deadlineTone(deadlines?.max?.level)}>{deadlines?.max?.label || '—'}</StatusDot>
        </Panel>

        <Panel className="px-4 py-3.5 space-y-1.5">
          <div className="text-xs text-slate-500">CĐR Ngoại ngữ</div>
          <div className="font-display text-base font-semibold text-slate-900 truncate">
            {phd.output_foreign_language || 'Chưa đạt'}
          </div>
          <StatusDot tone={phd.output_foreign_language ? 'success' : deadlineTone(deadlines?.outputFlReview?.level)}>
            {phd.output_foreign_language ? 'Đã hoàn thành' : deadlines?.outputFlReview?.label || 'Chưa có hạn'}
          </StatusDot>
        </Panel>

        <Panel className="px-4 py-3.5 space-y-1.5">
          <div className="text-xs text-slate-500">Công bố Quy chế 3638</div>
          <div className="flex items-baseline gap-2 tabular">
            <span className="font-display text-lg font-semibold text-[#034ea1]">{pubEval?.totalPoints ?? 0}đ</span>
            <span className="text-xs text-slate-400">{pubEval?.wosScopusCount ?? 0} WoS/Scopus</span>
          </div>
          <StatusDot tone={pubEval?.status === 'met' ? 'success' : pubEval?.status === 'in_progress' ? 'warning' : 'neutral'}>
            {pubEval?.status === 'met' ? 'Đạt chuẩn 3638' : 'Đang tích lũy'}
          </StatusDot>
        </Panel>
      </div>

      {/* Supervisors + Dissertation & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-5">
          <Panel className="p-5 space-y-2">
            <div className="text-xs font-medium text-slate-500">Đề tài Luận án Tiến sĩ</div>
            <div className="text-sm font-semibold text-slate-900 leading-relaxed">
              {phd.adjusted_dissertation_title || phd.dissertation_title || 'Chưa cập nhật tên đề tài'}
            </div>
            {(phd.admission_decision_no || phd.title_change_decision_no) && (
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-slate-500 mono">
                {phd.admission_decision_no && <span>QĐ trúng tuyển: {phd.admission_decision_no}</span>}
                {phd.title_change_decision_no && <span>· QĐ điều chỉnh: {phd.title_change_decision_no}</span>}
              </div>
            )}
          </Panel>

          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Tập thể Cán bộ hướng dẫn ({phd.supervisions?.length || 0})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {(phd.supervisions || []).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">Chưa có thông tin Cán bộ hướng dẫn.</div>
              ) : (
                phd.supervisions.map((s: any) => (
                  <div key={s.id} className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {s.title_display ? `${s.title_display} ` : ''}
                          {s.full_name}
                        </span>
                        <Tag tone="info">{SUPERVISION_ROLE_LABELS[s.role as SupervisionRole] || s.role}</Tag>
                      </div>
                      {s.work_unit && <div className="text-xs text-slate-500">{s.work_unit}</div>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {s.email && (
                        <button
                          type="button"
                          onClick={() => copyValue(s.email, 'Email CBHD')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                        >
                          <Mail size={12} className="text-slate-400" />
                          <span>{s.email}</span>
                          <Copy size={11} className="text-slate-400" />
                        </button>
                      )}
                      {s.phone && (
                        <button
                          type="button"
                          onClick={() => copyValue(s.phone, 'SĐT CBHD')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                        >
                          <Phone size={12} className="text-slate-400" />
                          <span className="mono">{s.phone}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>

        <Panel className="lg:col-span-5 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">Thao tác nhanh</h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {[
              {
                icon: <FileCheck2 size={15} className="text-[#034ea1]" />,
                label: 'Nộp báo cáo tiến độ & xem học phần',
                onClick: () => navigate(`/ncs/${phd.id}`),
              },
              {
                icon: <BookOpen size={15} className="text-[#034ea1]" />,
                label: 'Khai báo công bố khoa học 3638',
                onClick: () => navigate(`/ncs/${phd.id}`),
              },
              {
                icon: <FilePlus2 size={15} className="text-[#034ea1]" />,
                label: 'Gửi đề xuất Gia hạn / Đổi đề tài / CBHD',
                onClick: () => navigate('/requests?new=extension'),
              },
              {
                icon: <UserCheck size={15} className="text-[#034ea1]" />,
                label: 'Cập nhật liên hệ hoặc đề xuất hiệu đính',
                onClick: () => navigate('/profile'),
              },
            ].map((act) => (
              <button
                key={act.label}
                type="button"
                onClick={act.onClick}
                className="w-full px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 text-left cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2.5 font-medium text-slate-800">
                  {act.icon}
                  <span>{act.label}</span>
                </span>
                <ArrowUpRight size={14} className="text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

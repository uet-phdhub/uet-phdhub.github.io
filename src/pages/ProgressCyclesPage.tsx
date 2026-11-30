import { Bell, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser } from '../../shared/types';
import { apiFetch } from '../shared/api';
import { formatDateVN } from '../shared/format';
import { Button, Field, MetricStrip, Modal, PageTop, Panel, Tag } from '../shared/ui';

export function ProgressCyclesPage({ user: _user }: { user: AuthUser }) {
  const navigate = useNavigate();
  const [cycles, setCycles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCycleId, setSelectedCycleId] = useState<number | null>(null);
  const [cycleSummary, setCycleSummary] = useState<any | null>(null);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [cycleForm, setCycleForm] = useState({
    term_code: 'HK1-2026-2027',
    title: 'Báo cáo tiến độ HK1 năm học 2026–2027',
    open_date: new Date().toISOString().slice(0, 10),
    due_date: '',
    notes: '',
  });

  const loadCycles = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: any[] }>('/api/reporting-cycles');
      const list = data.items || [];
      setCycles(list);
      setSelectedCycleId((prev) => prev ?? (list[0] ? Number(list[0].id) : null));
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCycles();
  }, [loadCycles]);

  useEffect(() => {
    if (!selectedCycleId) {
      setCycleSummary(null);
      return;
    }
    const controller = new AbortController();
    apiFetch(`/api/reporting-cycles/${selectedCycleId}/summary`, { signal: controller.signal })
      .then((res) => setCycleSummary(res))
      .catch((err: any) => {
        if (err?.name !== 'AbortError') toast.error(err.message);
      });
    return () => controller.abort();
  }, [selectedCycleId]);

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch('/api/reporting-cycles', {
        method: 'POST',
        body: JSON.stringify(cycleForm),
      });
      toast.success(`Đã mở đợt ${created.term_code}.`);
      setShowNewCycle(false);
      await loadCycles();
      setSelectedCycleId(Number(created.id));
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleRemindMissing = async () => {
    if (!selectedCycleId) return;
    setReminding(true);
    try {
      const res = await apiFetch(`/api/reporting-cycles/${selectedCycleId}/remind`, { method: 'POST' });
      toast.success(`Đã gửi nhắc nộp tới ${res.reminded} NCS chưa báo cáo.`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setReminding(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageTop
        title="Đợt báo cáo tiến độ"
        meta={cycles.length > 0 ? `${cycles.filter((c) => c.status === 'open').length} đợt đang mở` : undefined}
        actions={
          <Button variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setShowNewCycle(true)}>
            Mở đợt báo cáo
          </Button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Panel className="lg:col-span-4 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
            Danh sách đợt báo cáo ({cycles.length})
          </div>
          <div className="divide-y divide-slate-100">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Đang tải...</div>
            ) : cycles.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">Chưa mở đợt báo cáo nào.</div>
            ) : (
              cycles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCycleId(Number(c.id))}
                  className={`w-full px-4 py-3 text-left text-xs cursor-pointer transition-colors ${
                    Number(c.id) === selectedCycleId ? 'bg-[#eff5fc]/70 border-l-2 border-l-[#034ea1]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{c.term_code}</span>
                    <Tag tone={c.status === 'open' ? 'info' : 'neutral'}>{c.status === 'open' ? 'Đang mở' : 'Đã đóng'}</Tag>
                  </div>
                  <div className="text-slate-600 mt-0.5 truncate">{c.title}</div>
                  <div className="mono text-[11px] text-slate-500 mt-1">Hạn nộp: {formatDateVN(c.due_date)}</div>
                </button>
              ))
            )}
          </div>
        </Panel>

        <div className="lg:col-span-8 space-y-4">
          {cycleSummary ? (
            <>
              <MetricStrip
                items={[
                  { label: 'NCS đang học', value: cycleSummary.stats.totalActive },
                  { label: 'Đã nộp báo cáo', value: cycleSummary.stats.submittedCount, valueClassName: 'text-[#034ea1]' },
                  {
                    label: 'Chưa nộp',
                    value: cycleSummary.stats.missingCount,
                    valueClassName: cycleSummary.stats.missingCount > 0 ? 'text-rose-700' : 'text-emerald-700',
                  },
                  { label: 'CBHD đã duyệt', value: cycleSummary.stats.approvedCount, valueClassName: 'text-emerald-700' },
                ]}
              />

              <Panel className="overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    NCS chưa nộp ({cycleSummary.missing.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    {cycleSummary.missing.length > 0 && (
                      <Button
                        size="sm"
                        variant="primary"
                        leadingIcon={<Bell size={13} />}
                        disabled={reminding}
                        onClick={handleRemindMissing}
                      >
                        {reminding ? 'Đang gửi...' : `Nhắc nộp (${cycleSummary.missing.length})`}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const next = cycleSummary.cycle.status === 'open' ? 'closed' : 'open';
                        await apiFetch(`/api/reporting-cycles/${cycleSummary.cycle.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({ status: next }),
                        });
                        toast.success(next === 'closed' ? 'Đã chốt đóng đợt báo cáo.' : 'Đã mở lại đợt báo cáo.');
                        await loadCycles();
                        setCycleSummary(await apiFetch(`/api/reporting-cycles/${cycleSummary.cycle.id}/summary`));
                      }}
                    >
                      {cycleSummary.cycle.status === 'open' ? 'Đóng đợt' : 'Mở lại'}
                    </Button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="uet-table">
                    <thead>
                      <tr>
                        <th className="px-4 py-2">Mã NCS</th>
                        <th className="px-3 py-2">Họ và tên</th>
                        <th className="px-3 py-2">Khoa</th>
                        <th className="hidden sm:table-cell px-4 py-2">Email</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cycleSummary.missing.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-xs text-emerald-700">
                            100% NCS đang học đã nộp báo cáo.
                          </td>
                        </tr>
                      ) : (
                        cycleSummary.missing.map((m: any) => (
                          <tr
                            key={m.phd_id}
                            onClick={() => navigate(`/ncs/${m.phd_id}?tab=progress_pubs`)}
                            className="cursor-pointer"
                          >
                            <td className="px-4 py-2.5 mono text-xs font-semibold text-[#034ea1]">{m.phd_code}</td>
                            <td className="px-3 py-2.5 font-medium text-slate-900">{m.full_name}</td>
                            <td className="px-3 py-2.5 text-xs text-slate-600">{m.faculty_short_name || '—'}</td>
                            <td className="hidden sm:table-cell px-4 py-2.5 mono text-[11px] text-slate-500">{m.email || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          ) : (
            <Panel className="p-8 text-center text-xs text-slate-500">
              Chọn một đợt báo cáo bên trái hoặc bấm "Mở đợt báo cáo" để bắt đầu theo dõi tiến độ định kỳ.
            </Panel>
          )}
        </div>
      </div>

      {/* Create Reporting Cycle Modal */}
      <Modal
        open={showNewCycle}
        onOpenChange={setShowNewCycle}
        title="Mở đợt báo cáo tiến độ mới"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowNewCycle(false)}>Hủy</Button>
            <Button type="submit" form="create-cycle-form" variant="primary">Mở đợt</Button>
          </>
        }
      >
        <form id="create-cycle-form" onSubmit={handleCreateCycle} className="space-y-3">
          <Field label="Mã kỳ" required>
            <input required value={cycleForm.term_code} onChange={(e) => setCycleForm({ ...cycleForm, term_code: e.target.value })} />
          </Field>
          <Field label="Tiêu đề đợt báo cáo" required>
            <input required value={cycleForm.title} onChange={(e) => setCycleForm({ ...cycleForm, title: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ngày mở" required>
              <input type="date" required value={cycleForm.open_date} onChange={(e) => setCycleForm({ ...cycleForm, open_date: e.target.value })} />
            </Field>
            <Field label="Hạn nộp" required>
              <input type="date" required value={cycleForm.due_date} onChange={(e) => setCycleForm({ ...cycleForm, due_date: e.target.value })} />
            </Field>
          </div>
        </form>
      </Modal>
    </div>
  );
}

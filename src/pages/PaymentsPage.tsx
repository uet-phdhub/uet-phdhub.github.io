import { AlertTriangle, Calculator, Check, Download, Lock, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser, FeeActivityType, FeeRateItem, PaymentItemRow } from '../../shared/types';
import { apiFetch, downloadBlob } from '../shared/api';
import { Button, ConfirmDialog, Field, PageTop, Panel, Tag, UnderlineTabs } from '../shared/ui';

type PaymentsTab = 'batches' | 'rates';

const ACTIVITY_LABELS: Record<string, string> = {
  seminar: 'HĐ Seminar',
  independent_review: 'Phản biện độc lập',
  defense_council: 'HĐ Đánh giá LATS',
  supervision_hour: 'Giờ chuẩn hướng dẫn',
};

function fmtVnd(val: number | string | undefined): string {
  return `${Math.round(Number(val) || 0).toLocaleString('vi-VN')}đ`;
}

export function PaymentsPage({ user: _user }: { user: AuthUser }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab: PaymentsTab = searchParams.get('tab') === 'rates' ? 'rates' : 'batches';
  const [tab, setTab] = useState<PaymentsTab>(initialTab);

  // Payment Batches state
  const [batches, setBatches] = useState<any[]>([]);
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [hideIrIdentity, setHideIrIdentity] = useState(true);
  const [actSeminar, setActSeminar] = useState(true);
  const [actIr, setActIr] = useState(true);
  const [actDefense, setActDefense] = useState(true);
  const [payPreview, setPayPreview] = useState<{ items: PaymentItemRow[]; summary: any } | null>(null);
  const [batchTitle, setBatchTitle] = useState(`Đợt thanh toán thù lao ${new Date().toISOString().slice(0, 7)}`);
  const [savingBatch, setSavingBatch] = useState(false);
  const [deleteBatchTarget, setDeleteBatchTarget] = useState<any | null>(null);

  // Fee Rates & PIT Tax state
  const [feeRates, setFeeRates] = useState<FeeRateItem[]>([]);
  const [pitRatePct, setPitRatePct] = useState('10');
  const [pitThreshold, setPitThreshold] = useState('2000000');
  const [savingRates, setSavingRates] = useState(false);

  const handleTabChange = (next: PaymentsTab) => {
    setTab(next);
    setSearchParams(next === 'batches' ? {} : { tab: next }, { replace: true });
  };

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'rates') setTab('rates');
    else if (qTab === 'batches') setTab('batches');
  }, [searchParams]);

  const loadBatches = useCallback(async () => {
    try {
      const data = await apiFetch<{ items: any[] }>('/api/payments/batches');
      setBatches(data.items || []);
    } catch {}
  }, []);

  const loadFeeRates = useCallback(async () => {
    try {
      const d = await apiFetch<{ items: FeeRateItem[] }>('/api/settings/fee-rates');
      const list = d.items || [];
      setFeeRates(list);
      if (list[0]) {
        setPitRatePct(String(Math.round(Number(list[0].pit_tax_rate ?? 0.1) * 100)));
        setPitThreshold(String(Number(list[0].pit_threshold ?? 2000000)));
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (tab === 'batches') loadBatches();
    else loadFeeRates();
  }, [tab, loadBatches, loadFeeRates]);

  const handlePreviewPayments = async () => {
    const activities: FeeActivityType[] = [];
    if (actSeminar) activities.push('seminar');
    if (actIr) activities.push('independent_review');
    if (actDefense) activities.push('defense_council');
    if (activities.length === 0) {
      toast.error('Chọn ít nhất 1 loại hoạt động.');
      return;
    }
    try {
      const res = await apiFetch<{ items: PaymentItemRow[]; summary: any }>('/api/payments/batches/preview', {
        method: 'POST',
        body: JSON.stringify({ periodFrom, periodTo, activities, hideIrPhdIdentity: hideIrIdentity }),
      });
      setPayPreview(res);
      if (res.items.length === 0) {
        toast.info('Không có lượt hội đồng/PBĐL mới chưa thanh toán trong khoảng thời gian này.');
      }
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const toggleItemExempt = (idx: number) => {
    if (!payPreview) return;
    const rate = Number(payPreview.summary.pitRate ?? 0.1);
    const threshold = Number(payPreview.summary.pitThreshold ?? 2000000);
    const nextItems = payPreview.items.map((it, i) => {
      if (i !== idx) return it;
      const exempt = it.tax_exempt_declared ? 0 : 1;
      const tax =
        exempt || Number(it.is_internal) === 1 || it.gross_amount < threshold
          ? 0
          : Math.round(it.gross_amount * rate);
      return { ...it, tax_exempt_declared: exempt, tax_amount: tax, net_amount: Math.round(it.gross_amount - tax) };
    });
    setPayPreview({
      items: nextItems,
      summary: {
        ...payPreview.summary,
        totalGross: nextItems.reduce((s, x) => s + x.gross_amount, 0),
        totalTax: nextItems.reduce((s, x) => s + x.tax_amount, 0),
        totalNet: nextItems.reduce((s, x) => s + x.net_amount, 0),
      },
    });
  };

  const handleSavePaymentBatch = async (status: 'draft' | 'confirmed') => {
    if (!payPreview || payPreview.items.length === 0) return;
    setSavingBatch(true);
    try {
      const created = await apiFetch('/api/payments/batches', {
        method: 'POST',
        body: JSON.stringify({
          title: batchTitle,
          period_from: periodFrom,
          period_to: periodTo,
          hide_ir_phd_identity: hideIrIdentity,
          status,
          items: payPreview.items,
        }),
      });
      toast.success(`Đã lập đợt ${created.batch_code}.`);
      setPayPreview(null);
      await loadBatches();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingBatch(false);
    }
  };

  const handleSaveFeeRates = async () => {
    setSavingRates(true);
    try {
      const res = await apiFetch<{ items: FeeRateItem[] }>('/api/settings/fee-rates', {
        method: 'PUT',
        body: JSON.stringify({
          items: feeRates,
          pit_tax_rate: (Number(pitRatePct) || 0) / 100,
          pit_threshold: Number(pitThreshold) || 2000000,
        }),
      });
      setFeeRates(res.items || []);
      toast.success('Đã lưu bảng đơn giá thù lao & thuế TNCN.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingRates(false);
    }
  };

  const runDownload = async (path: string, name: string) => {
    try {
      await downloadBlob(path, name);
      toast.success(`Đã tải ${name}`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageTop
        title="Thù lao & Thanh toán"
        actions={
          tab === 'rates' ? (
            <Button variant="primary" leadingIcon={<Save size={14} />} disabled={savingRates} onClick={handleSaveFeeRates}>
              {savingRates ? 'Đang lưu...' : 'Lưu đơn giá'}
            </Button>
          ) : null
        }
      />

      <UnderlineTabs<PaymentsTab>
        value={tab}
        onChange={handleTabChange}
        items={[
          { value: 'batches', label: 'Đợt thanh toán & Thuế TNCN', count: batches.length },
          { value: 'rates', label: 'Đơn giá & Thuế TNCN' },
        ]}
      />

      {tab === 'batches' && (
        <div className="space-y-5">
          {/* Payment Calculator Controls */}
          <Panel className="p-5 space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Từ ngày" className="w-40">
                <input type="date" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
              </Field>
              <Field label="Đến ngày" className="w-40">
                <input type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
              </Field>
              <div className="flex flex-wrap items-center gap-4 min-h-9 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={actSeminar} onChange={(e) => setActSeminar(e.target.checked)} />
                  HĐ Seminar
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={actIr} onChange={(e) => setActIr(e.target.checked)} />
                  PBĐL
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={actDefense} onChange={(e) => setActDefense(e.target.checked)} />
                  HĐ LATS
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-amber-900 font-medium">
                  <input type="checkbox" checked={hideIrIdentity} onChange={(e) => setHideIrIdentity(e.target.checked)} />
                  <Lock size={11} /> Ẩn tên NCS dòng PBĐL
                </label>
              </div>
              <div className="ml-auto">
                <Button variant="primary" leadingIcon={<Calculator size={14} />} onClick={handlePreviewPayments}>
                  Tổng hợp thử
                </Button>
              </div>
            </div>

            {payPreview && (
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-5 text-xs tabular">
                    <span>Tổng chi: <strong className="text-slate-900">{fmtVnd(payPreview.summary.totalGross)}</strong></span>
                    <span>Thuế TNCN: <strong className="text-amber-800">{fmtVnd(payPreview.summary.totalTax)}</strong></span>
                    <span>Thực nhận: <strong className="text-[#034ea1]">{fmtVnd(payPreview.summary.totalNet)}</strong></span>
                    {payPreview.summary.warningMissingCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                        <AlertTriangle size={12} /> {payPreview.summary.warningMissingCount} dòng thiếu CCCD/MST/STK
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={batchTitle}
                      onChange={(e) => setBatchTitle(e.target.value)}
                      className="!w-64"
                      placeholder="Tên đợt thanh toán..."
                    />
                    <Button size="sm" variant="secondary" disabled={savingBatch || !payPreview.items.length} onClick={() => handleSavePaymentBatch('draft')}>
                      Lưu nháp
                    </Button>
                    <Button size="sm" variant="primary" disabled={savingBatch || !payPreview.items.length} onClick={() => handleSavePaymentBatch('confirmed')}>
                      Chốt đợt (chống chi trùng)
                    </Button>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-md overflow-x-auto max-h-[380px]">
                  <table className="uet-table">
                    <thead>
                      <tr>
                        <th className="px-3.5 py-2">Cán bộ</th>
                        <th className="px-3 py-2">Nội dung chi</th>
                        <th className="px-3 py-2 text-right">Thành tiền</th>
                        <th className="px-3 py-2 text-right">Thuế 10%</th>
                        <th className="px-3 py-2 text-right">Thực nhận</th>
                        <th className="px-3 py-2">Miễn 08/CK</th>
                        <th className="px-3.5 py-2">Kiểm tra</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payPreview.items.map((it, idx) => (
                        <tr key={`${it.source_type}-${it.source_id}`}>
                          <td className="px-3.5 py-2.5 text-xs">
                            <div className="font-medium text-slate-900">{it.title_display} {it.scientist_name}</div>
                            <div className="text-[11px] text-slate-500">{it.is_internal ? 'Trong UET' : 'Ngoài Trường'}</div>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-700">{it.description}</td>
                          <td className="px-3 py-2.5 text-right mono text-xs">{fmtVnd(it.gross_amount)}</td>
                          <td className="px-3 py-2.5 text-right mono text-xs text-amber-800">{fmtVnd(it.tax_amount)}</td>
                          <td className="px-3 py-2.5 text-right mono text-xs font-semibold text-[#034ea1]">{fmtVnd(it.net_amount)}</td>
                          <td className="px-3 py-2.5 text-center">
                            {it.is_internal === 0 && (
                              <input
                                type="checkbox"
                                checked={Boolean(it.tax_exempt_declared)}
                                onChange={() => toggleItemExempt(idx)}
                                aria-label={`Miễn thuế 08/CK cho ${it.scientist_name}`}
                              />
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-[11px]">
                            {it.missing_payment_fields?.length ? (
                              <span className="text-rose-700">Thiếu {it.missing_payment_fields.join(', ')}</span>
                            ) : (
                              <span className="text-emerald-700">Đủ thông tin</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Panel>

          {/* Saved Payment Batches */}
          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="font-display text-sm font-semibold text-slate-900">Đợt thanh toán đã lập</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="uet-table">
                <thead>
                  <tr>
                    <th className="px-5 py-2.5">Mã đợt</th>
                    <th className="px-3 py-2.5">Tiêu đề</th>
                    <th className="px-3 py-2.5 text-right">Dòng</th>
                    <th className="px-3 py-2.5 text-right">Tổng thực nhận</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                    <th className="px-5 py-2.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.length === 0 ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">Chưa có đợt thanh toán nào.</td></tr>
                  ) : (
                    batches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-5 py-3 mono text-xs font-semibold text-[#034ea1]">{b.batch_code}</td>
                        <td className="px-3 py-3 font-medium text-slate-900 text-xs">{b.title}</td>
                        <td className="px-3 py-3 text-right tabular text-xs">{b.item_count ?? 0}</td>
                        <td className="px-3 py-3 text-right mono text-xs font-semibold text-slate-900">{fmtVnd(b.total_net)}</td>
                        <td className="px-3 py-3">
                          <Tag tone={b.status === 'paid' ? 'success' : b.status === 'confirmed' ? 'info' : 'neutral'}>
                            {b.status === 'paid' ? 'Đã chi' : b.status === 'confirmed' ? 'Đã chốt' : 'Nháp'}
                          </Tag>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {b.status === 'draft' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={async () => {
                                  await apiFetch(`/api/payments/batches/${b.id}`, { method: 'PUT', body: JSON.stringify({ status: 'confirmed' }) });
                                  toast.success('Đã chốt đợt thanh toán.');
                                  await loadBatches();
                                }}
                              >
                                <Check size={13} /> Chốt
                              </Button>
                            )}
                            {b.status === 'confirmed' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={async () => {
                                  await apiFetch(`/api/payments/batches/${b.id}`, { method: 'PUT', body: JSON.stringify({ status: 'paid' }) });
                                  toast.success('Đã đánh dấu đã chi trả.');
                                  await loadBatches();
                                }}
                              >
                                Đã chi
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              leadingIcon={<Download size={12} />}
                              onClick={() => runDownload(`/api/payments/batches/${b.id}/export`, `UET_BangKe_ThuLao_${b.batch_code}.xlsx`)}
                            >
                              Excel
                            </Button>
                            {b.status === 'draft' && (
                              <button
                                type="button"
                                onClick={() => setDeleteBatchTarget(b)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Xóa bản nháp"
                                aria-label={`Xóa bản nháp ${b.batch_code}`}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'rates' && (
        <Panel className="overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-end gap-4">
            <Field label="Thuế TNCN ngoài Trường (%)" className="w-48">
              <input type="number" step="0.5" value={pitRatePct} onChange={(e) => setPitRatePct(e.target.value)} />
            </Field>
            <Field label="Ngưỡng khấu trừ thuế (VNĐ)" className="w-56">
              <input type="number" step="100000" value={pitThreshold} onChange={(e) => setPitThreshold(e.target.value)} />
            </Field>
          </div>
          <div className="overflow-x-auto">
            <table className="uet-table">
              <thead>
                <tr>
                  <th className="px-5 py-2.5">Nhóm hoạt động</th>
                  <th className="px-3 py-2.5">Vai trò / Mô tả</th>
                  <th className="px-5 py-2.5 text-right">Đơn giá (VNĐ)</th>
                </tr>
              </thead>
              <tbody>
                {feeRates.map((fr, idx) => (
                  <tr key={fr.id}>
                    <td className="px-5 py-2.5 text-xs text-slate-600">
                      {ACTIVITY_LABELS[fr.activity_type] || fr.activity_type}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-medium text-slate-900">{fr.label}</td>
                    <td className="px-5 py-2 text-right">
                      <input
                        type="number"
                        step="50000"
                        className="!w-40 text-right mono ml-auto"
                        value={fr.unit_amount}
                        onChange={(e) => {
                          const next = [...feeRates];
                          next[idx] = { ...next[idx], unit_amount: Number(e.target.value) };
                          setFeeRates(next);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={Boolean(deleteBatchTarget)}
        onOpenChange={(o) => !o && setDeleteBatchTarget(null)}
        title="Xóa bản nháp đợt thanh toán"
        description={`Bạn có chắc muốn xóa bản nháp "${deleteBatchTarget?.batch_code}"?`}
        danger
        confirmLabel="Xóa nháp"
        onConfirm={async () => {
          if (!deleteBatchTarget) return;
          await apiFetch(`/api/payments/batches/${deleteBatchTarget.id}`, { method: 'DELETE' });
          toast.success('Đã xóa bản nháp.');
          setDeleteBatchTarget(null);
          await loadBatches();
        }}
      />
    </div>
  );
}

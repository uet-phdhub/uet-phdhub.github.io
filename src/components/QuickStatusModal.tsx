import { Info } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { STUDY_STATUS_LABELS } from '../../shared/regulation3638';
import type { StudyStatus } from '../../shared/types';
import { apiFetch, clearApiCache } from '../shared/api';
import { Button, Field, Modal, StatusDot, type StatusTone } from '../shared/ui';

export interface QuickStatusTarget {
  id: number;
  phd_code: string;
  full_name: string;
  study_status: StudyStatus | string;
  defense_date?: string | null;
  graduation_year?: number | string | null;
  degree_award_decision_no?: string | null;
  diploma_signed_date?: string | null;
  standard_deadline?: string | null;
  study_status_detail?: string | null;
  revision?: number;
}

const STATUS_CHOICES: Array<{ value: StudyStatus; tone: StatusTone; hint: string }> = [
  { value: 'defended', tone: 'success', hint: 'Dừng cảnh báo quá hạn; giữ Quota CBHD tới khi cấp bằng' },
  { value: 'graduated', tone: 'success', hint: 'Hoàn thành (is_completed=1) & giải phóng Quota CBHD' },
  { value: 'extended', tone: 'warning', hint: 'Đang gia hạn đào tạo; vẫn tính Quota CBHD' },
  { value: 'withdrawn', tone: 'error', hint: 'Hoàn thành hồ sơ & giải phóng Quota CBHD' },
  { value: 'ready_defense', tone: 'info', hint: 'Đủ điều kiện, đang chuẩn bị bảo vệ LATS' },
  { value: 'studying', tone: 'info', hint: 'Đang học bình thường theo tiến độ' },
  { value: 'deferred', tone: 'neutral', hint: 'Bảo lưu / tạm dừng; tạm không tính Quota' },
  { value: 'transferred', tone: 'neutral', hint: 'Chuyển CSĐT; hoàn thành & giải phóng Quota' },
];

function impactSummary(status: StudyStatus): string {
  if (status === 'defended') {
    return 'Dừng ngay cảnh báo quá hạn & nhắc email. Theo Quy chế 3638 mặc định, hồ sơ vẫn tính vào Quota CBHD cho tới khi chuyển sang "Đã cấp bằng TS".';
  }
  if (status === 'graduated' || status === 'withdrawn' || status === 'transferred') {
    return 'Tự động đánh dấu hoàn thành (is_completed = 1), dừng toàn bộ nhắc hạn và giải phóng ngay Quota hướng dẫn cho CBHD.';
  }
  if (status === 'deferred') {
    return 'Đặt is_completed = 0. Hồ sơ bảo lưu tạm dừng không tính vào Quota CBHD theo Quy chế 3638 mặc định.';
  }
  return 'Đặt is_completed = 0. Hồ sơ tiếp tục theo dõi tiến độ, hạn chuẩn và tính vào Quota CBHD.';
}

export function QuickStatusModal({
  open,
  onOpenChange,
  target,
  bulkTargets,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target?: QuickStatusTarget | null;
  bulkTargets?: Array<{ id: number; phd_code: string; full_name: string }>;
  onUpdated: () => Promise<void> | void;
}) {
  const isBulk = Boolean(bulkTargets && bulkTargets.length > 0 && !target);
  const [status, setStatus] = useState<StudyStatus>('defended');
  const [defenseDate, setDefenseDate] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [degreeDecisionNo, setDegreeDecisionNo] = useState('');
  const [diplomaSignedDate, setDiplomaSignedDate] = useState('');
  const [standardDeadline, setStandardDeadline] = useState('');
  const [statusDetail, setStatusDetail] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (target) {
      const current = (target.study_status as StudyStatus) || 'studying';
      setStatus(current);
      setDefenseDate(target.defense_date ? String(target.defense_date).slice(0, 10) : '');
      setGraduationYear(target.graduation_year ? String(target.graduation_year) : '');
      setDegreeDecisionNo(target.degree_award_decision_no || '');
      setDiplomaSignedDate(target.diploma_signed_date ? String(target.diploma_signed_date).slice(0, 10) : '');
      setStandardDeadline(target.standard_deadline ? String(target.standard_deadline).slice(0, 10) : '');
      setStatusDetail(target.study_status_detail || '');
    } else {
      setStatus('defended');
      setDefenseDate('');
      setGraduationYear(String(new Date().getFullYear()));
      setDegreeDecisionNo('');
      setDiplomaSignedDate('');
      setStandardDeadline('');
      setStatusDetail('');
    }
  }, [open, target]);

  const handleSelectStatus = (next: StudyStatus) => {
    setStatus(next);
    if (next === 'graduated' && !graduationYear) {
      const yr = diplomaSignedDate ? diplomaSignedDate.slice(0, 4) : String(new Date().getFullYear());
      setGraduationYear(yr);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (isBulk && bulkTargets) {
        const res = await apiFetch<{ updated: number }>('/api/phd-students/bulk-status', {
          method: 'POST',
          body: JSON.stringify({
            ids: bulkTargets.map((b) => b.id),
            study_status: status,
            ...(status === 'defended' && defenseDate ? { defense_date: defenseDate } : {}),
            ...(status === 'graduated' && graduationYear ? { graduation_year: Number(graduationYear) } : {}),
            ...(statusDetail.trim() ? { study_status_detail: statusDetail.trim() } : {}),
          }),
        });
        clearApiCache();
        onOpenChange(false);
        await onUpdated();
        toast.success(`Đã cập nhật ${res.updated} NCS sang trạng thái "${STUDY_STATUS_LABELS[status]}".`);
      } else if (target) {
        const payload: Record<string, any> = {
          study_status: status,
          study_status_detail: statusDetail.trim(),
          ...(target.revision ? { expectedRevision: target.revision } : {}),
        };
        if (status === 'defended' && defenseDate) payload.defense_date = defenseDate;
        if (status === 'graduated') {
          if (graduationYear) payload.graduation_year = Number(graduationYear);
          if (degreeDecisionNo.trim()) payload.degree_award_decision_no = degreeDecisionNo.trim();
          if (diplomaSignedDate) payload.diploma_signed_date = diplomaSignedDate;
        }
        if (status === 'extended' && standardDeadline) {
          payload.standard_deadline = standardDeadline;
        }

        const res = await apiFetch<{
          id: number;
          full_name: string;
          phd_code: string;
          previous: Record<string, any>;
        }>(`/api/phd-students/${target.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });

        clearApiCache();
        onOpenChange(false);
        await onUpdated();

        toast.success(`Đã chuyển ${res.full_name} sang "${STUDY_STATUS_LABELS[status]}".`, {
          duration: 8000,
          action: {
            label: 'Hoàn tác',
            onClick: async () => {
              try {
                await apiFetch(`/api/phd-students/${res.id}/status`, {
                  method: 'PATCH',
                  body: JSON.stringify(res.previous),
                });
                clearApiCache();
                await onUpdated();
                toast.info(`Đã hoàn tác trạng thái cho ${res.full_name}.`);
              } catch (err: any) {
                toast.error(err.message);
              }
            },
          },
        });
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const title = isBulk
    ? `Cập nhật trạng thái hàng loạt (${bulkTargets?.length || 0} NCS)`
    : 'Cập nhật nhanh trạng thái NCS';

  const description = isBulk
    ? bulkTargets
        ?.slice(0, 4)
        .map((b) => `${b.phd_code} · ${b.full_name}`)
        .join(', ') + ((bulkTargets?.length || 0) > 4 ? ` và ${(bulkTargets?.length || 0) - 4} hồ sơ khác` : '')
    : target
      ? `${target.phd_code} · ${target.full_name}`
      : undefined;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      widthClass="max-w-xl"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={saving} onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" form="quick-status-form" variant="primary" disabled={saving}>
            {saving ? 'Đang lưu...' : isBulk ? `Cập nhật ${bulkTargets?.length} hồ sơ` : 'Lưu trạng thái'}
          </Button>
        </>
      }
    >
      <form id="quick-status-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {STATUS_CHOICES.map((opt) => {
            const active = status === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectStatus(opt.value)}
                className={`px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[#034ea1] bg-[#eff5fc]/80 ring-1 ring-[#034ea1]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusDot tone={opt.tone}>{STUDY_STATUS_LABELS[opt.value]}</StatusDot>
                  {target && target.study_status === opt.value && (
                    <span className="text-[10px] font-medium text-slate-500">Hiện tại</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 leading-snug">{opt.hint}</div>
              </button>
            );
          })}
        </div>

        {/* Contextual optional fields */}
        {status === 'defended' && (
          <Field label="Ngày bảo vệ LATS (tùy chọn)">
            <input type="date" value={defenseDate} onChange={(e) => setDefenseDate(e.target.value)} />
          </Field>
        )}

        {status === 'graduated' && (
          <div className={`grid grid-cols-1 ${isBulk ? '' : 'sm:grid-cols-3'} gap-3`}>
            <Field label="Năm tốt nghiệp (tùy chọn)">
              <input
                type="number"
                min={2015}
                max={2040}
                placeholder="VD: 2025"
                value={graduationYear}
                onChange={(e) => setGraduationYear(e.target.value)}
              />
            </Field>
            {!isBulk && (
              <>
                <Field label="Số QĐ cấp bằng (tùy chọn)">
                  <input
                    placeholder="VD: 1234/QĐ-ĐHQGHN"
                    value={degreeDecisionNo}
                    onChange={(e) => setDegreeDecisionNo(e.target.value)}
                  />
                </Field>
                <Field label="Ngày ký bằng (tùy chọn)">
                  <input
                    type="date"
                    value={diplomaSignedDate}
                    onChange={(e) => {
                      setDiplomaSignedDate(e.target.value);
                      if (e.target.value && !graduationYear) {
                        setGraduationYear(e.target.value.slice(0, 4));
                      }
                    }}
                  />
                </Field>
              </>
            )}
          </div>
        )}

        {status === 'extended' && !isBulk && (
          <Field label="Hạn đào tạo chuẩn mới (tùy chọn)">
            <input type="date" value={standardDeadline} onChange={(e) => setStandardDeadline(e.target.value)} />
          </Field>
        )}

        <Field label="Ghi chú trạng thái / Lý do cập nhật (tùy chọn)">
          <input
            placeholder="VD: Đã bảo vệ thành công tháng 10/2024, cập nhật rà soát hồ sơ"
            value={statusDetail}
            onChange={(e) => setStatusDetail(e.target.value)}
          />
        </Field>

        <div className="flex items-start gap-2 px-3 py-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
          <Info size={14} className="text-[#034ea1] shrink-0 mt-0.5" />
          <span>{impactSummary(status)}</span>
        </div>
      </form>
    </Modal>
  );
}

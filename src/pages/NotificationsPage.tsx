import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { AlertTriangle, Ban, ChevronDown, Clock, Info, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser, EmailTemplateItem, ReminderFrequency, ReminderScheduleConfig } from '../../shared/types';
import { apiFetch } from '../shared/api';
import { formatDateTimeVN } from '../shared/format';
import { Button, ConfirmDialog, Field, PageTop, Panel, SegmentedControl, StatusDot, Tag, UnderlineTabs } from '../shared/ui';

type NotificationsAdminTab = 'dispatch' | 'templates' | 'schedule';
type QueueFilter = 'all' | 'queued' | 'failed' | 'sent' | 'website_only';

const STATUS_LABELS: Record<string, string> = {
  sent: 'Đã gửi',
  queued: 'Chờ gửi',
  failed: 'Lỗi',
  website_only: 'Chỉ web',
};

const FREQUENCY_OPTIONS: Array<{ value: ReminderFrequency; label: string; short: string; desc: string }> = [
  {
    value: 'manual',
    label: 'Tắt tự động (Thủ công)',
    short: 'Thủ công',
    desc: 'Không tự quét hay gửi email theo lịch; chỉ gửi khi CTSV chủ động bấm Quét & Gửi hàng đợi.',
  },
  {
    value: 'weekly_monday',
    label: 'Hằng tuần (Sáng Thứ 2)',
    short: 'Thứ 2 hằng tuần',
    desc: 'Tự quét & gửi mỗi sáng Thứ 2 lúc 07:05. Gọn gàng, khuyên dùng khi vận hành chính thức.',
  },
  {
    value: 'monthly_first',
    label: 'Đầu tháng (Ngày 01)',
    short: 'Đầu tháng',
    desc: 'Chỉ chạy 1 lần vào sáng ngày mùng 1 hằng tháng lúc 07:05.',
  },
  {
    value: 'weekdays',
    label: 'Ngày làm việc (Thứ 2 – Thứ 6)',
    short: 'Thứ 2–Thứ 6',
    desc: 'Chạy sáng các ngày hành chính (nghỉ Thứ 7, Chủ nhật); vẫn chống trùng theo tuần/tháng.',
  },
];

const DEFAULT_SCHEDULE: ReminderScheduleConfig = {
  frequency: 'manual',
  staffDigestMode: true,
  irFrequency: 'weekly',
  skipOverdueOlderThanDays: 365,
  notifyPhdAndSupervisors: true,
  autoDrainQueue: false,
};

export function NotificationsPage({
  user,
  onUnreadChanged,
}: {
  user: AuthUser;
  onUnreadChanged: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isStaff = user.role === 'admin' || user.role === 'staff';

  const rawTab = searchParams.get('tab');
  const initialTab: NotificationsAdminTab =
    rawTab === 'templates' ? 'templates' : rawTab === 'schedule' ? 'schedule' : 'dispatch';
  const [tab, setTab] = useState<NotificationsAdminTab>(initialTab);

  // Dispatch & Queue state
  const [adminData, setAdminData] = useState<any>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    danger?: boolean;
    confirmLabel: string;
    action: () => Promise<void>;
  }>({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Xác nhận',
    action: async () => {},
  });

  const [compose, setCompose] = useState({
    targetGroup: 'all_active_phds',
    customEmails: '',
    subject: '',
    body: '',
    delivery_mode: 'website_and_email',
  });

  // Email Templates state
  const [templates, setTemplates] = useState<EmailTemplateItem[]>([]);
  const [selectedTpl, setSelectedTpl] = useState<EmailTemplateItem | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [testingTpl, setTestingTpl] = useState(false);

  // Schedule Config state
  const [schedule, setSchedule] = useState<ReminderScheduleConfig>(DEFAULT_SCHEDULE);
  const [savingSchedule, setSavingSchedule] = useState(false);

  useEffect(() => {
    if (!isStaff) {
      navigate('/inbox', { replace: true });
    }
  }, [isStaff, navigate]);

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'templates') setTab('templates');
    else if (qTab === 'schedule') setTab('schedule');
    else if (qTab === 'dispatch') setTab('dispatch');
  }, [searchParams]);

  const handleTabChange = (next: NotificationsAdminTab) => {
    setTab(next);
    setSearchParams(next === 'dispatch' ? {} : { tab: next }, { replace: true });
  };

  const loadAdminData = useCallback(async () => {
    if (!isStaff) return;
    setLoading(true);
    try {
      const qs = queueFilter !== 'all' ? `?status=${queueFilter}` : '';
      const admRes = await apiFetch<any>(`/api/notifications/admin${qs}`);
      setAdminData(admRes);
      if (admRes?.schedule) setSchedule(admRes.schedule);
      setSelectedIds(new Set());
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [isStaff, queueFilter]);

  const loadTemplates = useCallback(async () => {
    if (!isStaff) return;
    try {
      const d = await apiFetch<{ items: EmailTemplateItem[] }>('/api/settings/email-templates');
      const list = d.items || [];
      setTemplates(list);
      setSelectedTpl((prev) => {
        if (!prev) return list[0] || null;
        return list.find((t) => t.code === prev.code) || list[0] || null;
      });
    } catch (err: any) {
      toast.error(err.message);
    }
  }, [isStaff]);

  const loadSchedule = useCallback(async () => {
    if (!isStaff) return;
    try {
      const d = await apiFetch<{ schedule: ReminderScheduleConfig }>('/api/notifications/reminder-settings');
      if (d?.schedule) setSchedule(d.schedule);
    } catch (err: any) {
      toast.error(err.message);
    }
  }, [isStaff]);

  useEffect(() => {
    if (tab === 'dispatch') void loadAdminData();
    else if (tab === 'templates') void loadTemplates();
    else void loadSchedule();
  }, [tab, loadAdminData, loadTemplates, loadSchedule]);

  const items = useMemo<any[]>(() => adminData?.items || [], [adminData]);
  const allVisibleSelected = useMemo(
    () => items.length > 0 && items.every((n) => selectedIds.has(Number(n.id))),
    [items, selectedIds]
  );

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((n) => Number(n.id))));
    }
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleScanDeadlines = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<any>('/api/notifications/scan-deadlines', { method: 'POST' });
      const skipNote = res.skippedLegacyOverdue > 0 ? ` (bỏ qua ${res.skippedLegacyOverdue} mục quá hạn lâu cho NCS)` : '';
      toast.success(
        `Đã quét ${res.scannedPhds} hồ sơ: +${res.notificationsCreated} tin đưa vào hàng đợi chờ rà soát${skipNote}.`
      );
      await loadAdminData();
      await onUnreadChanged();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDrainQueue = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<any>('/api/notifications/process-queue', { method: 'POST' });
      toast.info(res.message || `Đã gửi ${res.sent}, lỗi ${res.failed}.`);
      await loadAdminData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const emails = compose.customEmails
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch<any>('/api/notifications/send', {
        method: 'POST',
        body: JSON.stringify({
          targetGroup: compose.targetGroup,
          emails,
          subject: compose.subject,
          body: compose.body,
          delivery_mode: compose.delivery_mode,
        }),
      });
      toast.success(`Đã tạo ${res.created} thông báo.`);
      setCompose({ ...compose, subject: '', body: '', customEmails: '' });
      await loadAdminData();
      await onUnreadChanged();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openScopeConfirm = (opts: {
    scope: 'queued_failed' | 'website_only' | 'sent' | 'older_30d' | 'all';
    action: 'cancel_to_web' | 'delete';
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
  }) => {
    setConfirmState({
      open: true,
      title: opts.title,
      description: opts.description,
      confirmLabel: opts.confirmLabel,
      danger: opts.danger,
      action: async () => {
        const res = await apiFetch<{ affected: number }>('/api/notifications/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ scope: opts.scope, action: opts.action }),
        });
        toast.success(
          opts.action === 'cancel_to_web'
            ? `Đã chuyển ${res.affected} thông báo sang Chỉ web.`
            : `Đã xóa ${res.affected} bản ghi thông báo.`
        );
        await loadAdminData();
        await onUnreadChanged();
      },
    });
  };

  const handleSelectedAction = (action: 'cancel_to_web' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setConfirmState({
      open: true,
      title: action === 'cancel_to_web' ? `Hủy chờ gửi ${ids.length} thông báo đã chọn` : `Xóa vĩnh viễn ${ids.length} thông báo đã chọn`,
      description:
        action === 'cancel_to_web'
          ? 'Các dòng đang Chờ gửi / Lỗi sẽ chuyển sang Chỉ web (không gửi email và vẫn giữ chống trùng khi quét lại).'
          : 'Các bản ghi đã chọn sẽ bị xóa hẳn khỏi bảng hàng đợi và hộp thư. Lưu ý: nếu xóa nhắc hạn trong tháng này, lần quét tiếp theo có thể tạo lại.',
      confirmLabel: action === 'cancel_to_web' ? 'Chuyển sang Chỉ web' : `Xóa ${ids.length} dòng`,
      danger: action === 'delete',
      action: async () => {
        const res = await apiFetch<{ affected: number }>('/api/notifications/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ ids, action }),
        });
        toast.success(
          action === 'cancel_to_web'
            ? `Đã hủy chờ gửi ${res.affected} thông báo.`
            : `Đã xóa ${res.affected} thông báo.`
        );
        await loadAdminData();
        await onUnreadChanged();
      },
    });
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    try {
      const res = await apiFetch<{ schedule: ReminderScheduleConfig }>('/api/notifications/reminder-settings', {
        method: 'PUT',
        body: JSON.stringify(schedule),
      });
      setSchedule(res.schedule);
      toast.success('Đã lưu cài đặt lịch nhắc hạn & chống spam email.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingSchedule(false);
    }
  };

  if (!isStaff) return null;

  const stats = adminData?.stats;
  const pendingCount = (stats?.queued || 0) + (stats?.failed || 0);
  const currentFreqMeta = FREQUENCY_OPTIONS.find((f) => f.value === (schedule?.frequency || 'manual')) || FREQUENCY_OPTIONS[0];

  return (
    <div className="space-y-5">
      <PageTop
        title="Quản lý & Cài đặt Thông báo"
        actions={
          tab === 'dispatch' ? (
            <>
              <Button size="sm" variant="secondary" leadingIcon={<Clock size={13} />} disabled={busy} onClick={handleScanDeadlines}>
                Quét nhắc hạn
              </Button>
              {stats?.failed > 0 && (
                <Button
                  size="sm"
                  variant="tinted-warning"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await apiFetch<any>('/api/notifications/retry-failed', { method: 'POST' });
                      toast.success(`Đã đưa ${res.requeued} email lỗi về hàng đợi.`);
                      await loadAdminData();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Thử lại lỗi ({stats.failed})
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                leadingIcon={<RefreshCw size={13} />}
                disabled={busy || (stats?.queued || 0) === 0}
                onClick={handleDrainQueue}
              >
                Gửi hàng đợi{stats?.queued > 0 ? ` (${stats.queued})` : ''}
              </Button>
            </>
          ) : tab === 'schedule' ? (
            <Button
              size="sm"
              type="submit"
              form="reminder-schedule-form"
              variant="primary"
              leadingIcon={<Save size={13} />}
              disabled={savingSchedule}
            >
              {savingSchedule ? 'Đang lưu...' : 'Lưu cài đặt'}
            </Button>
          ) : null
        }
      />

      <UnderlineTabs<NotificationsAdminTab>
        value={tab}
        onChange={handleTabChange}
        items={[
          {
            value: 'dispatch',
            label: 'Gửi & Hàng đợi Email',
            count: pendingCount || undefined,
          },
          { value: 'templates', label: 'Mẫu Email tự động', count: templates.length || undefined },
          { value: 'schedule', label: 'Cài đặt lịch gửi' },
        ]}
      />

      {tab === 'dispatch' && (
        <>
          {loading && !adminData ? (
            <Panel className="p-8 text-center text-xs text-slate-500">Đang tải trạng thái cổng thông báo...</Panel>
          ) : adminData ? (
            <div className="space-y-5">
              {stats.redirectTo && (
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950">
                  <AlertTriangle size={14} className="shrink-0 text-amber-700" />
                  <span>
                    <strong>Chế độ thử nghiệm Email:</strong> mọi email gửi ra đều được chuyển hướng về{' '}
                    <span className="mono font-semibold">{stats.redirectTo}</span> (không gửi tới người nhận thật).
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 bg-white border border-slate-200 rounded-lg text-xs">
                <span>
                  <span className="text-slate-500 mr-1.5">Provider</span>
                  <strong className="mono uppercase text-slate-800">{stats.provider}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleTabChange('schedule')}
                  className="inline-flex items-center gap-1.5 cursor-pointer hover:underline"
                  title="Bấm để chỉnh lịch nhắc hạn tự động"
                >
                  <span className="text-slate-500">Lịch tự động</span>
                  <Tag tone={schedule.frequency === 'manual' ? 'neutral' : 'info'}>{currentFreqMeta.short}</Tag>
                </button>
                {schedule.staffDigestMode && <Tag tone="success">Digest CTSV</Tag>}
                {!stats.autoDrain && <Tag tone="warning">Xả thủ công</Tag>}
                <span className="tabular ml-auto flex flex-wrap items-center gap-x-5 gap-y-1">
                  <span>
                    <span className="text-slate-500 mr-1.5">Hôm nay</span>
                    <strong className="text-[#034ea1]">{stats.sentToday} / {stats.dailyCap}</strong>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1.5">Chờ gửi</span>
                    <strong className="text-amber-700">{stats.queued}</strong>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1.5">Đã gửi</span>
                    <strong className="text-emerald-700">{stats.sent}</strong>
                  </span>
                  {stats.failed > 0 && (
                    <span>
                      <span className="text-slate-500 mr-1.5">Lỗi</span>
                      <strong className="text-rose-700">{stats.failed}</strong>
                    </span>
                  )}
                  <span>
                    <span className="text-slate-500 mr-1.5">Chỉ web</span>
                    <strong className="text-slate-700">{stats.websiteOnly}</strong>
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <Panel className="lg:col-span-4 p-5 space-y-3.5">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Gửi thông báo</h2>
                  <form onSubmit={handleSend} className="space-y-3">
                    <Field label="Người nhận">
                      <select value={compose.targetGroup} onChange={(e) => setCompose({ ...compose, targetGroup: e.target.value })}>
                        <option value="all_active_phds">Toàn bộ NCS đang học</option>
                        <option value="all_supervisors">Toàn bộ CBHD</option>
                        <option value="all_staff">Phòng CTSV</option>
                        <option value="custom">Email thủ công</option>
                      </select>
                    </Field>
                    {compose.targetGroup === 'custom' && (
                      <Field label="Danh sách Email (dấu phẩy hoặc xuống dòng)">
                        <textarea
                          rows={2}
                          placeholder="ten@vnu.edu.vn"
                          value={compose.customEmails}
                          onChange={(e) => setCompose({ ...compose, customEmails: e.target.value })}
                        />
                      </Field>
                    )}
                    <Field label="Kênh gửi">
                      <select value={compose.delivery_mode} onChange={(e) => setCompose({ ...compose, delivery_mode: e.target.value })}>
                        <option value="website_and_email">Website + Email</option>
                        <option value="website_only">Chỉ Website</option>
                      </select>
                    </Field>
                    <Field label="Tiêu đề" required>
                      <input required value={compose.subject} onChange={(e) => setCompose({ ...compose, subject: e.target.value })} />
                    </Field>
                    <Field label="Nội dung" required>
                      <textarea rows={3} required value={compose.body} onChange={(e) => setCompose({ ...compose, body: e.target.value })} />
                    </Field>
                    <Button type="submit" variant="primary" leadingIcon={<Send size={13} />} disabled={busy} className="w-full">
                      Gửi thông báo
                    </Button>
                  </form>
                </Panel>

                <Panel className="lg:col-span-8 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                    <h2 className="font-display text-sm font-semibold text-slate-900">Hàng đợi & Lịch sử gửi</h2>

                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <Button
                          size="sm"
                          variant="secondary"
                          leadingIcon={<Trash2 size={13} />}
                          disabled={busy || (stats?.total || 0) === 0}
                        >
                          Dọn / Xóa
                          <ChevronDown size={12} className="text-slate-400" />
                        </Button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={6}
                          className="z-50 min-w-[270px] rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs"
                        >
                          <DropdownMenu.Item
                            disabled={pendingCount === 0}
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'queued_failed',
                                action: 'cancel_to_web',
                                title: `Hủy chờ gửi ${pendingCount} email`,
                                description:
                                  'Chuyển toàn bộ tin Chờ gửi / Lỗi sang Chỉ web (dừng gửi email ngay nhưng giữ chống trùng để lần quét sau không tạo lại).',
                                confirmLabel: 'Chuyển sang Chỉ web',
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-slate-100 text-slate-800 cursor-pointer outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Ban size={13} className="text-amber-700" />
                              Hủy chờ gửi → Chỉ web
                            </span>
                            <span className="mono text-[11px] text-slate-500">{pendingCount}</span>
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={pendingCount === 0}
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'queued_failed',
                                action: 'delete',
                                title: `Xóa vĩnh viễn ${pendingCount} tin Chờ gửi / Lỗi`,
                                description:
                                  'Xóa hẳn các tin Chờ gửi và Lỗi khỏi CSDL. Lưu ý: nếu là nhắc hạn trong kỳ hiện tại, lần quét sau có thể tạo lại.',
                                confirmLabel: 'Xóa vĩnh viễn',
                                danger: true,
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-rose-50 text-rose-700 cursor-pointer outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Trash2 size={13} />
                              Xóa tin Chờ gửi / Lỗi
                            </span>
                            <span className="mono text-[11px]">{pendingCount}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />

                          <DropdownMenu.Item
                            disabled={(stats?.websiteOnly || 0) === 0}
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'website_only',
                                action: 'delete',
                                title: `Xóa ${stats?.websiteOnly || 0} bản ghi Chỉ web`,
                                description:
                                  'Xóa vĩnh viễn toàn bộ thông báo trạng thái Chỉ web (cũng gỡ khỏi hộp thư web). Lưu ý: nhắc hạn kỳ hiện tại có thể được tạo lại nếu bạn bấm Quét nhắc hạn.',
                                confirmLabel: 'Xóa lịch sử Chỉ web',
                                danger: true,
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-slate-100 text-slate-700 cursor-pointer outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                          >
                            <span>Xóa lịch sử Chỉ web</span>
                            <span className="mono text-[11px] text-slate-500">{stats?.websiteOnly || 0}</span>
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={(stats?.sent || 0) === 0}
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'sent',
                                action: 'delete',
                                title: `Xóa ${stats?.sent || 0} bản ghi Đã gửi`,
                                description:
                                  'Dọn sạch lịch sử email Đã gửi (phù hợp sau khi chạy thử nghiệm). Lưu ý: xóa log nhắc hạn kỳ này sẽ xóa mã chống trùng của kỳ này.',
                                confirmLabel: 'Xóa lịch sử Đã gửi',
                                danger: true,
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-slate-100 text-slate-700 cursor-pointer outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                          >
                            <span>Xóa lịch sử Đã gửi</span>
                            <span className="mono text-[11px] text-slate-500">{stats?.sent || 0}</span>
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'older_30d',
                                action: 'delete',
                                title: 'Xóa thông báo cũ hơn 30 ngày',
                                description: 'Xóa vĩnh viễn tất cả bản ghi thông báo tạo trước đây hơn 30 ngày (an toàn, không ảnh hưởng chống trùng tháng này).',
                                confirmLabel: 'Xóa bản ghi > 30 ngày',
                                danger: true,
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-slate-100 text-slate-700 cursor-pointer outline-none"
                          >
                            <span>Xóa bản ghi cũ hơn 30 ngày</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />

                          <DropdownMenu.Item
                            onSelect={() =>
                              openScopeConfirm({
                                scope: 'all',
                                action: 'delete',
                                title: `Xóa toàn bộ ${stats?.total || 0} thông báo`,
                                description:
                                  'Cảnh báo: thao tác này xóa trắng toàn bộ hàng đợi, lịch sử gửi và hộp thư thông báo của mọi người dùng (không thể hoàn tác).',
                                confirmLabel: 'Xóa trắng toàn bộ',
                                danger: true,
                              })
                            }
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded hover:bg-rose-50 text-rose-700 font-medium cursor-pointer outline-none"
                          >
                            <span>Xóa toàn bộ hàng đợi & lịch sử</span>
                            <span className="mono text-[11px]">{stats?.total || 0}</span>
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>

                  <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl<QueueFilter>
                      value={queueFilter}
                      onChange={setQueueFilter}
                      items={[
                        { value: 'all', label: 'Tất cả', count: stats?.total || 0 },
                        { value: 'queued', label: 'Chờ gửi', count: stats?.queued || 0 },
                        { value: 'failed', label: 'Lỗi', count: stats?.failed || 0 },
                        { value: 'sent', label: 'Đã gửi', count: stats?.sent || 0 },
                        { value: 'website_only', label: 'Chỉ web', count: stats?.websiteOnly || 0 },
                      ]}
                    />
                  </div>

                  {selectedIds.size > 0 && (
                    <div className="px-4 py-2 border-b border-[#034ea1]/20 bg-[#eff5fc]/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#034ea1] tabular">Đã chọn {selectedIds.size} dòng</span>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => setSelectedIds(new Set())}>
                          Bỏ chọn
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleSelectedAction('cancel_to_web')}>
                          Hủy gửi → Chỉ web
                        </Button>
                        <Button size="sm" variant="danger" leadingIcon={<Trash2 size={12} />} onClick={() => handleSelectedAction('delete')}>
                          Xóa ({selectedIds.size})
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="overflow-x-auto max-h-[440px]">
                    <table className="uet-table">
                      <thead>
                        <tr>
                          <th className="pl-4 pr-2 py-2.5 w-8">
                            <input
                              type="checkbox"
                              checked={allVisibleSelected}
                              onChange={toggleAllVisible}
                              aria-label="Chọn tất cả thông báo đang hiển thị"
                              className="cursor-pointer"
                            />
                          </th>
                          <th className="px-2 py-2.5">Người nhận</th>
                          <th className="px-3 py-2.5">Tiêu đề</th>
                          <th className="px-3 py-2.5">Trạng thái</th>
                          <th className="px-3 py-2.5 text-right">Thời điểm</th>
                          <th className="pl-1 pr-3 py-2.5 w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                              Không có bản ghi nào trong nhóm này.
                            </td>
                          </tr>
                        ) : (
                          items.map((n: any) => {
                            const id = Number(n.id);
                            return (
                              <tr key={id}>
                                <td className="pl-4 pr-2 py-2.5">
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.has(id)}
                                    onChange={() => toggleOne(id)}
                                    aria-label={`Chọn thông báo ${n.subject}`}
                                    className="cursor-pointer"
                                  />
                                </td>
                                <td className="px-2 py-2.5 mono text-[11px] text-slate-600 whitespace-nowrap">{n.recipient_email}</td>
                                <td className="px-3 py-2.5 text-xs text-slate-900 max-w-[260px]">
                                  <div className="truncate" title={n.subject}>{n.subject}</div>
                                  {n.error && (
                                    <div className="text-[11px] text-rose-700 truncate mt-0.5" title={n.error}>
                                      {n.error}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <StatusDot
                                    tone={
                                      n.status === 'sent'
                                        ? 'success'
                                        : n.status === 'failed'
                                          ? 'error'
                                          : n.status === 'queued'
                                            ? 'warning'
                                            : 'neutral'
                                    }
                                  >
                                    {STATUS_LABELS[n.status] || n.status}
                                  </StatusDot>
                                </td>
                                <td className="px-3 py-2.5 text-right mono text-[11px] text-slate-500 whitespace-nowrap">
                                  {formatDateTimeVN(n.created_at)}
                                </td>
                                <td className="pl-1 pr-3 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
                                        toast.success('Đã xóa thông báo.');
                                        await loadAdminData();
                                        await onUnreadChanged();
                                      } catch (err: any) {
                                        toast.error(err.message);
                                      }
                                    }}
                                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    title="Xóa dòng này"
                                    aria-label={`Xóa thông báo ${n.subject}`}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              </div>
            </div>
          ) : null}
        </>
      )}

      {tab === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Panel className="lg:col-span-4 divide-y divide-slate-100 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display text-sm font-semibold text-slate-900">
              Danh sách mẫu ({templates.length})
            </div>
            {templates.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">Chưa có mẫu email.</div>
            ) : (
              templates.map((t) => (
                <button
                  key={t.code}
                  type="button"
                  onClick={() => setSelectedTpl(t)}
                  className={`w-full px-4 py-3 text-left text-xs cursor-pointer transition-colors ${
                    selectedTpl?.code === t.code ? 'bg-[#eff5fc]/80 border-l-2 border-l-[#034ea1]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{t.name}</span>
                    {!t.active && <Tag tone="neutral">Đang tắt</Tag>}
                  </div>
                  <div className="mono text-[11px] text-slate-500 mt-0.5">{t.code}</div>
                </button>
              ))
            )}
          </Panel>

          <Panel className="lg:col-span-8 p-5 space-y-4">
            {selectedTpl ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900">{selectedTpl.name}</h2>
                  <Button
                    size="sm"
                    variant="secondary"
                    leadingIcon={<Send size={12} />}
                    disabled={testingTpl}
                    onClick={async () => {
                      setTestingTpl(true);
                      try {
                        const res = await apiFetch<{ sentTo: string }>(`/api/settings/email-templates/${selectedTpl.code}/test`, {
                          method: 'POST',
                        });
                        toast.success(`Đã gửi bản thử tới ${res.sentTo}.`);
                        await onUnreadChanged();
                      } catch (err: any) {
                        toast.error(err.message);
                      } finally {
                        setTestingTpl(false);
                      }
                    }}
                  >
                    {testingTpl ? 'Đang gửi thử...' : 'Gửi thử cho tôi'}
                  </Button>
                </div>
                <Field label="Tiêu đề (biến: {{full_name}}, {{phd_code}}, {{deadline}}, {{days_label}})">
                  <input
                    value={selectedTpl.subject_template}
                    onChange={(e) => setSelectedTpl({ ...selectedTpl, subject_template: e.target.value })}
                  />
                </Field>
                <Field label="Nội dung">
                  <textarea
                    rows={6}
                    value={selectedTpl.body_template}
                    onChange={(e) => setSelectedTpl({ ...selectedTpl, body_template: e.target.value })}
                  />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTpl.active)}
                      onChange={(e) => setSelectedTpl({ ...selectedTpl, active: e.target.checked ? 1 : 0 })}
                    />
                    Kích hoạt mẫu tự động này
                  </label>
                  <Button
                    variant="primary"
                    leadingIcon={<Save size={13} />}
                    disabled={savingTpl}
                    onClick={async () => {
                      setSavingTpl(true);
                      try {
                        await apiFetch(`/api/settings/email-templates/${selectedTpl.code}`, {
                          method: 'PUT',
                          body: JSON.stringify(selectedTpl),
                        });
                        await loadTemplates();
                        toast.success('Đã lưu mẫu email.');
                      } catch (err: any) {
                        toast.error(err.message);
                      } finally {
                        setSavingTpl(false);
                      }
                    }}
                  >
                    {savingTpl ? 'Đang lưu...' : 'Lưu mẫu'}
                  </Button>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500">Chọn một mẫu email bên trái để chỉnh sửa.</div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'schedule' && (
        <form id="reminder-schedule-form" onSubmit={handleSaveSchedule} className="space-y-5 max-w-4xl">
          <Panel className="p-5 space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">Tần suất quét & gửi nhắc hạn tự động</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Điều khiển trực tiếp tác vụ Cron hằng ngày (07:05 giờ VN). Khi chọn <strong>Thủ công</strong>, hệ thống không tự gửi email cho tới khi bạn chủ động thao tác.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {FREQUENCY_OPTIONS.map((opt) => {
                const active = schedule.frequency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSchedule({ ...schedule, frequency: opt.value })}
                    className={`px-3.5 py-3 rounded-md border text-left cursor-pointer transition-colors ${
                      active
                        ? 'border-[#034ea1] bg-[#eff5fc]/80 ring-1 ring-[#034ea1]'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 mt-1 leading-snug">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel className="p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-slate-900">Chống spam & Quy tắc gửi</h2>
            <div className="space-y-3 text-xs text-slate-700">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={schedule.staffDigestMode}
                  onChange={(e) => setSchedule({ ...schedule, staffDigestMode: e.target.checked })}
                />
                <span>
                  <strong className="text-slate-900">Gộp 1 email tổng hợp (Digest) cho Phòng CTSV</strong>
                  <span className="block text-slate-500 mt-0.5">
                    Thay vì gửi hàng chục email rời rạc mỗi khi có NCS đến hạn hoặc thêm admin mới, mỗi cán bộ CTSV chỉ nhận 1 email bảng tổng hợp duy nhất (gồm PBĐL Mật, Sắp đến hạn, Quá hạn).
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={schedule.notifyPhdAndSupervisors}
                  onChange={(e) => setSchedule({ ...schedule, notifyPhdAndSupervisors: e.target.checked })}
                />
                <span>
                  <strong className="text-slate-900">Tạo nhắc hạn gửi tới NCS & Cán bộ hướng dẫn</strong>
                  <span className="block text-slate-500 mt-0.5">
                    Bỏ chọn nếu bạn chỉ muốn gửi Digest nội bộ cho Phòng CTSV trong giai đoạn rà soát hồ sơ.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={schedule.autoDrainQueue}
                  onChange={(e) => setSchedule({ ...schedule, autoDrainQueue: e.target.checked })}
                />
                <span>
                  <strong className="text-slate-900">Tự động xả hàng đợi định kỳ mỗi 30 phút</strong>
                  <span className="block text-slate-500 mt-0.5">
                    Khi tắt (khuyên dùng), các tin sinh ra từ nút <em>Quét nhắc hạn</em> sẽ nằm lại ở trạng thái <strong>Chờ gửi</strong> để bạn rà soát/xóa dòng không muốn rồi mới bấm <em>Gửi hàng đợi</em>.
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <Field label="Tần suất nhắc PBĐL Mật (khi không bật Digest)">
                <select
                  value={schedule.irFrequency}
                  onChange={(e) => setSchedule({ ...schedule, irFrequency: e.target.value === 'monthly' ? 'monthly' : 'weekly' })}
                >
                  <option value="weekly">Tối đa 1 lần / tuần (ISO Week)</option>
                  <option value="monthly">Tối đa 1 lần / tháng</option>
                </select>
              </Field>
              <Field label="Bỏ qua gửi email cho NCS/CBHD nếu quá hạn quá (ngày)">
                <input
                  type="number"
                  min={0}
                  max={3650}
                  value={schedule.skipOverdueOlderThanDays}
                  onChange={(e) => setSchedule({ ...schedule, skipOverdueOlderThanDays: Math.max(0, Number(e.target.value) || 0) })}
                />
              </Field>
            </div>

            <div className="flex items-start gap-2 px-3 py-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600">
              <Info size={14} className="text-[#034ea1] shrink-0 mt-0.5" />
              <span>
                Đặt số ngày = <strong>365</strong> giúp tránh gửi nhầm email cho NCS khóa cũ chưa kịp cập nhật trạng thái (nhưng vẫn liệt kê trong Digest nội bộ CTSV). Hệ thống cũng tự tôn trọng công tắc <em>Nhắc hạn đào tạo</em> trong Hồ sơ cá nhân của từng người dùng.
              </span>
            </div>
          </Panel>
        </form>
      )}

      <ConfirmDialog
        open={confirmState.open}
        onOpenChange={(o) => setConfirmState((prev) => ({ ...prev, open: o }))}
        title={confirmState.title}
        description={confirmState.description}
        danger={confirmState.danger}
        confirmLabel={confirmState.confirmLabel}
        onConfirm={confirmState.action}
      />
    </div>
  );
}

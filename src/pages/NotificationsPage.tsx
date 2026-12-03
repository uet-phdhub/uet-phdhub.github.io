import { AlertTriangle, Clock, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser, EmailTemplateItem } from '../../shared/types';
import { apiFetch } from '../shared/api';
import { formatDateTimeVN } from '../shared/format';
import { Button, ConfirmDialog, Field, PageTop, Panel, StatusDot, Tag, UnderlineTabs } from '../shared/ui';

type NotificationsAdminTab = 'dispatch' | 'templates';

const STATUS_LABELS: Record<string, string> = {
  sent: 'Đã gửi',
  queued: 'Chờ gửi',
  failed: 'Lỗi',
  website_only: 'Chỉ web',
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

  const initialTab: NotificationsAdminTab = searchParams.get('tab') === 'templates' ? 'templates' : 'dispatch';
  const [tab, setTab] = useState<NotificationsAdminTab>(initialTab);

  // Dispatch & Queue state
  const [adminData, setAdminData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const [compose, setCompose] = useState({
    targetGroup: 'all_active_phds',
    customEmails: '',
    subject: '',
    body: '',
    delivery_mode: 'website_and_email',
  });

  // Email Templates state (moved from SettingsPage)
  const [templates, setTemplates] = useState<EmailTemplateItem[]>([]);
  const [selectedTpl, setSelectedTpl] = useState<EmailTemplateItem | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [testingTpl, setTestingTpl] = useState(false);

  useEffect(() => {
    if (!isStaff) {
      navigate('/inbox', { replace: true });
    }
  }, [isStaff, navigate]);

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'templates') setTab('templates');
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
      const admRes = await apiFetch('/api/notifications/admin');
      setAdminData(admRes);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [isStaff]);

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

  useEffect(() => {
    if (tab === 'dispatch') void loadAdminData();
    else void loadTemplates();
  }, [tab, loadAdminData, loadTemplates]);

  const handleScanDeadlines = async () => {
    setBusy(true);
    try {
      const res = await apiFetch('/api/notifications/scan-deadlines', { method: 'POST' });
      toast.success(`Đã quét ${res.scannedPhds} hồ sơ: +${res.notificationsCreated} nhắc hạn.`);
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
      const res = await apiFetch('/api/notifications/process-queue', { method: 'POST' });
      toast.info(res.message || `Gửi ${res.sent}, lỗi ${res.failed}.`);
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
      const res = await apiFetch('/api/notifications/send', {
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

  if (!isStaff) return null;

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
              {adminData?.stats?.failed > 0 && (
                <Button
                  size="sm"
                  variant="tinted-warning"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await apiFetch('/api/notifications/retry-failed', { method: 'POST' });
                      toast.success(`Đã đưa ${res.requeued} email lỗi về hàng đợi.`);
                      await loadAdminData();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Thử gửi lại lỗi ({adminData.stats.failed})
                </Button>
              )}
              {(adminData?.stats?.queued > 0 || adminData?.stats?.failed > 0) && (
                <Button
                  size="sm"
                  variant="secondary"
                  leadingIcon={<Trash2 size={13} />}
                  disabled={busy}
                  onClick={() => setConfirmClearOpen(true)}
                >
                  Dọn hàng đợi ({(adminData?.stats?.queued || 0) + (adminData?.stats?.failed || 0)})
                </Button>
              )}
              <Button size="sm" variant="primary" leadingIcon={<RefreshCw size={13} />} disabled={busy} onClick={handleDrainQueue}>
                Gửi hàng đợi
              </Button>
            </>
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
            count: (adminData?.stats?.queued || 0) + (adminData?.stats?.failed || 0) || undefined,
          },
          { value: 'templates', label: 'Mẫu Email tự động', count: templates.length || undefined },
        ]}
      />

      {tab === 'dispatch' && (
        <>
          {loading && !adminData ? (
            <Panel className="p-8 text-center text-xs text-slate-500">Đang tải trạng thái cổng thông báo...</Panel>
          ) : adminData ? (
            <div className="space-y-5">
              {adminData.stats.redirectTo && (
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950">
                  <AlertTriangle size={14} className="shrink-0 text-amber-700" />
                  <span>
                    <strong>Chế độ thử nghiệm Email:</strong> mọi email gửi ra đều được chuyển hướng về{' '}
                    <span className="mono font-semibold">{adminData.stats.redirectTo}</span> (không gửi tới người nhận thật).
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 bg-white border border-slate-200 rounded-lg text-xs">
                <span>
                  <span className="text-slate-500 mr-1.5">Provider</span>
                  <strong className="mono uppercase text-slate-800">{adminData.stats.provider}</strong>
                </span>
                {adminData.stats.autoDrain === false && <Tag tone="warning">Gửi thủ công</Tag>}
                <span className="tabular">
                  <span className="text-slate-500 mr-1.5">Hôm nay</span>
                  <strong className="text-[#034ea1]">{adminData.stats.sentToday} / {adminData.stats.dailyCap}</strong>
                </span>
                <span className="tabular">
                  <span className="text-slate-500 mr-1.5">Chờ gửi</span>
                  <strong className="text-amber-700">{adminData.stats.queued}</strong>
                </span>
                <span className="tabular">
                  <span className="text-slate-500 mr-1.5">Đã gửi</span>
                  <strong className="text-emerald-700">{adminData.stats.sent}</strong>
                </span>
                {adminData.stats.failed > 0 && (
                  <span className="tabular">
                    <span className="text-slate-500 mr-1.5">Lỗi</span>
                    <strong className="text-rose-700">{adminData.stats.failed}</strong>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <Panel className="lg:col-span-5 p-5 space-y-3.5">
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
                      <Field label="Danh sách Email (phân tách bằng dấu phẩy hoặc xuống dòng)">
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

                <Panel className="lg:col-span-7 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h2 className="font-display text-sm font-semibold text-slate-900">Hàng đợi & Lịch sử gửi gần đây</h2>
                  </div>
                  <div className="overflow-x-auto max-h-[420px]">
                    <table className="uet-table">
                      <thead>
                        <tr>
                          <th className="px-4 py-2.5">Người nhận</th>
                          <th className="px-3 py-2.5">Tiêu đề</th>
                          <th className="px-3 py-2.5">Trạng thái</th>
                          <th className="px-4 py-2.5 text-right">Thời điểm</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(adminData.items || []).length === 0 ? (
                          <tr><td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">Chưa có bản ghi.</td></tr>
                        ) : (
                          adminData.items.map((n: any) => (
                            <tr key={n.id}>
                              <td className="px-4 py-2.5 mono text-[11px] text-slate-600">{n.recipient_email}</td>
                              <td className="px-3 py-2.5 text-xs text-slate-900 max-w-[260px]">
                                <div className="truncate" title={n.subject}>{n.subject}</div>
                                {n.error && (
                                  <div className="text-[11px] text-rose-700 truncate mt-0.5" title={n.error}>
                                    {n.error}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                <StatusDot tone={n.status === 'sent' ? 'success' : n.status === 'failed' ? 'error' : n.status === 'queued' ? 'warning' : 'neutral'}>
                                  {STATUS_LABELS[n.status] || n.status}
                                </StatusDot>
                              </td>
                              <td className="px-4 py-2.5 text-right mono text-[11px] text-slate-500 whitespace-nowrap">{formatDateTimeVN(n.created_at)}</td>
                            </tr>
                          ))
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

      <ConfirmDialog
        open={confirmClearOpen}
        onOpenChange={setConfirmClearOpen}
        title="Dọn hàng đợi email chờ / lỗi"
        description="Toàn bộ thông báo đang chờ gửi email hoặc bị lỗi sẽ chuyển sang trạng thái 'Chỉ web' (vẫn hiển thị trên hệ thống nhưng không gửi email ra ngoài)."
        confirmLabel="Chuyển sang Chỉ web"
        onConfirm={async () => {
          const res = await apiFetch<{ cleared: number }>('/api/notifications/clear-queue', { method: 'POST' });
          toast.success(`Đã chuyển ${res.cleared} thông báo sang chế độ Chỉ web.`);
          await loadAdminData();
        }}
      />
    </div>
  );
}

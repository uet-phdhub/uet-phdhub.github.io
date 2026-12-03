import { CheckCheck, ExternalLink, Settings } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser } from '../../shared/types';
import { apiFetch } from '../shared/api';
import { formatDateTimeVN } from '../shared/format';
import { Button, PageTop, Panel, SegmentedControl, Tag } from '../shared/ui';

export function InboxPage({
  user,
  onUnreadChanged,
}: {
  user: AuthUser;
  onUnreadChanged: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busy, setBusy] = useState(false);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: any[] }>('/api/notifications/my?limit=100');
      setItems(res.items || []);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInbox();
  }, [loadInbox]);

  const unreadCount = useMemo(() => items.filter((n) => !n.is_read).length, [items]);
  const visibleItems = useMemo(
    () => (filter === 'unread' ? items.filter((n) => !n.is_read) : items),
    [items, filter]
  );

  const markRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, is_read: 1 } : it)));
    await onUnreadChanged();
  };

  const markAllRead = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((it) => ({ ...it, is_read: 1 })));
      await onUnreadChanged();
      toast.success('Đã đánh dấu đã đọc tất cả thông báo.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageTop
        title="Hộp thư cá nhân"
        meta={user.email}
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Settings size={13} />}
              onClick={() => navigate('/profile')}
            >
              Tùy chọn nhận email
            </Button>
            {unreadCount > 0 && (
              <Button
                size="sm"
                variant="primary"
                leadingIcon={<CheckCheck size={13} />}
                disabled={busy}
                onClick={markAllRead}
              >
                Đánh dấu đã đọc tất cả ({unreadCount})
              </Button>
            )}
          </>
        }
      />

      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl<'all' | 'unread'>
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'all', label: `Tất cả (${items.length})` },
              { value: 'unread', label: `Chưa đọc (${unreadCount})` },
            ]}
          />
          <span className="text-xs text-slate-500">Hiển thị tối đa 100 thông báo gần nhất</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Đang tải hộp thư...</div>
        ) : visibleItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            {filter === 'unread' ? 'Bạn đã đọc hết mọi thông báo.' : 'Hộp thư của bạn chưa có thông báo nào.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleItems.map((n) => (
              <div
                key={n.id}
                className={`px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs ${
                  n.is_read ? 'bg-white' : 'bg-[#eff5fc]/50'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {!n.is_read && <Tag tone="info">Mới</Tag>}
                    <span className="font-semibold text-slate-900">{n.subject}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed whitespace-pre-line">{n.body}</p>
                  <div className="mono text-[11px] text-slate-500">{formatDateTimeVN(n.created_at)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {n.phd_student_id ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      leadingIcon={<ExternalLink size={12} />}
                      onClick={() => {
                        if (!n.is_read) void markRead(n.id);
                        navigate(`/ncs/${n.phd_student_id}`);
                      }}
                    >
                      Hồ sơ NCS
                    </Button>
                  ) : null}
                  {!n.is_read && (
                    <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                      Đã đọc
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ArrowRight, Bell, CheckCheck, ExternalLink, Inbox, Settings } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser } from '../../shared/types';
import { apiFetch, getCachedApi } from '../shared/api';
import { formatDateTimeVN } from '../shared/format';

export function InboxPopover({
  user,
  unreadCount,
  onUnreadChanged,
}: {
  user: AuthUser;
  unreadCount: number;
  onUnreadChanged: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);
  const [items, setItems] = useState<any[]>(() => getCachedApi<{ items: any[] }>('/api/notifications/my?limit=8')?.items || []);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const loadRecent = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: any[] }>('/api/notifications/my?limit=8');
      setItems(res.items || []);
    } catch {
      // keep existing items
    } finally {
      setLoading(false);
    }
  }, []);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      void loadRecent();
    }
  };

  const handleMarkAllRead = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setMarkingAll(true);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((it) => ({ ...it, is_read: 1 })));
      await onUnreadChanged();
      toast.success('Đã đánh dấu đã đọc tất cả.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setMarkingAll(false);
    }
  };

  const handleItemClick = async (item: any) => {
    setOpen(false);
    if (!item.is_read) {
      try {
        await apiFetch(`/api/notifications/${item.id}/read`, { method: 'POST' });
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, is_read: 1 } : it)));
        await onUnreadChanged();
      } catch {}
    }
    if (item.phd_student_id) {
      navigate(`/ncs/${item.phd_student_id}`);
    } else {
      navigate('/inbox');
    }
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={handleOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="relative w-9 h-9 rounded-md hover:bg-white/15 inline-flex items-center justify-center text-white transition-colors cursor-pointer"
          title="Hộp thư cá nhân"
          aria-label={unreadCount > 0 ? `Hộp thư cá nhân (${unreadCount} chưa đọc)` : 'Hộp thư cá nhân'}
        >
          <Bell size={16} />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-none inline-flex items-center justify-center ring-2 ring-[#075fc7] tabular">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-[min(380px,calc(100vw-24px))] rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden text-xs"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div className="min-w-0">
              <div className="font-display text-[13px] font-semibold text-slate-900 flex items-center gap-1.5">
                <Inbox size={14} className="text-[#034ea1] shrink-0" />
                <span>Hộp thư của bạn</span>
                {unreadCount > 0 && (
                  <span className="tabular text-[11px] font-semibold px-1.5 py-0.2 rounded-full bg-[#eff5fc] text-[#034ea1]">
                    {unreadCount} mới
                  </span>
                )}
              </div>
              <div className="mono text-[11px] text-slate-500 truncate mt-0.5">{user.email}</div>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#034ea1] hover:underline cursor-pointer shrink-0 disabled:opacity-50"
              >
                <CheckCheck size={13} />
                <span>Đọc hết</span>
              </button>
            )}
          </div>

          <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">Đang tải hộp thư...</div>
            ) : items.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                Hộp thư hiện tại đang trống.
              </div>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleItemClick(n)}
                  className={`w-full px-3.5 py-2.5 text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                    n.is_read ? 'bg-white hover:bg-slate-50' : 'bg-[#eff5fc]/55 hover:bg-[#eff5fc]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      n.is_read ? 'bg-transparent' : 'bg-[#034ea1]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className={`text-xs leading-snug line-clamp-1 ${n.is_read ? 'font-medium text-slate-800' : 'font-semibold text-slate-900'}`}>
                      {n.subject}
                    </div>
                    <div className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                      {n.body}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="mono text-[10px] text-slate-500">{formatDateTimeVN(n.created_at)}</span>
                      {n.phd_student_id ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#034ea1]">
                          Hồ sơ NCS <ExternalLink size={10} />
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="px-3.5 py-2 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/profile');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Settings size={12} />
              <span>Tùy chọn nhận email</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/inbox');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#034ea1] hover:underline cursor-pointer"
            >
              <span>Xem toàn bộ hộp thư</span>
              <ArrowRight size={12} />
            </button>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

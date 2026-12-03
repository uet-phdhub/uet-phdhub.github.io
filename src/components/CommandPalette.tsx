import { Command } from 'cmdk';
import {
  Bell,
  Calculator,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  Inbox,
  LayoutDashboard,
  Search,
  Settings,
  UserCircle,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { matchesVietnameseQuery } from '../../shared/text';
import type { AuthUser } from '../../shared/types';
import { apiFetch, getCachedApi } from '../shared/api';

export function CommandPalette({
  open,
  onOpenChange,
  user,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AuthUser;
}) {
  const navigate = useNavigate();
  const isStaff = user.role === 'admin' || user.role === 'staff';
  const [query, setQuery] = useState('');
  const [phds, setPhds] = useState<any[]>(() => getCachedApi<{ items: any[] }>('/api/phd-students')?.items || []);
  const [scientists, setScientists] = useState<any[]>(
    () => getCachedApi<{ items: any[] }>('/api/scientists?listType=all')?.items || []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const controller = new AbortController();
    const cachedPhds = getCachedApi<{ items: any[] }>('/api/phd-students');
    if (cachedPhds?.items) setPhds(cachedPhds.items);
    apiFetch<{ items: any[] }>('/api/phd-students', { signal: controller.signal })
      .then((d) => setPhds(d.items || []))
      .catch(() => {});

    if (isStaff) {
      const cachedScis = getCachedApi<{ items: any[] }>('/api/scientists?listType=all');
      if (cachedScis?.items) setScientists(cachedScis.items);
      apiFetch<{ items: any[] }>('/api/scientists?listType=all', { signal: controller.signal })
        .then((d) => setScientists(d.items || []))
        .catch(() => {});
    }
    return () => controller.abort();
  }, [open, isStaff]);

  const navShortcuts = useMemo(() => {
    const list: Array<{
      to: string;
      label: string;
      keywords: string;
      icon: 'dash' | 'ncs' | 'sci' | 'progress' | 'req' | 'pay' | 'excel' | 'inbox' | 'profile' | 'me' | 'sup' | 'notif' | 'settings';
    }> = [];
    if (isStaff) {
      list.push(
        { to: '/', label: 'Tổng quan Phòng CTSV', keywords: 'tong quan dashboard', icon: 'dash' },
        { to: '/ncs', label: 'Danh sách Nghiên cứu sinh', keywords: 'nghien cuu sinh ncs phd', icon: 'ncs' },
        { to: '/scientists', label: 'Nhà khoa học & Hội đồng', keywords: 'nha khoa hoc can bo hoi dong cbhd pbdl', icon: 'sci' },
        { to: '/progress', label: 'Đợt báo cáo tiến độ', keywords: 'tien do dot bao cao nhac nop', icon: 'progress' },
        { to: '/requests', label: 'Phê duyệt yêu cầu điện tử', keywords: 'phe duyet yeu cau gia han bao luu', icon: 'req' },
        { to: '/payments', label: 'Thù lao, Đơn giá & Thuế TNCN', keywords: 'thu lao thanh toan don gia thue tncn', icon: 'pay' },
        { to: '/reports', label: 'Báo cáo & Nhập/Xuất Excel', keywords: 'bao cao excel import export', icon: 'excel' },
        { to: '/notifications', label: 'Quản lý & Cài đặt Thông báo, Mẫu Email', keywords: 'quan ly cai dat thong bao mau email hang doi nhac han', icon: 'notif' }
      );
    }
    list.push({ to: '/inbox', label: 'Hộp thư cá nhân', keywords: 'hop thu ca nhan inbox chua doc chuong', icon: 'inbox' });
    list.push({ to: '/profile', label: 'Hồ sơ cá nhân & Bảo mật', keywords: 'ho so ca nhan bao mat phien', icon: 'profile' });
    if (user.phd_student_id) {
      list.push({ to: '/me', label: 'Cổng Nghiên cứu sinh (/me)', keywords: 'cong nghien cuu sinh me', icon: 'me' });
    }
    if (user.scientist_id) {
      list.push({ to: '/supervisor', label: 'Trang Cán bộ hướng dẫn', keywords: 'trang cbhd huong dan', icon: 'sup' });
    }
    if (user.role === 'admin' || user.role === 'staff') {
      list.push({ to: '/settings', label: 'Quản trị & Quy chế 3638', keywords: 'quan tri cai dat quy che 3638', icon: 'settings' });
    }
    return list.filter((it) => matchesVietnameseQuery(query, [it.label, it.keywords]));
  }, [isStaff, user.phd_student_id, user.scientist_id, user.role, query]);

  // Accent-insensitive filtering across 100% of loaded PhDs & Scientists BEFORE capping display count
  const matchedPhds = useMemo(() => {
    const filtered = query.trim()
      ? phds.filter((p) =>
          matchesVietnameseQuery(query, [
            p.phd_code,
            p.full_name,
            p.dissertation_title,
            p.adjusted_dissertation_title,
            p.faculty_name,
            p.faculty_short_name,
            p.major_name,
            p.cohort,
            ...(p.supervisions || []).map((s: any) => s.full_name),
          ])
        )
      : phds;
    return filtered.slice(0, 15);
  }, [phds, query]);

  const matchedScientists = useMemo(() => {
    if (!isStaff) return [];
    const filtered = query.trim()
      ? scientists.filter((s) =>
          matchesVietnameseQuery(query, [s.full_name, s.title_display, s.work_unit, s.specialization, s.email])
        )
      : scientists;
    return filtered.slice(0, 12);
  }, [scientists, query, isStaff]);

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  if (!open) return null;

  const renderIcon = (kind: string) => {
    if (kind === 'dash') return <LayoutDashboard size={14} />;
    if (kind === 'ncs' || kind === 'me') return <GraduationCap size={14} />;
    if (kind === 'sci' || kind === 'sup') return <Users size={14} />;
    if (kind === 'progress') return <CalendarClock size={14} />;
    if (kind === 'req') return <CheckCircle2 size={14} />;
    if (kind === 'pay') return <Calculator size={14} />;
    if (kind === 'excel') return <FileSpreadsheet size={14} />;
    if (kind === 'inbox') return <Inbox size={14} />;
    if (kind === 'profile') return <UserCircle size={14} />;
    if (kind === 'notif') return <Bell size={14} />;
    return <Settings size={14} />;
  };

  const hasAnyResult = navShortcuts.length > 0 || matchedPhds.length > 0 || matchedScientists.length > 0;

  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Tra cứu nhanh UET PhDHub" shouldFilter={false}>
      <div
        className="fixed inset-0 z-60 bg-slate-900/40 flex items-start justify-center pt-[12vh] px-4"
        onClick={() => onOpenChange(false)}
      >
        <div
          className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2.5 px-3.5 border-b border-slate-200">
            <Search size={15} className="text-slate-500 shrink-0" />
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Tìm Mã NCS, Họ tên (có/không dấu), Đề tài, CBHD..."
              className="w-full h-11 text-sm bg-transparent border-0 outline-none text-slate-900 placeholder:text-slate-400"
            />
            <kbd className="text-[11px] font-mono text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">ESC</kbd>
          </div>
          <Command.List className="py-1.5">
            {!hasAnyResult && (
              <div className="py-8 text-center text-xs text-slate-500">Không tìm thấy kết quả khớp.</div>
            )}

            {navShortcuts.length > 0 && (
              <Command.Group heading="Điều hướng nhanh">
                {navShortcuts.map((item) => (
                  <Command.Item key={item.to} value={item.to} onSelect={() => go(item.to)}>
                    <span className="inline-flex items-center gap-2">
                      {renderIcon(item.icon)} {item.label}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {matchedPhds.length > 0 && (
              <Command.Group heading={`Nghiên cứu sinh (${query.trim() ? matchedPhds.length : phds.length})`}>
                {matchedPhds.map((p) => (
                  <Command.Item key={`phd-${p.id}`} value={`phd-${p.id}`} onSelect={() => go(`/ncs/${p.id}`)}>
                    <div className="min-w-0 truncate">
                      <span className="mono text-xs font-semibold text-[#034ea1] mr-2">{p.phd_code}</span>
                      <span className="font-medium text-slate-900">{p.full_name}</span>
                    </div>
                    <span className="text-xs text-slate-500 truncate max-w-[160px] shrink-0">
                      {p.faculty_short_name || p.cohort}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {matchedScientists.length > 0 && (
              <Command.Group heading={`Cán bộ / Nhà khoa học (${query.trim() ? matchedScientists.length : scientists.length})`}>
                {matchedScientists.map((s) => (
                  <Command.Item
                    key={`sci-${s.id}`}
                    value={`sci-${s.id}`}
                    onSelect={() => go(`/scientists?tab=all&search=${encodeURIComponent(s.full_name)}`)}
                  >
                    <span className="font-medium text-slate-900 truncate">
                      {s.title_display} {s.full_name}
                    </span>
                    <span className="text-xs text-slate-500 truncate max-w-[200px] shrink-0">{s.work_unit}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </div>
      </div>
    </Command.Dialog>
  );
}

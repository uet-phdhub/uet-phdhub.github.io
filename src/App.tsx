import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  Inbox,
  Loader2,
  LogOut,
  Menu,
  Search,
  UserCircle,
  WifiOff,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import type {
  AuthUser,
  CohortItem,
  FacultyItem,
  MajorItem,
  Regulation3638Config,
  RegulationVersionItem,
  SystemBannerConfig,
} from '../shared/types';
import { CommandPalette } from './components/CommandPalette';
import { AppErrorBoundary } from './components/ErrorBoundary';
import { InboxPopover } from './components/InboxPopover';
import { apiFetch, clearApiCache } from './shared/api';
import { GOOGLE_CLIENT_ID } from './shared/config';
import { Button, cn, Panel, Skeleton } from './shared/ui';

// Route-level lazy loading so initial JS stays slim (~60% reduction on first load)
const loadDashboard = () => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }));
const loadPhdList = () => import('./pages/PhdListPage').then((m) => ({ default: m.PhdListPage }));
const loadPhdDetail = () => import('./pages/PhdDetailPage').then((m) => ({ default: m.PhdDetailPage }));
const loadPhdPortal = () => import('./pages/PhdPortalPage').then((m) => ({ default: m.PhdPortalPage }));
const loadProfile = () => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage }));
const loadScientists = () => import('./pages/ScientistsPage').then((m) => ({ default: m.ScientistsPage }));
const loadProgressCycles = () => import('./pages/ProgressCyclesPage').then((m) => ({ default: m.ProgressCyclesPage }));
const loadRequests = () => import('./pages/RequestsPage').then((m) => ({ default: m.RequestsPage }));
const loadPayments = () => import('./pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage }));
const loadReportsExcel = () => import('./pages/ReportsExcelPage').then((m) => ({ default: m.ReportsExcelPage }));
const loadInbox = () => import('./pages/InboxPage').then((m) => ({ default: m.InboxPage }));
const loadNotifications = () => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }));
const loadSettings = () => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }));
const loadSupervisorPortal = () => import('./pages/SupervisorPortalPage').then((m) => ({ default: m.SupervisorPortalPage }));

const DashboardPage = lazy(loadDashboard);
const PhdListPage = lazy(loadPhdList);
const PhdDetailPage = lazy(loadPhdDetail);
const PhdPortalPage = lazy(loadPhdPortal);
const ProfilePage = lazy(loadProfile);
const ScientistsPage = lazy(loadScientists);
const ProgressCyclesPage = lazy(loadProgressCycles);
const RequestsPage = lazy(loadRequests);
const PaymentsPage = lazy(loadPayments);
const ReportsExcelPage = lazy(loadReportsExcel);
const InboxPage = lazy(loadInbox);
const NotificationsPage = lazy(loadNotifications);
const SettingsPage = lazy(loadSettings);
const SupervisorPortalPage = lazy(loadSupervisorPortal);

const prefetchedRoutes = new Set<string>();
function prefetchRoute(to: string) {
  const base = to.split('?')[0];
  if (prefetchedRoutes.has(base)) return;
  prefetchedRoutes.add(base);
  if (base === '/') loadDashboard();
  else if (base === '/ncs') loadPhdList();
  else if (base.startsWith('/ncs/')) loadPhdDetail();
  else if (base === '/me') loadPhdPortal();
  else if (base === '/profile') loadProfile();
  else if (base === '/scientists') loadScientists();
  else if (base === '/progress') loadProgressCycles();
  else if (base === '/requests') loadRequests();
  else if (base === '/payments') loadPayments();
  else if (base === '/reports' || base === '/import') loadReportsExcel();
  else if (base === '/inbox') loadInbox();
  else if (base === '/notifications') loadNotifications();
  else if (base === '/settings') loadSettings();
  else if (base === '/supervisor') loadSupervisorPortal();
}

function RouteFallback() {
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-9 w-28" />
      </div>
      <Panel className="p-5 space-y-3">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Panel>
    </div>
  );
}

export interface AppCatalogs {
  faculties: FacultyItem[];
  majors: MajorItem[];
  regulationConfig: Regulation3638Config | null;
  regulationVersions?: RegulationVersionItem[];
  cohorts?: CohortItem[];
  systemBanner?: SystemBannerConfig | null;
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị Phòng CTSV',
  staff: 'Quản trị Phòng CTSV',
  supervisor: 'Cán bộ hướng dẫn',
  phd_student: 'Nghiên cứu sinh',
};

function UetBrand() {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <img
        src={`${import.meta.env.BASE_URL}logo_uet.webp`}
        alt="Logo Trường Đại học Công nghệ - ĐHQGHN"
        className="w-9 h-9 rounded-full bg-white p-[1.5px] object-contain shrink-0 shadow-xs"
      />
      <div className="flex flex-col justify-center gap-0.5 min-w-0 select-none">
        <span className="text-[10px] leading-[13px] font-semibold tracking-[0.06em] text-white/85 uppercase truncate">
          Đại học Quốc gia Hà Nội
        </span>
        <span className="text-[14px] sm:text-[15px] leading-[20px] font-bold tracking-[0.025em] text-white uppercase truncate">
          Trường Đại học Công nghệ
        </span>
      </div>
    </div>
  );
}

function TopNavLink({ to, label, active, badge }: { to: string; label: string; active: boolean; badge?: number }) {
  return (
    <Link
      to={to}
      onMouseEnter={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      className={cn(
        'h-10 inline-flex items-center gap-1.5 px-2.5 lg:px-3 first:pl-0 text-[13px] border-b-2 transition-colors whitespace-nowrap',
        active
          ? 'border-[#034ea1] text-[#034ea1] font-semibold'
          : 'border-transparent text-slate-600 font-medium hover:text-slate-900'
      )}
    >
      <span>{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="tabular text-[11px] font-semibold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900">
          {badge}
        </span>
      )}
    </Link>
  );
}

function AuthenticatedShell({
  user,
  catalogs,
  unreadCount,
  pendingRequests,
  onRefreshCatalogs,
  onRefreshUnread,
  onTokenRefreshed,
  onLogout,
}: {
  user: AuthUser;
  catalogs: AppCatalogs;
  unreadCount: number;
  pendingRequests: number;
  onRefreshCatalogs: () => Promise<void>;
  onRefreshUnread: () => Promise<void>;
  onTokenRefreshed: (newToken: string) => void;
  onLogout: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [slowApi, setSlowApi] = useState(false);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);

  useEffect(() => {
    const onSlow = (e: Event) => setSlowApi(Boolean((e as CustomEvent)?.detail?.active));
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    window.addEventListener('phdhub-slow-api', onSlow);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('phdhub-slow-api', onSlow);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const isStaff = user.role === 'admin' || user.role === 'staff';
  const isSupervisorView =
    location.pathname.startsWith('/supervisor') || new URLSearchParams(location.search).get('view') === 'supervisor';
  const canSwitchRole = isStaff && user.is_supervisor === 1 && Boolean(user.scientist_id);

  const defaultRoute = isStaff
    ? '/'
    : user.role === 'supervisor'
      ? '/supervisor'
      : user.phd_student_id
        ? '/me'
        : '/profile';

  const navItems: Array<{ to: string; label: string; active: boolean; badge?: number }> =
    isStaff && !isSupervisorView
      ? [
          { to: '/', label: 'Tổng quan', active: location.pathname === '/' },
          { to: '/ncs', label: 'Nghiên cứu sinh', active: location.pathname.startsWith('/ncs') },
          { to: '/scientists', label: 'Nhà khoa học', active: location.pathname.startsWith('/scientists') },
          { to: '/progress', label: 'Tiến độ', active: location.pathname.startsWith('/progress') },
          { to: '/requests', label: 'Phê duyệt', active: location.pathname.startsWith('/requests'), badge: pendingRequests },
          { to: '/payments', label: 'Thù lao', active: location.pathname.startsWith('/payments') },
          { to: '/reports', label: 'Báo cáo & Excel', active: location.pathname.startsWith('/reports') },
          { to: '/notifications', label: 'Thông báo', active: location.pathname.startsWith('/notifications') },
          { to: '/settings', label: 'Quản trị', active: location.pathname.startsWith('/settings') },
        ]
      : user.role === 'supervisor' || isSupervisorView
        ? [
            { to: '/supervisor', label: 'Trang CBHD', active: location.pathname === '/supervisor' },
            { to: '/ncs?view=supervisor', label: 'NCS hướng dẫn', active: location.pathname.startsWith('/ncs') },
            { to: '/requests', label: 'Phê duyệt', active: location.pathname.startsWith('/requests'), badge: pendingRequests },
            { to: '/inbox', label: 'Hộp thư', active: location.pathname.startsWith('/inbox'), badge: unreadCount },
          ]
        : [
            ...(user.phd_student_id
              ? [
                  { to: '/me', label: 'Tổng quan', active: location.pathname === '/me' },
                  { to: `/ncs/${user.phd_student_id}`, label: 'Hồ sơ chi tiết', active: location.pathname.startsWith('/ncs') },
                ]
              : []),
            { to: '/requests', label: 'Yêu cầu', active: location.pathname.startsWith('/requests') },
            { to: '/inbox', label: 'Hộp thư', active: location.pathname.startsWith('/inbox'), badge: unreadCount },
          ];

  const banner = catalogs.systemBanner;

  return (
    <div className="min-h-screen flex flex-col bg-[#f6f8fa]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-60 focus:px-3 focus:py-2 focus:rounded-md focus:bg-[#034ea1] focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Chuyển tới nội dung chính
      </a>
      {/* Official UET Blue Header — Compact, Crisp & Responsive */}
      <header className="uet-header text-white sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden w-9 h-9 -ml-1.5 rounded-md hover:bg-white/15 inline-flex items-center justify-center text-white cursor-pointer shrink-0"
              aria-label="Mở menu điều hướng"
            >
              <Menu size={19} />
            </button>
            <Link to={defaultRoute} className="min-w-0 hover:opacity-95 transition-opacity">
              <UetBrand />
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="h-9 px-2.5 sm:px-3 rounded-md bg-white/10 hover:bg-white/18 border border-white/20 text-white text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
              title="Tìm nhanh (Ctrl + K)"
              aria-label="Tìm nhanh"
            >
              <Search size={14} className="text-white/90" />
              <span className="hidden sm:inline text-white/90 font-medium">Tìm nhanh</span>
              <kbd className="hidden lg:inline font-mono text-[11px] leading-none text-white/90 bg-white/15 border border-white/20 px-1.5 py-0.5 rounded">
                Ctrl K
              </kbd>
            </button>

            {canSwitchRole && (
              <button
                type="button"
                onClick={() => navigate(isSupervisorView ? '/' : '/supervisor')}
                className="hidden sm:inline-flex h-9 px-2.5 rounded-md bg-white/10 hover:bg-white/18 border border-white/20 text-xs font-medium text-white items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ArrowLeftRight size={13} />
                <span>{isSupervisorView ? 'Phòng CTSV' : 'Trang CBHD'}</span>
              </button>
            )}

            <InboxPopover user={user} unreadCount={unreadCount} onUnreadChanged={onRefreshUnread} />

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="h-9 pl-1.5 pr-2 rounded-md hover:bg-white/15 inline-flex items-center gap-2 text-xs text-white cursor-pointer transition-colors"
                >
                  <span className="w-6 h-6 rounded-full bg-white/20 text-xs font-semibold flex items-center justify-center shrink-0">
                    {user.name.trim().slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden md:inline font-medium max-w-[150px] truncate">{user.name}</span>
                  <ChevronDown size={13} className="text-white/80" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={8} className="z-50 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs">
                  <div className="px-2.5 py-2 border-b border-slate-100 mb-1">
                    <div className="font-semibold text-slate-900 truncate">{user.name}</div>
                    <div className="text-xs text-slate-500 truncate">{ROLE_LABELS[user.role] || user.role}</div>
                  </div>
                  <DropdownMenu.Item
                    onSelect={() => navigate('/profile')}
                    className="flex items-center gap-2 px-2.5 py-2 rounded text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                  >
                    <UserCircle size={14} />
                    <span>Hồ sơ cá nhân</span>
                  </DropdownMenu.Item>
                  {canSwitchRole && (
                    <DropdownMenu.Item
                      onSelect={() => navigate(isSupervisorView ? '/' : '/supervisor')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                    >
                      <ArrowLeftRight size={14} />
                      <span>{isSupervisorView ? 'Về Phòng CTSV' : 'Sang Trang CBHD'}</span>
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item
                    onSelect={onLogout}
                    className="flex items-center gap-2 px-2.5 py-2 rounded text-rose-700 hover:bg-rose-50 cursor-pointer outline-none"
                  >
                    <LogOut size={14} />
                    <span>Đăng xuất</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>

        {/* Desktop & Tablet Horizontal Navigation Strip — Aligned Pixel-for-Pixel with Logo & PageTop */}
        <nav className="hidden md:block bg-white border-b border-slate-200 text-slate-800" aria-label="Điều hướng chính">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {navItems.map((item) => (
              <TopNavLink key={item.to} to={item.to} label={item.label} active={item.active} badge={item.badge} />
            ))}
          </div>
        </nav>
      </header>

      {/* Mobile Navigation Drawer (< md) */}
      <DialogPrimitive.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="uet-overlay md:hidden" />
          <DialogPrimitive.Content className="uet-mobile-nav-drawer md:hidden">
            <div className="uet-header text-white px-4 h-14 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src={`${import.meta.env.BASE_URL}logo_uet.webp`}
                  alt="Logo UET"
                  className="w-7 h-7 rounded-full bg-white p-[1px] object-contain shrink-0"
                />
                <span className="text-xs font-bold tracking-wide uppercase truncate">Trường ĐH Công nghệ</span>
              </div>
              <DialogPrimitive.Close
                aria-label="Đóng menu"
                className="w-8 h-8 rounded-md hover:bg-white/15 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <X size={16} />
              </DialogPrimitive.Close>
            </div>
            <div className="p-3 flex-1 overflow-y-auto space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    navigate(item.to);
                  }}
                  className={cn(
                    'w-full px-3 py-2.5 rounded-md text-left text-[13px] flex items-center justify-between gap-2 cursor-pointer transition-colors',
                    item.active
                      ? 'bg-[#eff5fc] text-[#034ea1] font-semibold'
                      : 'text-slate-700 hover:bg-slate-100 font-medium'
                  )}
                >
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="tabular text-xs font-semibold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900">
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
              <div className="pt-2 mt-2 border-t border-slate-200 space-y-1">
                {isStaff && !isSupervisorView && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      navigate('/inbox');
                    }}
                    className="w-full px-3 py-2.5 rounded-md text-left text-[13px] text-slate-700 hover:bg-slate-100 font-medium flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Inbox size={15} className="text-slate-500" />
                      <span>Hộp thư cá nhân</span>
                    </span>
                    {unreadCount > 0 && (
                      <span className="tabular text-xs font-semibold px-1.5 py-0.2 rounded-full bg-[#eff5fc] text-[#034ea1]">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    navigate('/profile');
                  }}
                  className="w-full px-3 py-2.5 rounded-md text-left text-[13px] text-slate-700 hover:bg-slate-100 font-medium flex items-center gap-2 cursor-pointer"
                >
                  <UserCircle size={15} className="text-slate-500" />
                  <span>Hồ sơ cá nhân</span>
                </button>
                {canSwitchRole && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      navigate(isSupervisorView ? '/' : '/supervisor');
                    }}
                    className="w-full px-3 py-2.5 rounded-md text-left text-[13px] text-slate-700 hover:bg-slate-100 font-medium flex items-center gap-2 cursor-pointer"
                  >
                    <ArrowLeftRight size={15} className="text-slate-500" />
                    <span>{isSupervisorView ? 'Về Phòng CTSV' : 'Sang Trang CBHD'}</span>
                  </button>
                )}
              </div>
            </div>
            <div className="p-3 border-t border-slate-200 bg-slate-50 text-xs text-slate-600 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">{user.name}</div>
                <div className="text-slate-500 truncate">{ROLE_LABELS[user.role] || user.role}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  onLogout();
                }}
                className="p-2 rounded-md text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                title="Đăng xuất"
              >
                <LogOut size={15} />
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Optional System Maintenance / Announcement Banner */}
      {(banner?.maintenanceMode || banner?.bannerText) && (
        <div
          className={cn(
            'border-b text-xs py-2',
            banner.maintenanceMode || banner.bannerTone === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-[#eff5fc] border-[#d2e4f8] text-[#034ea1]'
          )}
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 flex items-center gap-2">
            <AlertTriangle size={13} className="shrink-0" />
            <span>
              {banner.maintenanceMode ? `[Chế độ bảo trì đang bật] ${banner.maintenanceMessage}` : banner.bannerText}
            </span>
          </div>
        </div>
      )}

      {/* Network Offline / Render Cold-Start Status Strip */}
      {(offline || slowApi) && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'no-print border-b text-xs py-1.5',
            offline ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-[#eff5fc] border-[#d2e4f8] text-[#034ea1]'
          )}
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 flex items-center gap-2">
            {offline ? (
              <>
                <WifiOff size={13} className="shrink-0" />
                <span>Thiết bị đang ngoại tuyến. Một số dữ liệu chưa thể đồng bộ.</span>
              </>
            ) : (
              <>
                <Loader2 size={13} className="shrink-0 animate-spin" />
                <span>Đang đánh thức máy chủ API — vui lòng đợi trong giây lát...</span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Adaptive Centered Workspace (1440px cap on wide 1920px+ office monitors) */}
      <main id="main-content" className="workspace-content flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 py-5 sm:py-6">
        <AppErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={isStaff ? <DashboardPage user={user} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/me" element={user.phd_student_id ? <PhdPortalPage user={user} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/profile" element={<ProfilePage user={user} onUserUpdated={onRefreshUnread} onTokenRefreshed={onTokenRefreshed} />} />
              <Route path="/ncs" element={<PhdListPage user={user} catalogs={catalogs} />} />
              <Route path="/ncs/:id" element={<PhdDetailPage user={user} catalogs={catalogs} />} />
              <Route path="/scientists" element={isStaff ? <ScientistsPage user={user} catalogs={catalogs} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/progress" element={isStaff ? <ProgressCyclesPage user={user} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/requests" element={<RequestsPage user={user} onChanged={onRefreshUnread} />} />
              <Route path="/payments" element={isStaff ? <PaymentsPage user={user} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/reports" element={isStaff ? <ReportsExcelPage user={user} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/import" element={<Navigate to="/reports?tab=import" replace />} />
              <Route path="/inbox" element={<InboxPage user={user} onUnreadChanged={onRefreshUnread} />} />
              <Route
                path="/notifications"
                element={isStaff ? <NotificationsPage user={user} onUnreadChanged={onRefreshUnread} /> : <Navigate to="/inbox" replace />}
              />
              <Route path="/settings" element={isStaff ? <SettingsPage catalogs={catalogs} onRefreshCatalogs={onRefreshCatalogs} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="/supervisor" element={user.scientist_id ? <SupervisorPortalPage user={user} catalogs={catalogs} /> : <Navigate to={defaultRoute} replace />} />
              <Route path="*" element={<Navigate to={defaultRoute} replace />} />
            </Routes>
          </Suspense>
        </AppErrorBoundary>
      </main>

      <footer className="border-t border-slate-200 bg-white py-3 text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Trường Đại học Công nghệ — ĐHQGHN · Phòng Công tác sinh viên</span>
          <span>Quy chế 3638/QĐ-ĐHQGHN</span>
        </div>
      </footer>

      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} user={user} />
    </div>
  );
}

function LoginScreen({ onLoggedIn }: { onLoggedIn: (token: string, user: AuthUser) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [devAccounts, setDevAccounts] = useState<any[]>([]);
  const [devEnabled, setDevEnabled] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState<string | null>(null);

  // Onboarding Claim Profile state (unlisted @vnu.edu.vn)
  const [claimState, setClaimState] = useState<{ claimToken: string; claimEmail: string } | null>(null);
  const [claimQuery, setClaimQuery] = useState('');
  const [claimCandidates, setClaimCandidates] = useState<any[]>([]);
  const [searchingClaim, setSearchingClaim] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<any | null>(null);
  const [claimNote, setClaimNote] = useState('');
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [claimSubmittedMsg, setClaimSubmittedMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ enabled: boolean; accounts: any[] }>('/api/auth/dev-accounts')
      .then((data) => {
        setDevEnabled(Boolean(data.enabled));
        setDevAccounts(data.accounts || []);
      })
      .catch(() => { });
  }, []);

  const handleAuthError = (err: any) => {
    if (err?.data?.canClaimProfile && err?.data?.claimToken) {
      setClaimState({ claimToken: err.data.claimToken, claimEmail: err.data.claimEmail || '' });
      setClaimSubmittedMsg(null);
      setSelectedCandidate(null);
      setClaimCandidates([]);
      setClaimQuery('');
      setError(null);
      return;
    }
    setError(err?.message || 'Đăng nhập thất bại.');
  };

  const handleGoogleSuccess = async (cred: any) => {
    setError(null);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ credential: cred.credential }),
      });
      onLoggedIn(data.token, data.user);
    } catch (err: any) {
      handleAuthError(err);
    }
  };

  const handleDevLogin = async (email: string) => {
    setError(null);
    setLoadingEmail(email);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/dev-login', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      onLoggedIn(data.token, data.user);
    } catch (err: any) {
      handleAuthError(err);
    } finally {
      setLoadingEmail(null);
    }
  };

  const handleSearchClaimCandidates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimState || claimQuery.trim().length < 2) return;
    setSearchingClaim(true);
    setError(null);
    try {
      const res = await apiFetch<{ items: any[] }>('/api/auth/claim-profile/candidates', {
        method: 'POST',
        body: JSON.stringify({ claimToken: claimState.claimToken, query: claimQuery.trim() }),
      });
      setClaimCandidates(res.items || []);
      setSelectedCandidate(null);
    } catch (err: any) {
      setError(err?.message || 'Không tìm kiếm được hồ sơ.');
    } finally {
      setSearchingClaim(false);
    }
  };

  const handleSubmitClaim = async () => {
    if (!claimState || !selectedCandidate) return;
    setSubmittingClaim(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/claim-profile', {
        method: 'POST',
        body: JSON.stringify({
          claimToken: claimState.claimToken,
          target_type: selectedCandidate.target_type,
          target_id: selectedCandidate.target_id,
          note: claimNote,
        }),
      });
      setClaimSubmittedMsg(res.message || 'Đã gửi yêu cầu gắn hồ sơ tới Phòng CTSV.');
    } catch (err: any) {
      setError(err?.message || 'Không gửi được yêu cầu.');
    } finally {
      setSubmittingClaim(false);
    }
  };

  const hasRealGoogleId = Boolean(GOOGLE_CLIENT_ID && !GOOGLE_CLIENT_ID.includes('mock'));

  return (
    <div className="min-h-screen flex flex-col bg-[#f6f8fa]">
      <header className="uet-header text-white">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8 h-14 flex items-center">
          <UetBrand />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className={cn('uet-login-card w-full bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5', claimState ? 'max-w-md' : 'max-w-sm')}>
          {claimState ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h1 className="font-display text-lg font-bold text-slate-900">Liên kết hồ sơ @vnu.edu.vn</h1>
                <p className="text-xs text-slate-500">
                  Email <strong className="mono text-[#034ea1]">{claimState.claimEmail}</strong> chưa được gắn với hồ sơ nào. Tìm hồ sơ của bạn để gửi Phòng CTSV xác nhận.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs">{error}</div>
              )}

              {claimSubmittedMsg ? (
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 size={15} />
                    <span>Đã gửi yêu cầu liên kết</span>
                  </div>
                  <p className="leading-relaxed">{claimSubmittedMsg}</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setClaimState(null);
                      setClaimSubmittedMsg(null);
                    }}
                  >
                    Quay lại đăng nhập
                  </Button>
                </div>
              ) : (
                <>
                  <form onSubmit={handleSearchClaimCandidates} className="flex gap-2">
                    <input
                      required
                      minLength={2}
                      placeholder="Nhập họ tên hoặc mã NCS..."
                      value={claimQuery}
                      onChange={(e) => setClaimQuery(e.target.value)}
                    />
                    <Button type="submit" size="sm" variant="primary" disabled={searchingClaim}>
                      {searchingClaim ? 'Đang tìm...' : 'Tìm'}
                    </Button>
                  </form>

                  {claimCandidates.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-48 overflow-y-auto text-xs">
                      {claimCandidates.map((c) => {
                        const active =
                          selectedCandidate?.target_type === c.target_type && selectedCandidate?.target_id === c.target_id;
                        return (
                          <button
                            key={`${c.target_type}-${c.target_id}`}
                            type="button"
                            onClick={() => setSelectedCandidate(c)}
                            className={cn(
                              'w-full px-3 py-2.5 text-left cursor-pointer transition-colors',
                              active ? 'bg-[#eff5fc] text-[#034ea1]' : 'hover:bg-slate-50'
                            )}
                          >
                            <div className="font-semibold text-slate-900">{c.label}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">{c.subtitle}</div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {selectedCandidate && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <input
                        placeholder="Ghi chú xác minh (VD: SĐT hoặc đơn vị công tác)..."
                        value={claimNote}
                        onChange={(e) => setClaimNote(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="primary"
                        className="w-full"
                        disabled={submittingClaim}
                        onClick={handleSubmitClaim}
                      >
                        {submittingClaim ? 'Đang gửi...' : `Gửi yêu cầu gắn: ${selectedCandidate.label}`}
                      </Button>
                    </div>
                  )}

                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setClaimState(null);
                        setError(null);
                      }}
                      className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Quay lại đăng nhập
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="text-center space-y-1">
                <h1 className="font-display text-xl font-bold text-slate-900">Đăng nhập</h1>
                <p className="text-xs text-slate-500">Email <strong className="text-[#034ea1]">@vnu.edu.vn</strong> hoặc email đã đăng ký</p>
              </div>

              {error && (
                <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs">{error}</div>
              )}

              {hasRealGoogleId && (
                <div className="flex justify-center">
                  <GoogleLogin onSuccess={handleGoogleSuccess} onError={() => setError('Lỗi xác thực Google.')} shape="rectangular" width="300" />
                </div>
              )}

              {devEnabled && devAccounts.length > 0 && (
                <div className={hasRealGoogleId ? 'pt-4 border-t border-slate-200 space-y-2' : 'space-y-2'}>
                  <div className="text-[11px] font-medium text-slate-400">Đăng nhập thử nghiệm</div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {devAccounts.slice(0, 6).map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        disabled={loadingEmail === acc.email}
                        onClick={() => handleDevLogin(acc.email)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                      >
                        <span className="text-xs font-medium text-slate-900 truncate">{acc.name}</span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {acc.role === 'admin' ? (acc.is_supervisor ? 'Admin · CBHD' : 'Admin') : acc.role === 'staff' ? 'CTSV' : acc.role === 'supervisor' ? 'CBHD' : 'NCS'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('phdhub_token'));
  const [user, setUser] = useState<AuthUser | null>(() => {
    const raw = localStorage.getItem('phdhub_user');
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [catalogs, setCatalogs] = useState<AppCatalogs>({ faculties: [], majors: [], regulationConfig: null });
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingRequests, setPendingRequests] = useState(0);

  const handleLogout = useCallback(() => {
    clearApiCache();
    localStorage.removeItem('phdhub_token');
    localStorage.removeItem('phdhub_user');
    setToken(null);
    setUser(null);
    setUnreadCount(0);
    setPendingRequests(0);
  }, []);

  const refreshCatalogs = useCallback(async () => {
    if (!localStorage.getItem('phdhub_token')) return;
    try {
      setCatalogs(await apiFetch<AppCatalogs>('/api/catalogs'));
    } catch { }
  }, []);

  const refreshUnread = useCallback(async () => {
    if (!localStorage.getItem('phdhub_token')) return;
    try {
      const data = await apiFetch<{
        user: AuthUser;
        unreadNotifications: number;
        pendingRequests?: number;
        systemBanner?: SystemBannerConfig;
      }>('/api/auth/me');
      setUser(data.user);
      localStorage.setItem('phdhub_user', JSON.stringify(data.user));
      setUnreadCount(data.unreadNotifications || 0);
      setPendingRequests(data.pendingRequests || 0);
      if (data.systemBanner) {
        setCatalogs((prev) => ({ ...prev, systemBanner: data.systemBanner }));
      }
    } catch { }
  }, []);

  useEffect(() => {
    const onExpired = () => {
      if (localStorage.getItem('phdhub_token')) {
        toast.info('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      }
      handleLogout();
    };
    window.addEventListener('phdhub-auth-expired', onExpired);
    return () => window.removeEventListener('phdhub-auth-expired', onExpired);
  }, [handleLogout]);

  useEffect(() => {
    if (!token) return;
    refreshCatalogs();
    refreshUnread();
  }, [token, refreshCatalogs, refreshUnread]);

  const handleLoggedIn = (newToken: string, newUser: AuthUser) => {
    localStorage.setItem('phdhub_token', newToken);
    localStorage.setItem('phdhub_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  };

  const handleTokenRefreshed = useCallback((newToken: string) => {
    localStorage.setItem('phdhub_token', newToken);
    setToken(newToken);
  }, []);

  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <Toaster position="bottom-right" duration={2200} richColors closeButton toastOptions={{ className: 'text-xs' }} />
      <HashRouter>
        {!token || !user ? (
          <LoginScreen onLoggedIn={handleLoggedIn} />
        ) : (
          <AuthenticatedShell
            user={user}
            catalogs={catalogs}
            unreadCount={unreadCount}
            pendingRequests={pendingRequests}
            onRefreshCatalogs={refreshCatalogs}
            onRefreshUnread={refreshUnread}
            onTokenRefreshed={handleTokenRefreshed}
            onLogout={handleLogout}
          />
        )}
      </HashRouter>
    </GoogleOAuthProvider>
  );
}

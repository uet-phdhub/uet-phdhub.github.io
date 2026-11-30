import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  LogOut,
  Search,
  UserCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'sonner';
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
import { DashboardPage } from './pages/DashboardPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PhdDetailPage } from './pages/PhdDetailPage';
import { PhdListPage } from './pages/PhdListPage';
import { PhdPortalPage } from './pages/PhdPortalPage';
import { ProfilePage } from './pages/ProfilePage';
import { RequestsPage } from './pages/RequestsPage';
import { ScientistsPage } from './pages/ScientistsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SupervisorPortalPage } from './pages/SupervisorPortalPage';
import { apiFetch } from './shared/api';
import { GOOGLE_CLIENT_ID } from './shared/config';
import { Button, cn } from './shared/ui';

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
      className={cn(
        'h-10 inline-flex items-center gap-1.5 px-3 text-[13px] border-b-2 transition-colors whitespace-nowrap',
        active
          ? 'border-[#034ea1] text-[#034ea1] font-semibold'
          : 'border-transparent text-slate-600 font-medium hover:text-slate-900'
      )}
    >
      <span>{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="tabular text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900">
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

  const banner = catalogs.systemBanner;

  return (
    <div className="min-h-screen flex flex-col bg-[#f8fafc]">
      {/* Official UET Blue Header — Compact & Uncluttered */}
      <header className="uet-header text-white sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to={defaultRoute} className="min-w-0 hover:opacity-95 transition-opacity">
            <UetBrand />
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="h-8 px-2.5 rounded-md bg-white/12 hover:bg-white/20 text-white/90 text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
              title="Tìm nhanh (Ctrl + K)"
            >
              <Search size={14} />
              <span className="hidden md:inline text-white/80">Tìm nhanh</span>
              <kbd className="hidden md:inline font-mono text-[10px] text-white/75 bg-white/10 px-1 rounded">Ctrl K</kbd>
            </button>

            {canSwitchRole && (
              <button
                type="button"
                onClick={() => navigate(isSupervisorView ? '/' : '/supervisor')}
                className="h-8 px-2.5 rounded-md bg-white/12 hover:bg-white/20 border border-white/20 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ArrowLeftRight size={13} />
                <span className="hidden sm:inline">{isSupervisorView ? 'Phòng CTSV' : 'Trang CBHD'}</span>
              </button>
            )}

            <Link
              to="/notifications"
              className="relative w-8 h-8 rounded-md hover:bg-white/15 inline-flex items-center justify-center text-white transition-colors"
              title="Thông báo"
            >
              <Bell size={16} />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-400 ring-2 ring-[#075fc7]" />
              )}
            </Link>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="h-8 pl-1.5 pr-2 rounded-md hover:bg-white/15 inline-flex items-center gap-2 text-xs text-white cursor-pointer transition-colors"
                >
                  <span className="w-6 h-6 rounded-full bg-white/20 text-[11px] font-semibold flex items-center justify-center">
                    {user.name.trim().slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden md:inline font-medium max-w-[140px] truncate">{user.name}</span>
                  <ChevronDown size={13} className="text-white/75" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={8} className="z-50 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs">
                  <div className="px-2.5 py-2 border-b border-slate-100 mb-1">
                    <div className="font-semibold text-slate-900 truncate">{user.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">{ROLE_LABELS[user.role] || user.role}</div>
                  </div>
                  <DropdownMenu.Item
                    onSelect={() => navigate('/profile')}
                    className="flex items-center gap-2 px-2.5 py-2 rounded text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                  >
                    <UserCircle size={13} />
                    <span>Hồ sơ cá nhân</span>
                  </DropdownMenu.Item>
                  {canSwitchRole && (
                    <DropdownMenu.Item
                      onSelect={() => navigate(isSupervisorView ? '/' : '/supervisor')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded text-slate-700 hover:bg-slate-100 cursor-pointer outline-none"
                    >
                      <ArrowLeftRight size={13} />
                      <span>{isSupervisorView ? 'Về Phòng CTSV' : 'Sang Trang CBHD'}</span>
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item
                    onSelect={onLogout}
                    className="flex items-center gap-2 px-2.5 py-2 rounded text-rose-700 hover:bg-rose-50 cursor-pointer outline-none"
                  >
                    <LogOut size={13} />
                    <span>Đăng xuất</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>

        {/* Single Crisp Horizontal Navigation Strip (Max 7 items) */}
        <nav className="bg-white border-b border-slate-200 text-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {isStaff && !isSupervisorView && (
              <>
                <TopNavLink to="/" label="Tổng quan" active={location.pathname === '/'} />
                <TopNavLink to="/ncs" label="Nghiên cứu sinh" active={location.pathname.startsWith('/ncs')} />
                <TopNavLink to="/scientists" label="Cán bộ & Hội đồng" active={location.pathname.startsWith('/scientists')} />
                <TopNavLink to="/requests" label="Phê duyệt" active={location.pathname.startsWith('/requests')} badge={pendingRequests} />
                <TopNavLink to="/import" label="Thù lao & Excel" active={location.pathname.startsWith('/import')} />
                <TopNavLink to="/notifications" label="Thông báo" active={location.pathname.startsWith('/notifications')} />
                <TopNavLink to="/settings" label="Quản trị" active={location.pathname.startsWith('/settings')} />
              </>
            )}

            {(user.role === 'supervisor' || isSupervisorView) && (
              <>
                <TopNavLink to="/supervisor" label="Trang CBHD" active={location.pathname === '/supervisor'} />
                <TopNavLink to="/ncs?view=supervisor" label="NCS hướng dẫn" active={location.pathname.startsWith('/ncs')} />
                <TopNavLink to="/requests" label="Phê duyệt" active={location.pathname.startsWith('/requests')} badge={pendingRequests} />
                <TopNavLink to="/notifications" label="Thông báo" active={location.pathname.startsWith('/notifications')} />
              </>
            )}

            {user.role === 'phd_student' && (
              <>
                {user.phd_student_id && (
                  <>
                    <TopNavLink to="/me" label="Tổng quan" active={location.pathname === '/me'} />
                    <TopNavLink to={`/ncs/${user.phd_student_id}`} label="Hồ sơ chi tiết" active={location.pathname.startsWith('/ncs')} />
                  </>
                )}
                <TopNavLink to="/requests" label="Yêu cầu" active={location.pathname.startsWith('/requests')} />
                <TopNavLink to="/notifications" label="Thông báo" active={location.pathname.startsWith('/notifications')} />
              </>
            )}
          </div>
        </nav>
      </header>

      {/* Optional System Maintenance / Announcement Banner */}
      {(banner?.maintenanceMode || banner?.bannerText) && (
        <div
          className={cn(
            'border-b text-xs px-4 sm:px-6 py-2',
            banner.maintenanceMode || banner.bannerTone === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-[#eff5fc] border-[#d2e4f8] text-[#034ea1]'
          )}
        >
          <div className="max-w-7xl mx-auto flex items-center gap-2">
            <AlertTriangle size={13} className="shrink-0" />
            <span>
              {banner.maintenanceMode ? `[Chế độ bảo trì đang bật] ${banner.maintenanceMessage}` : banner.bannerText}
            </span>
          </div>
        </div>
      )}

      {/* Airy Centered Workspace */}
      <main className="workspace-content flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <Routes>
          <Route path="/" element={isStaff ? <DashboardPage user={user} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="/me" element={user.phd_student_id ? <PhdPortalPage user={user} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="/profile" element={<ProfilePage user={user} onUserUpdated={onRefreshUnread} onTokenRefreshed={onTokenRefreshed} />} />
          <Route path="/ncs" element={<PhdListPage user={user} catalogs={catalogs} />} />
          <Route path="/ncs/:id" element={<PhdDetailPage user={user} catalogs={catalogs} />} />
          <Route path="/scientists" element={isStaff ? <ScientistsPage user={user} catalogs={catalogs} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="/requests" element={<RequestsPage user={user} onChanged={onRefreshUnread} />} />
          <Route path="/import" element={isStaff ? <ImportExportPage user={user} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="/notifications" element={<NotificationsPage user={user} onUnreadChanged={onRefreshUnread} />} />
          <Route path="/settings" element={isStaff ? <SettingsPage catalogs={catalogs} onRefreshCatalogs={onRefreshCatalogs} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="/supervisor" element={user.scientist_id ? <SupervisorPortalPage user={user} catalogs={catalogs} /> : <Navigate to={defaultRoute} replace />} />
          <Route path="*" element={<Navigate to={defaultRoute} replace />} />
        </Routes>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 py-3 text-xs text-slate-400">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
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
    <div className="min-h-screen flex flex-col bg-[#f8fafc]">
      <header className="uet-header text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center">
          <UetBrand />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className={cn('w-full bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5', claimState ? 'max-w-md' : 'max-w-sm')}>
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
    const onExpired = () => handleLogout();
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

import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  LogOut,
  Save,
  Shield,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser, UserNotificationPrefs } from '../../shared/types';
import { apiFetch } from '../shared/api';
import { copyValue, formatDateTimeVN, formatDateVN } from '../shared/format';
import {
  Button,
  ConfirmDialog,
  Field,
  Modal,
  PageTop,
  Panel,
  StatusDot,
  Tag,
  UnderlineTabs,
} from '../shared/ui';

type ProfileTab = 'profile' | 'notifications' | 'security';

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị Phòng CTSV',
  staff: 'Cán bộ Phòng CTSV',
  supervisor: 'Cán bộ hướng dẫn',
  phd_student: 'Nghiên cứu sinh',
};

const AUTH_EVENT_LABELS: Record<string, string> = {
  login_success: 'Đăng nhập thành công',
  login_denied: 'Từ chối đăng nhập',
  session_revoked: 'Thu hồi phiên (QTV)',
  self_revoke_sessions: 'Tự đăng xuất thiết bị khác',
  claim_requested: 'Gửi yêu cầu gắn hồ sơ',
  account_claim_submitted: 'Gửi yêu cầu gắn hồ sơ',
};

function maskSecret(val?: string | null): string {
  const s = String(val || '').trim();
  if (!s) return '—';
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, s.length - 4))}${s.slice(-4)}`;
}

export function ProfilePage({
  user,
  onUserUpdated,
  onTokenRefreshed,
}: {
  user: AuthUser;
  onUserUpdated: () => Promise<void>;
  onTokenRefreshed: (newToken: string) => void;
}) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<ProfileTab>('profile');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<any>(null);

  // Account editable fields
  const [accountForm, setAccountForm] = useState({
    name: '',
    job_title: '',
    department: '',
    phone: '',
    secondary_email: '',
    signature_text: '',
  });

  // PhD self-service editable fields
  const [phdForm, setPhdForm] = useState({
    phone: '',
    secondary_email: '',
    work_unit: '',
    google_scholar_url: '',
    orcid: '',
    research_bio: '',
  });

  // Scientist self-service editable fields
  const [sciForm, setSciForm] = useState({
    work_unit: '',
    specialization: '',
    phone: '',
    google_scholar_url: '',
    orcid: '',
    research_bio: '',
    cccd: '',
    cccd_issue_date: '',
    tax_code: '',
    tax_code_issue_date: '',
    bank_account: '',
    bank_name: '',
  });

  const [showSecrets, setShowSecrets] = useState(false);

  // Notification prefs
  const [prefs, setPrefs] = useState<UserNotificationPrefs>({
    deadline_email: true,
    request_email: true,
    progress_cycle_email: true,
    system_email: true,
  });

  // Revoke other sessions dialog
  const [revokeOpen, setRevokeOpen] = useState(false);

  // Profile correction modal
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionSubmitting, setCorrectionSubmitting] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionEvidence, setCorrectionEvidence] = useState('');
  const [phdCorrectionFields, setPhdCorrectionFields] = useState({
    full_name: '',
    dob: '',
    birth_place: '',
    cccd_passport: '',
    entrance_foreign_language: '',
    output_foreign_language: '',
  });
  const [sciCorrectionFields, setSciCorrectionFields] = useState({
    academic_rank: '',
    academic_degree: '',
    recognition_year: '',
  });

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/profile/me');
      setData(res);
      setAccountForm({
        name: res.account?.name || '',
        job_title: res.account?.job_title || '',
        department: res.account?.department || '',
        phone: res.account?.phone || '',
        secondary_email: res.account?.secondary_email || '',
        signature_text: res.account?.signature_text || '',
      });
      setPrefs(
        res.account?.notification_prefs || {
          deadline_email: true,
          request_email: true,
          progress_cycle_email: true,
          system_email: true,
        }
      );
      if (res.phdProfile) {
        setPhdForm({
          phone: res.phdProfile.phone || res.account?.phone || '',
          secondary_email: res.phdProfile.secondary_email || res.account?.secondary_email || '',
          work_unit: res.phdProfile.work_unit || '',
          google_scholar_url: res.phdProfile.google_scholar_url || '',
          orcid: res.phdProfile.orcid || '',
          research_bio: res.phdProfile.research_bio || '',
        });
      }
      if (res.scientistProfile) {
        setSciForm({
          work_unit: res.scientistProfile.work_unit || '',
          specialization: res.scientistProfile.specialization || '',
          phone: res.scientistProfile.phone || res.account?.phone || '',
          google_scholar_url: res.scientistProfile.google_scholar_url || '',
          orcid: res.scientistProfile.orcid || '',
          research_bio: res.scientistProfile.research_bio || '',
          cccd: res.scientistProfile.cccd || '',
          cccd_issue_date: res.scientistProfile.cccd_issue_date || '',
          tax_code: res.scientistProfile.tax_code || '',
          tax_code_issue_date: res.scientistProfile.tax_code_issue_date || '',
          bank_account: res.scientistProfile.bank_account || '',
          bank_name: res.scientistProfile.bank_name || '',
        });
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: any = {
        ...accountForm,
      };
      if (data?.phdProfile) {
        payload.phone = phdForm.phone;
        payload.secondary_email = phdForm.secondary_email;
        payload.phdSelfUpdate = phdForm;
      }
      if (data?.scientistProfile) {
        if (user.role === 'supervisor') {
          payload.phone = sciForm.phone;
        }
        payload.scientistSelfUpdate = sciForm;
      }
      await apiFetch('/api/profile/me', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      toast.success('Đã lưu hồ sơ cá nhân.');
      await loadProfile();
      await onUserUpdated();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/profile/me', {
        method: 'PUT',
        body: JSON.stringify({ notification_prefs: prefs }),
      });
      toast.success('Đã lưu tùy chọn thông báo email.');
      await loadProfile();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    try {
      const res = await apiFetch<{ ok: boolean; token: string }>('/api/profile/revoke-other-sessions', {
        method: 'POST',
      });
      if (res.token) {
        onTokenRefreshed(res.token);
      }
      toast.success('Đã đăng xuất khỏi mọi thiết bị khác.');
      await loadProfile();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const openCorrectionModal = () => {
    setCorrectionReason('');
    setCorrectionEvidence('');
    if (data?.phdProfile) {
      setPhdCorrectionFields({
        full_name: '',
        dob: '',
        birth_place: '',
        cccd_passport: '',
        entrance_foreign_language: '',
        output_foreign_language: '',
      });
    }
    if (data?.scientistProfile) {
      setSciCorrectionFields({
        academic_rank: data.scientistProfile.academic_rank || '',
        academic_degree: data.scientistProfile.academic_degree || '',
        recognition_year: data.scientistProfile.recognition_year ? String(data.scientistProfile.recognition_year) : '',
      });
    }
    setCorrectionOpen(true);
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setCorrectionSubmitting(true);
    try {
      const isPhd = Boolean(data?.phdProfile && user.role === 'phd_student');
      const rawFields = isPhd ? phdCorrectionFields : sciCorrectionFields;
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawFields)) {
        if (String(v || '').trim()) {
          fields[k] = String(v).trim();
        }
      }
      if (Object.keys(fields).length === 0) {
        toast.error('Vui lòng nhập ít nhất một trường thông tin cần điều chỉnh.');
        setCorrectionSubmitting(false);
        return;
      }
      await apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          request_type: 'profile_correction',
          phd_student_id: isPhd ? data.phdProfile.id : null,
          scientist_id: !isPhd && data?.scientistProfile ? data.scientistProfile.id : null,
          reason: correctionReason,
          evidence_url: correctionEvidence,
          payload: { fields },
        }),
      });
      toast.success('Đã gửi đề xuất hiệu đính tới Phòng CTSV.');
      setCorrectionOpen(false);
      await onUserUpdated();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setCorrectionSubmitting(false);
    }
  };

  if (loading || !data) {
    return <div className="py-12 text-center text-xs text-slate-400">Đang tải hồ sơ...</div>;
  }

  const acc = data.account;
  const comp = data.completeness || { percent: 100, missing: [] };
  const isStaff = acc.role === 'admin' || acc.role === 'staff';
  const isPhd = acc.role === 'phd_student' && Boolean(data.phdProfile);
  const hasScientist = Boolean(data.scientistProfile);

  return (
    <div className="space-y-5">
      <PageTop
        title="Hồ sơ cá nhân"
        meta={`${acc.email} · ${ROLE_LABELS[acc.role] || acc.role}`}
        actions={
          <>
            {isPhd && (
              <Button variant="secondary" leadingIcon={<ArrowUpRight size={14} />} onClick={() => navigate('/me')}>
                Trang NCS
              </Button>
            )}
            {hasScientist && (
              <Button variant="secondary" leadingIcon={<ArrowUpRight size={14} />} onClick={() => navigate('/supervisor')}>
                Trang CBHD
              </Button>
            )}
          </>
        }
      />

      {comp.percent < 100 && (
        <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#eff5fc]/50 border-[#d2e4f8]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="tabular text-xs font-semibold text-[#034ea1] whitespace-nowrap">
              Hoàn thiện {comp.percent}%
            </span>
            <div className="w-28 h-1.5 rounded-full bg-slate-200 overflow-hidden shrink-0">
              <div className="h-full bg-[#034ea1] rounded-full" style={{ width: `${comp.percent}%` }} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(comp.missing || []).map((m: any) => (
                <Tag key={m.field} tone="warning">
                  Thiếu {m.label}
                </Tag>
              ))}
            </div>
          </div>
        </Panel>
      )}

      <UnderlineTabs<ProfileTab>
        value={tab}
        onChange={setTab}
        items={[
          { value: 'profile', label: 'Hồ sơ & Liên hệ', icon: <User size={14} /> },
          { value: 'notifications', label: 'Thông báo Email', icon: <Bell size={14} /> },
          { value: 'security', label: 'Bảo mật & Phiên', icon: <Shield size={14} /> },
        ]}
      />

      {/* TAB 1: PROFILE & CONTACT */}
      {tab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveProfile} className="lg:col-span-7 space-y-5">
            {/* Staff/Admin Identity Card */}
            {isStaff && (
              <Panel className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Thông tin công tác</h2>
                  <Tag tone="info">{ROLE_LABELS[acc.role]}</Tag>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <Field label="Họ và tên hiển thị" required>
                    <input value={accountForm.name} onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })} required />
                  </Field>
                  <Field label="Chức vụ">
                    <input
                      placeholder="VD: Chuyên viên Phòng CTSV"
                      value={accountForm.job_title}
                      onChange={(e) => setAccountForm({ ...accountForm, job_title: e.target.value })}
                    />
                  </Field>
                  <Field label="Đơn vị / Phòng ban">
                    <input
                      placeholder="VD: Phòng Công tác sinh viên"
                      value={accountForm.department}
                      onChange={(e) => setAccountForm({ ...accountForm, department: e.target.value })}
                    />
                  </Field>
                  <Field label="Số điện thoại">
                    <input value={accountForm.phone} onChange={(e) => setAccountForm({ ...accountForm, phone: e.target.value })} />
                  </Field>
                  <Field label="Email phụ">
                    <input
                      type="email"
                      value={accountForm.secondary_email}
                      onChange={(e) => setAccountForm({ ...accountForm, secondary_email: e.target.value })}
                    />
                  </Field>
                  <Field label="Chữ ký email">
                    <input
                      placeholder="VD: Phòng CTSV — ĐH Công nghệ"
                      value={accountForm.signature_text}
                      onChange={(e) => setAccountForm({ ...accountForm, signature_text: e.target.value })}
                    />
                  </Field>
                </div>
              </Panel>
            )}

            {/* PhD Student Self-Service Fields */}
            {isPhd && (
              <Panel className="p-5 space-y-4">
                <h2 className="font-display text-sm font-semibold text-slate-900">Liên hệ & Học thuật (Tự cập nhật)</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <Field label="Số điện thoại">
                    <input value={phdForm.phone} onChange={(e) => setPhdForm({ ...phdForm, phone: e.target.value })} />
                  </Field>
                  <Field label="Email cá nhân (dự phòng)">
                    <input
                      type="email"
                      value={phdForm.secondary_email}
                      onChange={(e) => setPhdForm({ ...phdForm, secondary_email: e.target.value })}
                    />
                  </Field>
                  <Field label="Cơ quan / Đơn vị công tác" className="sm:col-span-2">
                    <input value={phdForm.work_unit} onChange={(e) => setPhdForm({ ...phdForm, work_unit: e.target.value })} />
                  </Field>
                  <Field label="Google Scholar URL">
                    <input
                      type="url"
                      placeholder="https://scholar.google.com/..."
                      value={phdForm.google_scholar_url}
                      onChange={(e) => setPhdForm({ ...phdForm, google_scholar_url: e.target.value })}
                    />
                  </Field>
                  <Field label="ORCID">
                    <input
                      placeholder="0000-0000-0000-0000"
                      value={phdForm.orcid}
                      onChange={(e) => setPhdForm({ ...phdForm, orcid: e.target.value })}
                    />
                  </Field>
                  <Field label="Tóm tắt hướng nghiên cứu" className="sm:col-span-2">
                    <textarea
                      rows={3}
                      value={phdForm.research_bio}
                      onChange={(e) => setPhdForm({ ...phdForm, research_bio: e.target.value })}
                    />
                  </Field>
                </div>
              </Panel>
            )}

            {/* Scientist / Supervisor Self-Service Fields */}
            {hasScientist && (
              <>
                <Panel className="p-5 space-y-4">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Thông tin học thuật & Liên hệ (CBHD)</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <Field label="Đơn vị công tác">
                      <input value={sciForm.work_unit} onChange={(e) => setSciForm({ ...sciForm, work_unit: e.target.value })} />
                    </Field>
                    <Field label="Chuyên ngành">
                      <input value={sciForm.specialization} onChange={(e) => setSciForm({ ...sciForm, specialization: e.target.value })} />
                    </Field>
                    <Field label="Điện thoại liên hệ">
                      <input value={sciForm.phone} onChange={(e) => setSciForm({ ...sciForm, phone: e.target.value })} />
                    </Field>
                    <Field label="ORCID">
                      <input
                        placeholder="0000-0000-0000-0000"
                        value={sciForm.orcid}
                        onChange={(e) => setSciForm({ ...sciForm, orcid: e.target.value })}
                      />
                    </Field>
                    <Field label="Google Scholar URL" className="sm:col-span-2">
                      <input
                        type="url"
                        placeholder="https://scholar.google.com/..."
                        value={sciForm.google_scholar_url}
                        onChange={(e) => setSciForm({ ...sciForm, google_scholar_url: e.target.value })}
                      />
                    </Field>
                    <Field label="Hướng nghiên cứu chính" className="sm:col-span-2">
                      <textarea
                        rows={3}
                        value={sciForm.research_bio}
                        onChange={(e) => setSciForm({ ...sciForm, research_bio: e.target.value })}
                      />
                    </Field>
                  </div>
                </Panel>

                <Panel className="p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-slate-900">Thông tin thanh toán thù lao</h2>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      leadingIcon={showSecrets ? <EyeOff size={13} /> : <Eye size={13} />}
                      onClick={() => setShowSecrets((v) => !v)}
                    >
                      {showSecrets ? 'Ẩn số' : 'Hiện để sửa'}
                    </Button>
                  </div>

                  {!showSecrets ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] text-slate-400">CCCD</div>
                          <div className="mono font-medium text-slate-800 mt-0.5">{maskSecret(sciForm.cccd)}</div>
                        </div>
                        {sciForm.cccd && (
                          <button
                            type="button"
                            onClick={() => copyValue(sciForm.cccd, 'CCCD')}
                            className="text-slate-400 hover:text-[#034ea1] cursor-pointer p-1"
                            aria-label="Sao chép CCCD"
                            title="Sao chép CCCD"
                          >
                            <Copy size={13} />
                          </button>
                        )}
                      </div>
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] text-slate-400">Mã số thuế</div>
                          <div className="mono font-medium text-slate-800 mt-0.5">{maskSecret(sciForm.tax_code)}</div>
                        </div>
                        {sciForm.tax_code && (
                          <button
                            type="button"
                            onClick={() => copyValue(sciForm.tax_code, 'MST')}
                            className="text-slate-400 hover:text-[#034ea1] cursor-pointer p-1"
                            aria-label="Sao chép mã số thuế"
                            title="Sao chép mã số thuế"
                          >
                            <Copy size={13} />
                          </button>
                        )}
                      </div>
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-400 truncate">{sciForm.bank_name || 'Ngân hàng'}</div>
                          <div className="mono font-medium text-slate-800 mt-0.5">{maskSecret(sciForm.bank_account)}</div>
                        </div>
                        {sciForm.bank_account && (
                          <button
                            type="button"
                            onClick={() => copyValue(sciForm.bank_account, 'STK')}
                            className="text-slate-400 hover:text-[#034ea1] cursor-pointer p-1"
                            aria-label="Sao chép số tài khoản"
                            title="Sao chép số tài khoản"
                          >
                            <Copy size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <Field label="Số CCCD">
                        <input value={sciForm.cccd} onChange={(e) => setSciForm({ ...sciForm, cccd: e.target.value })} />
                      </Field>
                      <Field label="Ngày cấp CCCD">
                        <input value={sciForm.cccd_issue_date} onChange={(e) => setSciForm({ ...sciForm, cccd_issue_date: e.target.value })} placeholder="DD/MM/YYYY" />
                      </Field>
                      <Field label="Mã số thuế TNCN">
                        <input value={sciForm.tax_code} onChange={(e) => setSciForm({ ...sciForm, tax_code: e.target.value })} />
                      </Field>
                      <Field label="Ngày cấp MST">
                        <input value={sciForm.tax_code_issue_date} onChange={(e) => setSciForm({ ...sciForm, tax_code_issue_date: e.target.value })} placeholder="DD/MM/YYYY" />
                      </Field>
                      <Field label="Số tài khoản">
                        <input value={sciForm.bank_account} onChange={(e) => setSciForm({ ...sciForm, bank_account: e.target.value })} />
                      </Field>
                      <Field label="Ngân hàng & Chi nhánh">
                        <input value={sciForm.bank_name} onChange={(e) => setSciForm({ ...sciForm, bank_name: e.target.value })} />
                      </Field>
                    </div>
                  )}
                </Panel>
              </>
            )}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" leadingIcon={<Save size={14} />} disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </div>
          </form>

          {/* Right Column: Role-scoped Read-Only Legal Info or Admin Activity */}
          <div className="lg:col-span-5 space-y-5">
            {isPhd && data.phdProfile && (
              <Panel className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Thông tin pháp lý</h2>
                  <Button size="sm" variant="secondary" leadingIcon={<Edit3 size={12} />} onClick={openCorrectionModal}>
                    Đề xuất hiệu đính
                  </Button>
                </div>
                <dl className="divide-y divide-slate-100 text-xs">
                  {[
                    ['Mã NCS', data.phdProfile.phd_code],
                    ['Họ và tên', data.phdProfile.full_name],
                    ['Ngày sinh', formatDateVN(data.phdProfile.dob)],
                    ['Nơi sinh', data.phdProfile.birth_place || '—'],
                    ['CCCD / Hộ chiếu', data.phdProfile.cccd_passport || '—'],
                    ['Khóa / Ngành', [data.phdProfile.cohort, data.phdProfile.major_name].filter(Boolean).join(' · ')],
                    ['Ngoại ngữ đầu vào', data.phdProfile.entrance_foreign_language || '—'],
                    ['CĐR Ngoại ngữ', data.phdProfile.output_foreign_language || 'Chưa đạt'],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="py-2 flex items-center justify-between gap-4">
                      <dt className="text-slate-500 shrink-0">{k}</dt>
                      <dd className="font-medium text-slate-900 text-right truncate">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Panel>
            )}

            {hasScientist && data.scientistProfile && (
              <Panel className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Học hàm / Học vị</h2>
                  <Button size="sm" variant="secondary" leadingIcon={<Edit3 size={12} />} onClick={openCorrectionModal}>
                    Đề xuất cập nhật
                  </Button>
                </div>
                <dl className="divide-y divide-slate-100 text-xs">
                  {[
                    ['Chức danh hiển thị', data.scientistProfile.title_display || '—'],
                    ['Học hàm', data.scientistProfile.academic_rank || '—'],
                    ['Học vị', data.scientistProfile.academic_degree || '—'],
                    ['Năm công nhận', data.scientistProfile.recognition_year || '—'],
                    ['Cán bộ cơ hữu', data.scientistProfile.is_internal ? 'Cơ hữu ĐHCN' : 'Ngoài trường'],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="py-2 flex items-center justify-between gap-4">
                      <dt className="text-slate-500 shrink-0">{k}</dt>
                      <dd className="font-medium text-slate-900 text-right">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Panel>
            )}

            {isStaff && data.adminActivity && (
              <Panel className="overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900">Tác vụ quản trị</h2>
                </div>
                <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-200 text-center">
                  <button type="button" onClick={() => navigate('/requests')} className="p-3 hover:bg-slate-50 cursor-pointer">
                    <div className="tabular font-display text-lg font-semibold text-[#034ea1]">{data.adminActivity.pendingRequests}</div>
                    <div className="text-[11px] text-slate-500">Chờ duyệt</div>
                  </button>
                  <button type="button" onClick={() => navigate('/settings')} className="p-3 hover:bg-slate-50 cursor-pointer">
                    <div className="tabular font-display text-lg font-semibold text-amber-600">{data.adminActivity.unlinkedActivePhds}</div>
                    <div className="text-[11px] text-slate-500">NCS chưa Email</div>
                  </button>
                  <button type="button" onClick={() => navigate('/settings')} className="p-3 hover:bg-slate-50 cursor-pointer">
                    <div className="tabular font-display text-lg font-semibold text-slate-700">{data.adminActivity.unlinkedSupervisors}</div>
                    <div className="text-[11px] text-slate-500">CBHD chưa Email</div>
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-[280px] overflow-y-auto text-xs">
                  {(data.adminActivity.recentAudits || []).length === 0 ? (
                    <div className="p-5 text-center text-slate-400">Chưa có thao tác gần đây.</div>
                  ) : (
                    data.adminActivity.recentAudits.map((a: any) => (
                      <div key={a.id} className="px-4 py-2.5">
                        <div className="text-slate-800">{a.summary}</div>
                        <div className="mono text-[11px] text-slate-400 mt-0.5">{formatDateTimeVN(a.created_at)}</div>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: EMAIL NOTIFICATION PREFERENCES */}
      {tab === 'notifications' && (
        <form onSubmit={handleSavePrefs} className="max-w-2xl">
          <Panel className="divide-y divide-slate-100">
            {[
              {
                key: 'deadline_email' as const,
                title: 'Cảnh báo hạn đào tạo & CĐR ngoại ngữ',
              },
              {
                key: 'request_email' as const,
                title: 'Cập nhật phê duyệt yêu cầu điện tử',
              },
              {
                key: 'progress_cycle_email' as const,
                title: 'Nhắc nộp báo cáo tiến độ định kỳ',
              },
              {
                key: 'system_email' as const,
                title: 'Thông báo chung từ Phòng Công tác sinh viên',
              },
            ].map((item) => (
              <label key={item.key} className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70">
                <span className="text-sm font-medium text-slate-800">{item.title}</span>
                <input
                  type="checkbox"
                  checked={prefs[item.key]}
                  onChange={(e) => setPrefs({ ...prefs, [item.key]: e.target.checked })}
                  className="w-4 h-4 accent-[#034ea1] cursor-pointer"
                />
              </label>
            ))}
            <div className="px-5 py-3.5 flex justify-end bg-slate-50/40">
              <Button type="submit" variant="primary" leadingIcon={<Save size={14} />} disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu tùy chọn'}
              </Button>
            </div>
          </Panel>
        </form>
      )}

      {/* TAB 3: SECURITY & SESSIONS */}
      {tab === 'security' && (
        <div className="space-y-5">
          <Panel className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <div className="text-slate-400">Đăng nhập gần nhất</div>
                <div className="mono font-medium text-slate-900 mt-0.5">{formatDateTimeVN(acc.last_login_at)}</div>
              </div>
              <div>
                <div className="text-slate-400">Ngày tạo tài khoản</div>
                <div className="mono font-medium text-slate-900 mt-0.5">{formatDateTimeVN(acc.created_at)}</div>
              </div>
              <div>
                <div className="text-slate-400">Trạng thái</div>
                <div className="mt-0.5">
                  <StatusDot tone="success">Đang hoạt động</StatusDot>
                </div>
              </div>
            </div>
            <Button variant="danger" leadingIcon={<LogOut size={14} />} onClick={() => setRevokeOpen(true)}>
              Đăng xuất mọi thiết bị khác
            </Button>
          </Panel>

          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="font-display text-sm font-semibold text-slate-900">Lịch sử đăng nhập gần đây</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="uet-table">
                <thead>
                  <tr>
                    <th className="px-5 py-2.5">Thời gian</th>
                    <th className="px-3 py-2.5">Sự kiện</th>
                    <th className="px-3 py-2.5">Chi tiết</th>
                    <th className="px-5 py-2.5 text-right">Địa chỉ IP</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.authEvents || []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-400">
                        Chưa có bản ghi đăng nhập.
                      </td>
                    </tr>
                  ) : (
                    data.authEvents.map((ev: any) => (
                      <tr key={ev.id}>
                        <td className="px-5 py-2.5 mono text-[11px] text-slate-500 whitespace-nowrap">
                          {formatDateTimeVN(ev.created_at)}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-medium text-slate-900">
                          {AUTH_EVENT_LABELS[ev.event_type] || ev.event_type}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">{ev.reason || '—'}</td>
                        <td className="px-5 py-2.5 text-right mono text-[11px] text-slate-400">{ev.ip_address || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {/* Profile Correction Modal */}
      <Modal
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
        title={isPhd ? 'Đề xuất hiệu đính thông tin pháp lý' : 'Đề xuất cập nhật Học hàm / Học vị'}
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-3.5">
          {isPhd ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Họ và tên đúng">
                <input
                  placeholder={data.phdProfile?.full_name}
                  value={phdCorrectionFields.full_name}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, full_name: e.target.value })}
                />
              </Field>
              <Field label="Ngày sinh đúng">
                <input
                  type="date"
                  value={phdCorrectionFields.dob}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, dob: e.target.value })}
                />
              </Field>
              <Field label="Nơi sinh đúng">
                <input
                  placeholder={data.phdProfile?.birth_place || ''}
                  value={phdCorrectionFields.birth_place}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, birth_place: e.target.value })}
                />
              </Field>
              <Field label="CCCD / Hộ chiếu đúng">
                <input
                  value={phdCorrectionFields.cccd_passport}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, cccd_passport: e.target.value })}
                />
              </Field>
              <Field label="Ngoại ngữ đầu vào">
                <input
                  value={phdCorrectionFields.entrance_foreign_language}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, entrance_foreign_language: e.target.value })}
                />
              </Field>
              <Field label="Chứng chỉ CĐR Ngoại ngữ">
                <input
                  placeholder="VD: IELTS 6.5 (2026)"
                  value={phdCorrectionFields.output_foreign_language}
                  onChange={(e) => setPhdCorrectionFields({ ...phdCorrectionFields, output_foreign_language: e.target.value })}
                />
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Học hàm mới">
                <select
                  value={sciCorrectionFields.academic_rank}
                  onChange={(e) => setSciCorrectionFields({ ...sciCorrectionFields, academic_rank: e.target.value })}
                >
                  <option value="">Không có</option>
                  <option value="GS">GS</option>
                  <option value="PGS">PGS</option>
                </select>
              </Field>
              <Field label="Học vị mới">
                <select
                  value={sciCorrectionFields.academic_degree}
                  onChange={(e) => setSciCorrectionFields({ ...sciCorrectionFields, academic_degree: e.target.value })}
                >
                  <option value="TS">TS</option>
                  <option value="TSKH">TSKH</option>
                  <option value="ThS">ThS</option>
                </select>
              </Field>
              <Field label="Năm công nhận">
                <input
                  type="number"
                  placeholder="2026"
                  value={sciCorrectionFields.recognition_year}
                  onChange={(e) => setSciCorrectionFields({ ...sciCorrectionFields, recognition_year: e.target.value })}
                />
              </Field>
            </div>
          )}

          <Field label="Lý do / Chi tiết minh chứng" required>
            <textarea
              required
              rows={2}
              placeholder="Ghi rõ số QĐ hoặc lý do cần hiệu đính..."
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
            />
          </Field>
          <Field label="Link minh chứng (nếu có)">
            <input
              type="url"
              placeholder="https://..."
              value={correctionEvidence}
              onChange={(e) => setCorrectionEvidence(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCorrectionOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" leadingIcon={<CheckCircle2 size={14} />} disabled={correctionSubmitting}>
              {correctionSubmitting ? 'Đang gửi...' : 'Gửi Phòng CTSV duyệt'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        title="Đăng xuất mọi thiết bị khác"
        description="Tất cả phiên đăng nhập trên các trình duyệt hoặc thiết bị khác sẽ hết hiệu lực ngay lập tức. Phiên hiện tại vẫn được giữ nguyên."
        danger
        confirmLabel="Xác nhận đăng xuất"
        onConfirm={handleRevokeOtherSessions}
      />
    </div>
  );
}

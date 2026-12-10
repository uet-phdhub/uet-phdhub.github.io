import { AlertTriangle, Download, Lock, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { AuthUser } from '../../shared/types';
import { SupervisorStatsPanel } from '../components/SupervisorStatsPanel';
import { apiFetch, downloadBlob } from '../shared/api';
import { Button, PageTop, Panel, SegmentedControl, StatusDot, Tag, UnderlineTabs } from '../shared/ui';

type ReportsTab = 'supervisor_stats' | 'export' | 'import';

const REPORT_EXPORTS = [
  {
    title: 'Thống kê CBHD & Giờ chuẩn quy đổi — Bộ đầy đủ 5 sheet chuẩn hành chính UET (Trong/Ngoài UET × Trong/Quá hạn)',
    path: '/api/excel/export/supervisor-stats?mode=full_pack&period=year',
    filename: 'UET_ThongKe_CBHD_DayDu_5Sheet.xlsx',
    confidential: false,
  },
  {
    title: 'Sổ tổng theo dõi NCS (Tương thích "DL gốc đang dùng" — Ẩn mật)',
    path: '/api/excel/export/phd-students',
    filename: 'UET_DL_Goc_NCS.xlsx',
    confidential: false,
  },
  {
    title: 'Sổ tổng theo dõi NCS kèm CCCD & PBĐL (Mật CTSV)',
    path: '/api/excel/export/phd-students?includeConfidential=true',
    filename: 'UET_DL_Goc_NCS_Mat_PBDL.xlsx',
    confidential: true,
  },
  {
    title: 'Báo cáo Quy mô đào tạo theo Khoa / Ngành / Khóa ("TK quy mo")',
    path: '/api/excel/export/training-scale',
    filename: 'UET_TK_QuyMo_NCS.xlsx',
    confidential: false,
  },
  {
    title: 'Thống kê Số lượng HD LATS theo Khoa & CBHD ("TK số lượng HD LATS")',
    path: '/api/excel/export/supervisor-load',
    filename: 'UET_TK_SoLuong_HD_LATS.xlsx',
    confidential: false,
  },
  {
    title: 'Tổng hợp Quota & Giờ chuẩn hướng dẫn CBHD (Quy chế 3638)',
    path: '/api/excel/export/supervisor-quota',
    filename: 'UET_Quota_GioHuongDan_CBHD.xlsx',
    confidential: false,
  },
  {
    title: 'Bảng kê Nhà khoa học, Google Scholar & Thanh toán (CCCD, MST, STK)',
    path: '/api/excel/export/scientists?listType=all',
    filename: 'UET_CanBo_ThanhToan.xlsx',
    confidential: false,
  },
];

export function ReportsExcelPage({ user: _user }: { user: AuthUser }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const resolveTab = (raw: string | null): ReportsTab => {
    if (raw === 'import') return 'import';
    if (raw === 'export') return 'export';
    return 'supervisor_stats';
  };
  const [tab, setTab] = useState<ReportsTab>(() => resolveTab(searchParams.get('tab')));

  // Excel import state
  const [mode, setMode] = useState<'workbook' | 'phd_students' | 'scientists'>('workbook');
  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);

  const handleTabChange = (next: ReportsTab) => {
    setTab(next);
    setSearchParams(next === 'supervisor_stats' ? {} : { tab: next }, { replace: true });
  };

  useEffect(() => {
    setTab(resolveTab(searchParams.get('tab')));
  }, [searchParams]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setPreview(null);
    try {
      const endpoint =
        mode === 'workbook'
          ? '/api/excel/import/workbook/preview'
          : mode === 'phd_students'
            ? '/api/excel/import/phd-students/preview'
            : '/api/excel/import/scientists/preview';
      const data = await apiFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      setPreview(data);
      toast.success(`Đã đọc ${data.summary.total} dòng từ ${file.name}.`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const handleCommit = async () => {
    if (!preview?.previewId) return;
    setCommitting(true);
    try {
      const endpoint =
        mode === 'workbook'
          ? `/api/excel/import/workbook/${preview.previewId}/commit`
          : mode === 'phd_students'
            ? `/api/excel/import/phd-students/${preview.previewId}/commit`
            : `/api/excel/import/scientists/${preview.previewId}/commit`;
      const res = await apiFetch(endpoint, { method: 'POST' });
      if (mode === 'workbook') {
        toast.success(
          `Đã nhập Workbook: NCS +${res.phdCreated ?? 0}/~${res.phdUpdated ?? 0}, Cán bộ +${res.sciCreated ?? 0}/~${res.sciUpdated ?? 0}, CBHD +${res.supervisionsLinked ?? 0}, HĐ +${res.committeesLinked ?? 0}.`
        );
      } else {
        toast.success(`Đã nhập: +${res.created ?? 0} mới, ${res.updated ?? 0} cập nhật.`);
      }
      setPreview(null);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setCommitting(false);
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
      <PageTop title="Báo cáo & Excel" />

      <UnderlineTabs<ReportsTab>
        value={tab}
        onChange={handleTabChange}
        items={[
          { value: 'supervisor_stats', label: 'Thống kê CBHD & Giờ chuẩn' },
          { value: 'export', label: 'Xuất báo cáo (.xlsx)', count: REPORT_EXPORTS.length },
          { value: 'import', label: 'Nhập liệu Excel' },
        ]}
      />

      {tab === 'supervisor_stats' && <SupervisorStatsPanel />}

      {tab === 'export' && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">Mẫu báo cáo thống kê & sổ theo dõi</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {REPORT_EXPORTS.map((item) => (
              <div key={item.filename} className="px-5 py-3 flex items-center justify-between gap-3">
                <div className="text-[13px] font-medium text-slate-800 flex items-center gap-2 min-w-0">
                  {item.confidential && <Lock size={13} className="text-amber-700 shrink-0" />}
                  <span className="truncate">{item.title}</span>
                </div>
                <Button
                  size="sm"
                  variant={item.confidential ? 'tinted-warning' : 'secondary'}
                  leadingIcon={<Download size={13} />}
                  onClick={() => runDownload(item.path, item.filename)}
                >
                  Tải .xlsx
                </Button>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {tab === 'import' && (
        <Panel className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl<'workbook' | 'phd_students' | 'scientists'>
              value={mode}
              onChange={(v) => {
                setMode(v);
                setPreview(null);
              }}
              items={[
                { value: 'workbook', label: 'Workbook Tổng (5 sheet)' },
                { value: 'phd_students', label: 'Import NCS (file lẻ)' },
                { value: 'scientists', label: 'Import Cán bộ (file lẻ)' },
              ]}
            />
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Download size={13} />}
              onClick={() =>
                runDownload(
                  mode === 'scientists' ? '/api/excel/templates/scientists' : '/api/excel/templates/phd-students',
                  mode === 'scientists' ? 'UET_Mau_Import_CanBo.xlsx' : 'UET_Mau_Import_NCS.xlsx'
                )
              }
            >
              Tải file mẫu
            </Button>
          </div>

          <div className="p-5 space-y-4">
            <label className="block p-7 rounded-lg border border-dashed border-slate-300 bg-slate-50/50 hover:bg-slate-50 text-center cursor-pointer transition-colors">
              <Upload size={18} className="mx-auto text-slate-400 mb-2" />
              <div className="text-xs font-medium text-slate-700">
                {loading
                  ? 'Đang đối soát và làm sạch dữ liệu...'
                  : mode === 'workbook'
                    ? 'Chọn tệp Workbook tổng (.xlsx) để tự động nhận diện 5 sheet (DL gốc, CBHD, DS PBDL, Hội đồng, Seminar)'
                    : 'Chọn tệp .xlsx để xem trước trước khi nhập'}
              </div>
              <input type="file" accept=".xlsx,.xls" disabled={loading} onChange={handleFileSelect} className="sr-only" />
            </label>

            {preview && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border border-slate-200 bg-slate-50/80 text-xs">
                  <div className="flex flex-wrap items-center gap-3 tabular">
                    <span className="font-semibold text-slate-900">{preview.filename}</span>
                    <StatusDot tone="success">Mới: {preview.summary.create}</StatusDot>
                    <StatusDot tone="info">Cập nhật: {preview.summary.update}</StatusDot>
                    <StatusDot tone="error">Lỗi: {preview.summary.error}</StatusDot>
                    {preview.summary.skipped > 0 && <Tag tone="neutral">Bỏ qua ví dụ/rác: {preview.summary.skipped}</Tag>}
                    {preview.summary.scientistsTotal > 0 && <Tag tone="info">Cán bộ: {preview.summary.scientistsTotal}</Tag>}
                    {preview.summary.supervisionsTotal > 0 && <Tag tone="info">CBHD: {preview.summary.supervisionsTotal}</Tag>}
                    {preview.summary.committeesTotal > 0 && <Tag tone="info">HĐ/Seminar: {preview.summary.committeesTotal}</Tag>}
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={committing || preview.summary.create + preview.summary.update === 0}
                    onClick={handleCommit}
                  >
                    {committing ? 'Đang nhập...' : `Xác nhận nhập (${preview.summary.create + preview.summary.update})`}
                  </Button>
                </div>

                {preview.summary.detectedSheets?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                    <span className="text-slate-500">Sheet nhận diện:</span>
                    {preview.summary.detectedSheets.map((s: any) => (
                      <Tag key={s.key} tone="neutral">{s.name} ({s.count})</Tag>
                    ))}
                  </div>
                )}

                {preview.summary.globalWarnings?.length > 0 && (
                  <div className="px-3.5 py-2 rounded-md border border-amber-200 bg-amber-50/60 text-xs text-amber-900 space-y-1">
                    {preview.summary.globalWarnings.map((w: string, i: number) => (
                      <div key={i} className="flex items-center gap-1.5">
                        <AlertTriangle size={12} className="shrink-0 text-amber-700" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="border border-slate-200 rounded-md overflow-x-auto max-h-[380px]">
                  <table className="uet-table">
                    <thead>
                      <tr>
                        <th className="px-3 py-2">Dòng</th>
                        <th className="px-3 py-2">Thao tác</th>
                        <th className="px-3 py-2">{mode === 'scientists' ? 'Họ tên' : 'Mã & Họ tên'}</th>
                        <th className="px-3 py-2">{mode === 'scientists' ? 'Email / Đơn vị' : 'Khóa / Ngành / CBHD'}</th>
                        <th className="px-3 py-2">Kết quả / Chuẩn hóa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r: any) => (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-2 mono text-xs text-slate-500">{r.rowNumber}</td>
                          <td className="px-3 py-2">
                            <Tag tone={r.action === 'create' ? 'success' : r.action === 'update' ? 'info' : 'error'}>
                              {r.action === 'create' ? 'Tạo mới' : r.action === 'update' ? 'Cập nhật' : 'Lỗi'}
                            </Tag>
                          </td>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {mode === 'scientists'
                              ? `${r.data.title_display || ''} ${r.data.full_name || '—'}`
                              : `${r.data.phd_code || '—'} · ${r.data.full_name || '—'}`}
                          </td>
                          <td className="px-3 py-2 text-xs text-slate-600">
                            {mode === 'scientists'
                              ? `${r.data.email || '—'} · ${r.data.work_unit || '—'}`
                              : `${r.data.cohort || '—'} · ${r.data.major_name || '—'}${r.supervisorsPreview?.length ? ` · ${r.supervisorsPreview.join('; ')}` : ''}`}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            {r.errors?.length ? (
                              <span className="text-rose-700 font-medium">{r.errors.join('; ')}</span>
                            ) : r.warnings?.length ? (
                              <span className="text-amber-800">{r.warnings.join('; ')}</span>
                            ) : (
                              <span className="text-emerald-700">Hợp lệ</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}

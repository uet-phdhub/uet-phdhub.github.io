import express, { Router } from 'express';
import { MAX_DOCUMENT_BYTES } from '../config';
import { db } from '../db';
import { authenticateToken, isAdminOrStaff, requireRoles } from '../middlewares/auth';
import { recordSecretAccess } from '../services/audit';
import {
  buildPhdTemplateWorkbook,
  buildScientistTemplateWorkbook,
  commitPhdImport,
  commitScientistImport,
  commitWorkbookImport,
  exportPhdListWorkbook,
  exportScientistPaymentWorkbook,
  exportSupervisorLoadWorkbook,
  exportSupervisorQuotaWorkbook,
  exportTrainingScaleWorkbook,
  previewPhdImport,
  previewScientistImport,
  previewWorkbookImport,
} from '../services/excel';
import {
  computeSupervisorStats,
  type SupervisorHoursPeriod,
  type SupervisorScopeFilter,
  type SupervisorStatsOptions,
  type SupervisorTermFilter,
} from '../../shared/supervisorStats';
import {
  buildSupervisorStatsFilteredWorkbook,
  buildSupervisorStatsFullPackWorkbook,
} from '../services/supervisorStatsExcel';
import { getRegulationConfig } from '../services/settings';
import type { AuthedRequest } from '../types';
import { loadEnrichedPhdList } from './phd.routes';
import { loadEnrichedScientists } from './scientists.routes';

export const excelRouter = Router();

excelRouter.get('/api/excel/templates/phd-students', authenticateToken, requireRoles('admin', 'staff'), (_req, res) => {
  const buf = buildPhdTemplateWorkbook();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="UET_Mau_Import_NCS.xlsx"');
  res.send(buf);
});

excelRouter.get('/api/excel/templates/scientists', authenticateToken, requireRoles('admin', 'staff'), (_req, res) => {
  const buf = buildScientistTemplateWorkbook();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="UET_Mau_Import_CanBo.xlsx"');
  res.send(buf);
});

const rawExcelMiddleware = express.raw({
  type: '*/*',
  limit: `${Math.ceil(MAX_DOCUMENT_BYTES / (1024 * 1024)) + 1}mb`,
});

// Master Multi-Sheet Workbook Import (DL gốc + CBHD + DS PBDL + Hội đồng + Seminar)
excelRouter.post(
  '/api/excel/import/workbook/preview',
  authenticateToken,
  requireRoles('admin', 'staff'),
  rawExcelMiddleware,
  async (req: AuthedRequest, res) => {
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (!buf.length) return res.status(400).json({ error: 'Vui lòng chọn file Excel Workbook (.xlsx).' });
      let filename = String(req.headers['x-file-name'] || 'uet-workbook.xlsx');
      try {
        filename = decodeURIComponent(filename);
      } catch {}
      const result = await previewWorkbookImport(buf, filename, req.user!.id);
      res.json(result);
    } catch (err: any) {
      res.status(422).json({ error: err?.message || 'Không đọc được file Workbook tổng.' });
    }
  }
);

excelRouter.post(
  '/api/excel/import/workbook/:previewId/commit',
  authenticateToken,
  requireRoles('admin', 'staff'),
  async (req: AuthedRequest, res) => {
    try {
      const result = await commitWorkbookImport(String(req.params.previewId), req.user!);
      res.json(result);
    } catch (err: any) {
      res.status(409).json({ error: err?.message || 'Không thể commit bản xem trước Workbook.' });
    }
  }
);

excelRouter.post(
  '/api/excel/import/phd-students/preview',
  authenticateToken,
  requireRoles('admin', 'staff'),
  rawExcelMiddleware,
  async (req: AuthedRequest, res) => {
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (!buf.length) return res.status(400).json({ error: 'Vui lòng chọn file Excel (.xlsx).' });
      let filename = String(req.headers['x-file-name'] || 'import-ncs.xlsx');
      try {
        filename = decodeURIComponent(filename);
      } catch {}
      const result = await previewPhdImport(buf, filename, req.user!.id);
      res.json(result);
    } catch (err: any) {
      res.status(422).json({ error: err?.message || 'Không đọc được file Excel NCS.' });
    }
  }
);

excelRouter.post(
  '/api/excel/import/phd-students/:previewId/commit',
  authenticateToken,
  requireRoles('admin', 'staff'),
  async (req: AuthedRequest, res) => {
    try {
      const result = await commitPhdImport(String(req.params.previewId), req.user!);
      res.json(result);
    } catch (err: any) {
      res.status(409).json({ error: err?.message || 'Không thể commit bản xem trước.' });
    }
  }
);

excelRouter.post(
  '/api/excel/import/scientists/preview',
  authenticateToken,
  requireRoles('admin', 'staff'),
  rawExcelMiddleware,
  async (req: AuthedRequest, res) => {
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (!buf.length) return res.status(400).json({ error: 'Vui lòng chọn file Excel (.xlsx).' });
      let filename = String(req.headers['x-file-name'] || 'import-canbo.xlsx');
      try {
        filename = decodeURIComponent(filename);
      } catch {}
      const result = await previewScientistImport(buf, filename, req.user!.id);
      res.json(result);
    } catch (err: any) {
      res.status(422).json({ error: err?.message || 'Không đọc được file Excel Cán bộ.' });
    }
  }
);

excelRouter.post(
  '/api/excel/import/scientists/:previewId/commit',
  authenticateToken,
  requireRoles('admin', 'staff'),
  async (req: AuthedRequest, res) => {
    try {
      const result = await commitScientistImport(String(req.params.previewId), req.user!);
      res.json(result);
    } catch (err: any) {
      res.status(409).json({ error: err?.message || 'Không thể commit bản xem trước Cán bộ.' });
    }
  }
);

excelRouter.get('/api/excel/export/phd-students', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const q = req.query;
  const config = await getRegulationConfig();
  const items = await loadEnrichedPhdList(
    {
      search: typeof q.search === 'string' ? q.search : undefined,
      facultyId: q.facultyId ? Number(q.facultyId) : undefined,
      majorId: q.majorId ? Number(q.majorId) : undefined,
      cohort: typeof q.cohort === 'string' ? q.cohort : undefined,
      studyStatus: typeof q.studyStatus === 'string' ? q.studyStatus : undefined,
      pubStatus: typeof q.pubStatus === 'string' ? q.pubStatus : undefined,
      deadlineAlert: typeof q.deadlineAlert === 'string' ? q.deadlineAlert : undefined,
    },
    req.user!
  );
  const includeConfidential = q.includeConfidential === 'true' && isAdminOrStaff(req.user!);
  if (includeConfidential) {
    await recordSecretAccess(req.user, 'ir_export', 'all', `Xuất Excel Sổ tổng NCS kèm CCCD & PBĐL mật (${items.length} hồ sơ)`, req);
  }
  const buf = exportPhdListWorkbook(items, config, includeConfidential);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="UET_DL_Goc_NCS_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

excelRouter.get('/api/excel/export/training-scale', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const [items, facsRes, majorsRes] = await Promise.all([
    loadEnrichedPhdList({}, req.user!),
    db.execute('SELECT * FROM faculties WHERE active = 1 ORDER BY id ASC'),
    db.execute('SELECT * FROM majors WHERE active = 1 ORDER BY id ASC'),
  ]);
  const buf = exportTrainingScaleWorkbook(items, facsRes.rows as any[], majorsRes.rows as any[]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="UET_TK_QuyMo_NCS_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

excelRouter.get('/api/excel/export/supervisor-load', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const [config, items] = await Promise.all([
    getRegulationConfig(),
    loadEnrichedScientists({ listType: 'all' }, req.user!),
  ]);
  const buf = exportSupervisorLoadWorkbook(items, config);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="UET_TK_SoLuong_HD_LATS_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

excelRouter.get('/api/excel/export/supervisor-quota', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const items = await loadEnrichedScientists({ listType: 'supervisor' }, req.user!);
  const buf = exportSupervisorQuotaWorkbook(items);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="UET_Quota_GioHuongDan_CBHD_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

excelRouter.get('/api/excel/export/scientists', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const listType = typeof req.query.listType === 'string' ? req.query.listType : 'all';
  const items = await loadEnrichedScientists({ listType }, req.user!);
  const names: Record<string, string> = {
    all: 'TatCa_CanBo',
    supervisor: 'CBHD',
    seminar: 'HD_Seminar',
    independent_reviewer: 'PBDL_Mat',
    defense_council: 'HD_DanhGia_LATS',
  };
  const label = names[listType] || 'CanBo';
  await recordSecretAccess(
    req.user,
    listType === 'independent_reviewer' ? 'ir_export' : 'scientist_financial',
    listType,
    `Xuất Excel bảng kê Cán bộ & CCCD/MST/STK (${items.length} dòng)`,
    req
  );
  const buf = exportScientistPaymentWorkbook(items, label);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="UET_CanBo_ThanhToan_${label}_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
});

function parseSupervisorStatsQuery(q: Record<string, any>): SupervisorStatsOptions {
  const scopeRaw = String(q.scope || 'all');
  const scope: SupervisorScopeFilter =
    scopeRaw === 'internal' || scopeRaw === 'external' ? scopeRaw : 'all';

  const termRaw = String(q.term || 'all');
  const term: SupervisorTermFilter =
    termRaw === 'in_term' || termRaw === 'overdue' ? termRaw : 'all';

  const periodRaw = String(q.period || 'year');
  const period: SupervisorHoursPeriod = periodRaw === 'semester' ? 'semester' : 'year';

  const asOfDate =
    typeof q.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.asOfDate.trim())
      ? q.asOfDate.trim()
      : undefined;

  const includeDefended = q.includeDefended === 'true' || q.includeDefended === '1';
  const countOverdueHours = q.countOverdueHours === 'true' || q.countOverdueHours === '1';

  return { scope, term, period, asOfDate, includeDefended, countOverdueHours };
}

async function loadSupervisionStatSourceRows() {
  const res = await db.execute(
    `SELECT ps.scientist_id,
            s.full_name as scientist_full_name,
            s.academic_rank,
            s.academic_degree,
            s.title_display,
            s.work_unit,
            s.is_internal,
            ps.role,
            p.id as phd_id,
            p.phd_code,
            p.full_name as phd_full_name,
            p.cohort,
            f.short_name as faculty_name,
            p.admission_category,
            p.study_status,
            p.is_completed,
            p.standard_deadline,
            p.training_start_date
     FROM phd_supervisions ps
     JOIN scientists s ON s.id = ps.scientist_id
     JOIN phd_students p ON p.id = ps.phd_student_id
     LEFT JOIN faculties f ON f.id = p.faculty_id
     WHERE ps.is_active = 1`
  );
  return res.rows as any[];
}

excelRouter.get(
  '/api/reports/supervisor-stats',
  authenticateToken,
  requireRoles('admin', 'staff'),
  async (req: AuthedRequest, res) => {
    try {
      const opts = parseSupervisorStatsQuery(req.query as Record<string, any>);
      const rawRows = await loadSupervisionStatSourceRows();
      const result = computeSupervisorStats(rawRows, opts);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Không thể tải thống kê Cán bộ hướng dẫn.' });
    }
  }
);

excelRouter.get(
  '/api/excel/export/supervisor-stats',
  authenticateToken,
  requireRoles('admin', 'staff'),
  async (req: AuthedRequest, res) => {
    try {
      const opts = parseSupervisorStatsQuery(req.query as Record<string, any>);
      const mode = String(req.query.mode || 'filtered');
      const rawRows = await loadSupervisionStatSourceRows();
      const dateTag = opts.asOfDate || new Date().toISOString().slice(0, 10);

      let buf: Buffer;
      let filename: string;
      if (mode === 'full_pack') {
        buf = await buildSupervisorStatsFullPackWorkbook(rawRows, {
          period: opts.period,
          asOfDate: opts.asOfDate,
          includeDefended: opts.includeDefended,
          countOverdueHours: opts.countOverdueHours,
        });
        filename = `UET_ThongKe_CBHD_DayDu_5Sheet_${dateTag}.xlsx`;
      } else {
        const result = computeSupervisorStats(rawRows, opts);
        buf = await buildSupervisorStatsFilteredWorkbook(result);
        const scopeTag =
          result.options.scope === 'internal'
            ? 'TrongUET'
            : result.options.scope === 'external'
              ? 'NgoaiUET'
              : 'TatCa';
        const termTag =
          result.options.term === 'in_term'
            ? 'TrongHan'
            : result.options.term === 'overdue'
              ? 'QuaHan'
              : 'TatCaHan';
        const periodTag = result.options.period === 'semester' ? 'HocKy' : 'NamHoc';
        filename = `UET_ThongKe_CBHD_${scopeTag}_${termTag}_${periodTag}_${dateTag}.xlsx`;
      }

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Không thể xuất file Excel thống kê CBHD.' });
    }
  }
);

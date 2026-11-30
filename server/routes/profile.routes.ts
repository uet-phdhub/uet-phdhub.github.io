import { Router } from 'express';
import { COMMITTEE_MEMBER_ROLE_LABELS } from '../../shared/regulation3638';
import type { UserNotificationPrefs } from '../../shared/types';
import { db } from '../db';
import { authenticateToken, invalidateUserCache, isAdminOrStaff, signAuthToken } from '../middlewares/auth';
import { recordAudit, recordAuthEvent } from '../services/audit';
import type { AuthedRequest } from '../types';
import { loadEnrichedPhdDetail } from './phd.routes';
import { loadEnrichedScientists } from './scientists.routes';

export const profileRouter = Router();

export const DEFAULT_NOTIFICATION_PREFS: UserNotificationPrefs = {
  deadline_email: true,
  request_email: true,
  progress_cycle_email: true,
  system_email: true,
};

export function parseNotificationPrefs(raw: unknown): UserNotificationPrefs {
  if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      deadline_email: parsed?.deadline_email !== false,
      request_email: parsed?.request_email !== false,
      progress_cycle_email: parsed?.progress_cycle_email !== false,
      system_email: parsed?.system_email !== false,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

profileRouter.get('/api/profile/me', authenticateToken, async (req: AuthedRequest, res) => {
  const user = req.user!;

  const [userRowRes, authEventsRes] = await Promise.all([
    db.execute({
      sql: `SELECT id, email, name, picture, role, is_supervisor, scientist_id, phd_student_id,
                   active, token_version, expires_at, last_login_at, created_at,
                   job_title, department, phone, secondary_email, signature_text,
                   notification_prefs_json, managed_faculty_id
            FROM users WHERE id = ?`,
      args: [user.id],
    }),
    db.execute({
      sql: `SELECT id, event_type, reason, ip_address, user_agent, created_at
            FROM auth_events
            WHERE lower(email) = ?
            ORDER BY id DESC LIMIT 10`,
      args: [user.email.toLowerCase()],
    }),
  ]);

  const userRow = userRowRes.rows[0] as any;
  if (!userRow) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });

  const notificationPrefs = parseNotificationPrefs(userRow.notification_prefs_json);

  let phdProfile: any = null;
  let openReportingCycles: any[] = [];
  if (user.phd_student_id) {
    phdProfile = await loadEnrichedPhdDetail(user.phd_student_id, user);
    const cycles = (
      await db.execute({
        sql: `SELECT rc.*,
                     (SELECT COUNT(*) FROM phd_progress_reports pr WHERE pr.cycle_id = rc.id AND pr.phd_student_id = ?) as submitted_count
              FROM reporting_cycles rc
              WHERE rc.status = 'open'
              ORDER BY rc.due_date ASC`,
        args: [user.phd_student_id],
      })
    ).rows as any[];
    openReportingCycles = cycles;
  }

  let scientistProfile: any = null;
  let paymentHistory: any[] = [];
  if (user.scientist_id) {
    const scis = await loadEnrichedScientists({ scientistId: user.scientist_id }, user);
    scientistProfile = scis[0] || null;

    // Load confirmed/paid remuneration history for this scientist (ALWAYS anonymize IR PhD identity!)
    const payRows = (
      await db.execute({
        sql: `SELECT pi.id, pi.source_type, pi.role_code, pi.description, pi.quantity,
                     pi.unit_amount, pi.gross_amount, pi.tax_amount, pi.net_amount,
                     pb.batch_code, pb.title as batch_title, pb.status as batch_status,
                     pb.period_from, pb.period_to, pb.voucher_no, pb.created_at as batch_created_at
              FROM payment_items pi
              JOIN payment_batches pb ON pb.id = pi.batch_id
              WHERE pi.scientist_id = ? AND pb.status IN ('confirmed', 'paid')
              ORDER BY pb.id DESC, pi.id DESC
              LIMIT 50`,
        args: [user.scientist_id],
      })
    ).rows as any[];
    paymentHistory = payRows.map((p) => ({
      ...p,
      description:
        p.source_type === 'independent_review'
          ? 'Nhận xét phản biện độc lập LATS (Ẩn danh)'
          : p.description,
      role_label: COMMITTEE_MEMBER_ROLE_LABELS[p.role_code] || p.role_code,
    }));
  }

  let adminActivity: any = null;
  if (isAdminOrStaff(user)) {
    const [recentAuditsRes, pendingReqRes, unlinkedPhdRes, unlinkedSciRes] = await Promise.all([
      db.execute({
        sql: `SELECT id, action, entity_type, entity_id, summary, created_at
              FROM audit_logs
              WHERE actor_user_id = ? OR lower(actor_email) = ?
              ORDER BY id DESC LIMIT 10`,
        args: [user.id, user.email.toLowerCase()],
      }),
      db.execute("SELECT COUNT(*) as c FROM change_requests WHERE status IN ('submitted', 'supervisor_approved')"),
      db.execute("SELECT COUNT(*) as c FROM phd_students WHERE is_completed = 0 AND (email IS NULL OR trim(email) = '')"),
      db.execute("SELECT COUNT(*) as c FROM scientists WHERE is_supervisor = 1 AND (email IS NULL OR trim(email) = '')"),
    ]);
    adminActivity = {
      recentAudits: recentAuditsRes.rows,
      pendingRequests: Number((pendingReqRes.rows[0] as any)?.c || 0),
      unlinkedActivePhds: Number((unlinkedPhdRes.rows[0] as any)?.c || 0),
      unlinkedSupervisors: Number((unlinkedSciRes.rows[0] as any)?.c || 0),
    };
  }

  // Compute profile completeness checklist tailored to user's primary role
  const missing: Array<{ field: string; label: string }> = [];
  let totalChecks = 0;
  if (user.role === 'phd_student' && phdProfile) {
    const checks: Array<[string, string, unknown]> = [
      ['phone', 'Số điện thoại', phdProfile.phone || userRow.phone],
      ['work_unit', 'Đơn vị công tác', phdProfile.work_unit],
      ['google_scholar_url', 'Link Google Scholar / ORCID', phdProfile.google_scholar_url || phdProfile.orcid],
      ['research_bio', 'Tóm tắt hướng nghiên cứu', phdProfile.research_bio],
    ];
    totalChecks = checks.length;
    for (const [field, label, val] of checks) {
      if (!String(val || '').trim()) missing.push({ field, label });
    }
  } else if (scientistProfile) {
    const checks: Array<[string, string, unknown]> = [
      ['phone', 'Số điện thoại', scientistProfile.phone || userRow.phone],
      ['work_unit', 'Đơn vị công tác', scientistProfile.work_unit],
      ['specialization', 'Chuyên ngành', scientistProfile.specialization],
      ['google_scholar_url', 'Google Scholar / ORCID', scientistProfile.google_scholar_url || scientistProfile.orcid],
      ['cccd', 'Số CCCD', scientistProfile.cccd],
      ['tax_code', 'Mã số thuế TNCN', scientistProfile.tax_code],
      ['bank_account', 'Số tài khoản & Ngân hàng', scientistProfile.bank_account && scientistProfile.bank_name ? 'ok' : ''],
    ];
    totalChecks = checks.length;
    for (const [field, label, val] of checks) {
      if (!String(val || '').trim()) missing.push({ field, label });
    }
  } else {
    const checks: Array<[string, string, unknown]> = [
      ['name', 'Họ và tên hiển thị', userRow.name],
      ['job_title', 'Chức vụ công tác', userRow.job_title],
      ['department', 'Phòng / Đơn vị', userRow.department],
      ['phone', 'Số điện thoại liên hệ', userRow.phone],
    ];
    totalChecks = checks.length;
    for (const [field, label, val] of checks) {
      if (!String(val || '').trim()) missing.push({ field, label });
    }
  }
  const completenessPercent = totalChecks > 0 ? Math.round(((totalChecks - missing.length) / totalChecks) * 100) : 100;

  res.json({
    account: {
      id: Number(userRow.id),
      email: userRow.email,
      name: userRow.name,
      picture: userRow.picture || null,
      role: userRow.role,
      is_supervisor: Number(userRow.is_supervisor || 0),
      scientist_id: userRow.scientist_id ? Number(userRow.scientist_id) : null,
      phd_student_id: userRow.phd_student_id ? Number(userRow.phd_student_id) : null,
      job_title: userRow.job_title || '',
      department: userRow.department || '',
      phone: userRow.phone || '',
      secondary_email: userRow.secondary_email || '',
      signature_text: userRow.signature_text || '',
      last_login_at: userRow.last_login_at || null,
      created_at: userRow.created_at || null,
      notification_prefs: notificationPrefs,
    },
    completeness: {
      percent: completenessPercent,
      missing,
    },
    authEvents: authEventsRes.rows,
    phdProfile,
    openReportingCycles,
    scientistProfile,
    paymentHistory,
    adminActivity,
  });
});

profileRouter.put('/api/profile/me', authenticateToken, async (req: AuthedRequest, res) => {
  const user = req.user!;
  const b = req.body || {};

  const existingUser = (await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [user.id] })).rows[0] as any;
  if (!existingUser) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });

  const nextName = b.name !== undefined && String(b.name).trim() ? String(b.name).trim() : existingUser.name;
  const nextJobTitle = b.job_title !== undefined ? String(b.job_title).trim() : existingUser.job_title || '';
  const nextDept = b.department !== undefined ? String(b.department).trim() : existingUser.department || '';
  const nextPhone = b.phone !== undefined ? String(b.phone).trim() : existingUser.phone || '';
  const nextSecEmail = b.secondary_email !== undefined ? String(b.secondary_email).trim().toLowerCase() : existingUser.secondary_email || '';
  const nextSig = b.signature_text !== undefined ? String(b.signature_text).trim() : existingUser.signature_text || '';
  const nextPrefs = b.notification_prefs
    ? JSON.stringify(parseNotificationPrefs(b.notification_prefs))
    : existingUser.notification_prefs_json || '{}';

  await db.execute({
    sql: `UPDATE users
          SET name = ?, job_title = ?, department = ?, phone = ?, secondary_email = ?,
              signature_text = ?, notification_prefs_json = ?, updated_at = datetime('now', '+7 hours')
          WHERE id = ?`,
    args: [nextName, nextJobTitle, nextDept, nextPhone, nextSecEmail, nextSig, nextPrefs, user.id],
  });

  // Safe self-service sync for PhD student (STRICTLY contact & academic fields — NEVER legal fields!)
  if (user.phd_student_id && b.phdSelfUpdate && typeof b.phdSelfUpdate === 'object') {
    const p = b.phdSelfUpdate;
    const curPhd = (await db.execute({ sql: 'SELECT * FROM phd_students WHERE id = ?', args: [user.phd_student_id] })).rows[0] as any;
    if (curPhd) {
      await db.execute({
        sql: `UPDATE phd_students
              SET phone = ?, secondary_email = ?, work_unit = ?,
                  google_scholar_url = ?, orcid = ?, research_bio = ?,
                  updated_at = datetime('now', '+7 hours')
              WHERE id = ?`,
        args: [
          p.phone !== undefined ? String(p.phone).trim() : curPhd.phone || '',
          p.secondary_email !== undefined ? String(p.secondary_email).trim().toLowerCase() : curPhd.secondary_email || '',
          p.work_unit !== undefined ? String(p.work_unit).trim() : curPhd.work_unit || '',
          p.google_scholar_url !== undefined ? String(p.google_scholar_url).trim() : curPhd.google_scholar_url || '',
          p.orcid !== undefined ? String(p.orcid).trim() : curPhd.orcid || '',
          p.research_bio !== undefined ? String(p.research_bio).trim() : curPhd.research_bio || '',
          user.phd_student_id,
        ],
      });
    }
  }

  // Safe self-service sync for Scientist / Supervisor (contact, academic, payment info — NEVER rank/degree/quota!)
  if (user.scientist_id && b.scientistSelfUpdate && typeof b.scientistSelfUpdate === 'object') {
    const s = b.scientistSelfUpdate;
    const curSci = (await db.execute({ sql: 'SELECT * FROM scientists WHERE id = ?', args: [user.scientist_id] })).rows[0] as any;
    if (curSci) {
      await db.execute({
        sql: `UPDATE scientists
              SET specialization = ?, work_unit = ?, phone = ?,
                  google_scholar_url = ?, orcid = ?, research_bio = ?,
                  bank_account = ?, bank_name = ?, cccd = ?, cccd_issue_date = ?,
                  tax_code = ?, tax_code_issue_date = ?,
                  updated_at = datetime('now', '+7 hours')
              WHERE id = ?`,
        args: [
          s.specialization !== undefined ? String(s.specialization).trim() : curSci.specialization || '',
          s.work_unit !== undefined ? String(s.work_unit).trim() : curSci.work_unit || '',
          s.phone !== undefined ? String(s.phone).trim() : curSci.phone || '',
          s.google_scholar_url !== undefined ? String(s.google_scholar_url).trim() : curSci.google_scholar_url || '',
          s.orcid !== undefined ? String(s.orcid).trim() : curSci.orcid || '',
          s.research_bio !== undefined ? String(s.research_bio).trim() : curSci.research_bio || '',
          s.bank_account !== undefined ? String(s.bank_account).trim() : curSci.bank_account || '',
          s.bank_name !== undefined ? String(s.bank_name).trim() : curSci.bank_name || '',
          s.cccd !== undefined ? String(s.cccd).trim() : curSci.cccd || '',
          s.cccd_issue_date !== undefined ? String(s.cccd_issue_date).trim() : curSci.cccd_issue_date || '',
          s.tax_code !== undefined ? String(s.tax_code).trim() : curSci.tax_code || '',
          s.tax_code_issue_date !== undefined ? String(s.tax_code_issue_date).trim() : curSci.tax_code_issue_date || '',
          user.scientist_id,
        ],
      });
    }
  }

  await recordAudit(user, 'update_own_profile', 'users', user.id, `Người dùng ${user.email} cập nhật hồ sơ cá nhân`);
  invalidateUserCache(user.id);
  res.json({ ok: true, name: nextName });
});

profileRouter.post('/api/profile/revoke-other-sessions', authenticateToken, async (req: AuthedRequest, res) => {
  const user = req.user!;
  await db.execute({
    sql: "UPDATE users SET token_version = COALESCE(token_version, 1) + 1, updated_at = datetime('now', '+7 hours') WHERE id = ?",
    args: [user.id],
  });
  invalidateUserCache(user.id);
  const row = (await db.execute({ sql: 'SELECT token_version FROM users WHERE id = ?', args: [user.id] })).rows[0] as any;
  const newTv = Number(row?.token_version || 1);
  const freshToken = signAuthToken({ id: user.id, email: user.email, role: user.role, token_version: newTv });

  await recordAuthEvent(user.email, 'self_revoke_sessions', `Người dùng tự đăng xuất mọi thiết bị khác (tv=${newTv})`, req);
  await recordAudit(user, 'revoke_own_sessions', 'users', user.id, `Tự thu hồi các phiên đăng nhập khác (tv=${newTv})`);

  res.json({ ok: true, token: freshToken, token_version: newTv });
});

import { Router } from 'express';
import { db, executeBatch } from '../db';
import { authenticateToken, requireRoles } from '../middlewares/auth';
import { recordAudit } from '../services/audit';
import {
  createNotification,
  emailDailySendCap,
  emailSentTodayCount,
  getActiveEmailProvider,
  getEmailRedirectTo,
  isEmailAutoDrainEnabled,
  sendQueuedNotificationBatch,
} from '../services/email';
import { scanAndQueueDeadlineReminders } from '../services/reminders';
import { getReminderScheduleConfig, saveReminderScheduleConfig, shouldRunAutoReminderToday } from '../services/settings';
import type { AuthedRequest } from '../types';

export const notificationsRouter = Router();

notificationsRouter.get('/api/notifications/my', authenticateToken, async (req: AuthedRequest, res) => {
  const email = req.user!.email.toLowerCase();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
  const rows = (
    await db.execute({
      sql: `SELECT id, type, subject, body, delivery_mode, status, is_read, phd_student_id, created_at
            FROM notifications
            WHERE lower(recipient_email) = ?
            ORDER BY id DESC
            LIMIT ?`,
      args: [email, limit],
    })
  ).rows;
  const unreadRow = (
    await db.execute({
      sql: 'SELECT COUNT(*) as c FROM notifications WHERE lower(recipient_email) = ? AND is_read = 0',
      args: [email],
    })
  ).rows[0] as any;
  res.json({ items: rows, unreadCount: Number(unreadRow?.c || 0) });
});

notificationsRouter.post('/api/notifications/:id/read', authenticateToken, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  await db.execute({
    sql: 'UPDATE notifications SET is_read = 1 WHERE id = ? AND lower(recipient_email) = ?',
    args: [id, req.user!.email.toLowerCase()],
  });
  res.json({ ok: true });
});

notificationsRouter.post('/api/notifications/read-all', authenticateToken, async (req: AuthedRequest, res) => {
  await db.execute({
    sql: 'UPDATE notifications SET is_read = 1 WHERE lower(recipient_email) = ? AND is_read = 0',
    args: [req.user!.email.toLowerCase()],
  });
  res.json({ ok: true });
});

notificationsRouter.get('/api/notifications/admin', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const statusParam = String(req.query.status || 'all').trim();
  const validFilter = ['queued', 'failed', 'sent', 'website_only'].includes(statusParam) ? statusParam : null;

  const [sentToday, countsRes, recentRes, schedule] = await Promise.all([
    emailSentTodayCount(),
    db.execute(`
      SELECT status, COUNT(*) as count
      FROM notifications
      GROUP BY status
    `),
    validFilter
      ? db.execute({
          sql: `SELECT id, recipient_email, type, subject, body, delivery_mode, status, provider, error, sent_at, created_at
                FROM notifications
                WHERE status = ?
                ORDER BY id DESC
                LIMIT 150`,
          args: [validFilter],
        })
      : db.execute(`
          SELECT id, recipient_email, type, subject, body, delivery_mode, status, provider, error, sent_at, created_at
          FROM notifications
          ORDER BY id DESC
          LIMIT 150
        `),
    getReminderScheduleConfig(),
  ]);

  const byStatus: Record<string, number> = {};
  for (const r of countsRes.rows as any[]) {
    byStatus[String(r.status)] = Number(r.count || 0);
  }
  const dailyCap = emailDailySendCap();
  res.json({
    stats: {
      provider: getActiveEmailProvider(),
      redirectTo: getEmailRedirectTo(),
      autoDrain: isEmailAutoDrainEnabled() && schedule.autoDrainQueue,
      envAutoDrain: isEmailAutoDrainEnabled(),
      sentToday,
      dailyCap,
      remainingToday: Math.max(0, dailyCap - sentToday),
      queued: byStatus.queued || 0,
      sent: byStatus.sent || 0,
      failed: byStatus.failed || 0,
      websiteOnly: byStatus.website_only || 0,
      total: (byStatus.queued || 0) + (byStatus.sent || 0) + (byStatus.failed || 0) + (byStatus.website_only || 0),
    },
    schedule,
    items: recentRes.rows,
  });
});

notificationsRouter.get('/api/notifications/reminder-settings', authenticateToken, requireRoles('admin', 'staff'), async (_req: AuthedRequest, res) => {
  res.json({ schedule: await getReminderScheduleConfig(true) });
});

notificationsRouter.put('/api/notifications/reminder-settings', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const before = await getReminderScheduleConfig(true);
  const updated = await saveReminderScheduleConfig(req.body || {});
  await recordAudit(
    req.user,
    'update_reminder_schedule',
    'settings',
    'reminder_schedule_config',
    `Cập nhật lịch nhắc hạn tự động: ${updated.frequency}, Digest CTSV=${updated.staffDigestMode ? 'Bật' : 'Tắt'}, Tự xả=${updated.autoDrainQueue ? 'Bật' : 'Tắt'}`,
    before,
    updated
  );
  res.json({ schedule: updated });
});

notificationsRouter.post('/api/notifications/send', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const { targetGroup = 'custom', emails = [], subject, body, delivery_mode = 'website_and_email' } = req.body || {};
  if (!subject || !body) {
    return res.status(400).json({ error: 'Vui lòng nhập tiêu đề và nội dung thông báo.' });
  }

  const recipientSet = new Set<string>();
  if (targetGroup === 'all_active_phds') {
    const rows = (await db.execute("SELECT email FROM phd_students WHERE is_completed = 0 AND study_status IN ('studying','extended','ready_defense') AND email IS NOT NULL AND email != ''")).rows as any[];
    rows.forEach((r) => recipientSet.add(String(r.email).toLowerCase()));
  } else if (targetGroup === 'all_supervisors') {
    const rows = (await db.execute("SELECT email FROM scientists WHERE is_supervisor = 1 AND email IS NOT NULL AND email != ''")).rows as any[];
    rows.forEach((r) => recipientSet.add(String(r.email).toLowerCase()));
  } else if (targetGroup === 'all_staff') {
    const rows = (await db.execute("SELECT email FROM users WHERE role IN ('admin','staff') AND active = 1")).rows as any[];
    rows.forEach((r) => recipientSet.add(String(r.email).toLowerCase()));
  } else if (Array.isArray(emails)) {
    emails.forEach((e) => {
      const cleaned = String(e || '').trim().toLowerCase();
      if (cleaned.includes('@')) recipientSet.add(cleaned);
    });
  }

  if (recipientSet.size === 0) {
    return res.status(400).json({ error: 'Không có địa chỉ email người nhận hợp lệ.' });
  }

  let created = 0;
  for (const email of recipientSet) {
    const id = await createNotification({
      recipient_email: email,
      type: 'manual_announcement',
      subject: String(subject).trim(),
      body: String(body).trim(),
      delivery_mode: delivery_mode === 'website_only' ? 'website_only' : 'website_and_email',
      created_by_user_id: req.user!.id,
    });
    if (id) created++;
  }

  await recordAudit(req.user, 'send_notification', 'notifications', targetGroup, `Tạo ${created} thông báo "${subject}" (${delivery_mode})`);
  res.json({ created, delivery_mode });
});

notificationsRouter.post('/api/notifications/scan-deadlines', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const result = await scanAndQueueDeadlineReminders(req.user!.id);
  await recordAudit(req.user, 'scan_deadlines', 'notifications', 'manual', `Quét nhắc hạn NCS: tạo ${result.notificationsCreated} thông báo`);
  res.json(result);
});

notificationsRouter.post('/api/notifications/process-queue', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const result = await sendQueuedNotificationBatch({ ignoreBatchSize: false });
  res.json(result);
});

notificationsRouter.post('/api/notifications/retry-failed', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const upd = await db.execute("UPDATE notifications SET status = 'queued', error = NULL WHERE status = 'failed'");
  const queueRes = await sendQueuedNotificationBatch({ ignoreBatchSize: false });
  await recordAudit(req.user, 'retry_failed_emails', 'notifications', 'failed', `Đưa ${upd.rowsAffected || 0} email lỗi về hàng đợi`);
  res.json({ requeued: upd.rowsAffected || 0, ...queueRes });
});

notificationsRouter.post('/api/notifications/clear-queue', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const upd = await db.execute("UPDATE notifications SET status = 'website_only', error = NULL WHERE status IN ('queued', 'failed')");
  const cleared = Number(upd.rowsAffected || 0);
  await recordAudit(req.user, 'clear_email_queue', 'notifications', 'queue', `Chuyển ${cleared} email chờ/lỗi sang chế độ chỉ hiển thị web`);
  res.json({ cleared });
});

notificationsRouter.post('/api/notifications/bulk-delete', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const body = req.body || {};
  const action: 'cancel_to_web' | 'delete' = body.action === 'cancel_to_web' ? 'cancel_to_web' : 'delete';

  // Case 1: Specific selected IDs
  if (Array.isArray(body.ids) && body.ids.length > 0) {
    const ids: number[] = Array.from(
      new Set<number>(body.ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0))
    );
    if (ids.length === 0) {
      return res.status(400).json({ error: 'Danh sách ID thông báo không hợp lệ.' });
    }
    if (ids.length > 500) {
      return res.status(400).json({ error: 'Chỉ hỗ trợ thao tác tối đa 500 bản ghi mỗi lượt.' });
    }
    const stmts = ids.map((id) =>
      action === 'cancel_to_web'
        ? { sql: "UPDATE notifications SET status = 'website_only', error = NULL WHERE id = ? AND status IN ('queued', 'failed')", args: [id] }
        : { sql: 'DELETE FROM notifications WHERE id = ?', args: [id] }
    );
    await executeBatch(stmts, 'write');
    const summary =
      action === 'cancel_to_web'
        ? `Hủy chờ gửi ${ids.length} thông báo đã chọn sang Chỉ web`
        : `Xóa vĩnh viễn ${ids.length} thông báo đã chọn khỏi hàng đợi/lịch sử`;
    await recordAudit(req.user, 'cleanup_notifications', 'notifications', 'selected', summary, { count: ids.length }, { action });
    return res.json({ affected: ids.length, action, scope: 'selected' });
  }

  // Case 2: Preset cleanup scope
  const scope = String(body.scope || '').trim();
  let sql = '';
  let desc = '';
  if (scope === 'queued_failed' && action === 'cancel_to_web') {
    sql = "UPDATE notifications SET status = 'website_only', error = NULL WHERE status IN ('queued', 'failed')";
    desc = 'Hủy toàn bộ tin Chờ gửi / Lỗi sang Chỉ web (giữ chống trùng)';
  } else if (scope === 'queued_failed' && action === 'delete') {
    sql = "DELETE FROM notifications WHERE status IN ('queued', 'failed')";
    desc = 'Xóa vĩnh viễn toàn bộ tin Chờ gửi / Lỗi';
  } else if (scope === 'website_only') {
    sql = "DELETE FROM notifications WHERE status = 'website_only'";
    desc = 'Xóa vĩnh viễn toàn bộ lịch sử Chỉ web';
  } else if (scope === 'sent') {
    sql = "DELETE FROM notifications WHERE status = 'sent'";
    desc = 'Xóa vĩnh viễn toàn bộ lịch sử Đã gửi';
  } else if (scope === 'older_30d') {
    sql = "DELETE FROM notifications WHERE created_at < datetime('now', '+7 hours', '-30 days')";
    desc = 'Xóa vĩnh viễn thông báo cũ hơn 30 ngày';
  } else if (scope === 'all') {
    sql = 'DELETE FROM notifications';
    desc = 'Xóa toàn bộ bảng hàng đợi & lịch sử thông báo';
  } else {
    return res.status(400).json({ error: 'Phạm vi dọn/xóa hàng đợi không hợp lệ.' });
  }

  const result = await db.execute(sql);
  const affected = Number(result.rowsAffected || 0);
  await recordAudit(req.user, 'cleanup_notifications', 'notifications', scope, `${desc} (${affected} bản ghi)`);
  res.json({ affected, scope, action });
});

notificationsRouter.delete('/api/notifications/:id', authenticateToken, requireRoles('admin', 'staff'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Mã thông báo không hợp lệ.' });
  }
  const mode = String(req.query.mode || 'delete') === 'cancel' ? 'cancel' : 'delete';
  const result =
    mode === 'cancel'
      ? await db.execute({ sql: "UPDATE notifications SET status = 'website_only', error = NULL WHERE id = ?", args: [id] })
      : await db.execute({ sql: 'DELETE FROM notifications WHERE id = ?', args: [id] });
  res.json({ ok: true, id, mode, affected: Number(result.rowsAffected || 0) });
});

// Cron endpoints for GitHub Actions (07:05 Vietnam daily)
function verifyCronSecret(req: any, res: any): boolean {
  const expected = process.env.CRON_SECRET;
  const provided = req.headers['x-cron-secret'];
  if (!expected || provided !== expected) {
    res.status(403).json({ error: 'Sai hoặc thiếu X-Cron-Secret.' });
    return false;
  }
  return true;
}

notificationsRouter.post('/api/cron/scan-deadlines', async (req, res) => {
  if (!verifyCronSecret(req, res)) return;
  const result = await scanAndQueueDeadlineReminders(null);
  res.json(result);
});

notificationsRouter.post('/api/cron/process-email-queue', async (req, res) => {
  if (!verifyCronSecret(req, res)) return;
  const force = String(req.query.force || '') === 'true';
  const schedule = await getReminderScheduleConfig(true);
  if (!force) {
    const check = shouldRunAutoReminderToday(schedule);
    if (!check.run) {
      return res.json({ ok: true, skipped: true, reason: check.reason, schedule });
    }
  }
  const scanResult = await scanAndQueueDeadlineReminders(null);
  const queueResult = await sendQueuedNotificationBatch({ ignoreBatchSize: true });
  res.json({ ok: true, skipped: false, schedule, scanResult, queueResult });
});

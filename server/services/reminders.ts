import { computeDeadlinesCountdown, getVietnamTodayIso } from '../../shared/regulation3638';
import { db } from '../db';
import { createNotification } from './email';
import { getRegulationConfig, getReminderScheduleConfig, renderEmailTemplate } from './settings';

function getIsoWeekBucket(isoDate: string): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isDeadlineEmailOptedOut(prefsJson: unknown): boolean {
  if (!prefsJson || typeof prefsJson !== 'string') return false;
  try {
    const parsed = JSON.parse(prefsJson);
    return parsed?.deadline_email === false;
  } catch {
    return false;
  }
}

export async function scanAndQueueDeadlineReminders(actorUserId?: number | null) {
  const [config, schedule] = await Promise.all([getRegulationConfig(), getReminderScheduleConfig()]);
  const todayIso = getVietnamTodayIso();
  const monthBucket = todayIso.slice(0, 7);
  const weekBucket = getIsoWeekBucket(todayIso);
  const irBucket = schedule.irFrequency === 'monthly' ? monthBucket : weekBucket;
  const digestBucket = schedule.frequency === 'monthly_first' ? monthBucket : weekBucket;

  const [phdsRes, allUsersRes, supRes] = await Promise.all([
    db.execute(`
      SELECT p.id, p.phd_code, p.full_name, p.email, p.standard_deadline, p.max_deadline,
             p.output_fl_review_deadline, p.ir_due_date, p.ir_result, p.ir_exempt, p.study_status, p.is_completed
      FROM phd_students p
      WHERE p.is_completed = 0
        AND p.study_status NOT IN ('graduated', 'defended', 'withdrawn', 'transferred')
    `),
    db.execute(`SELECT id, email, role, active, notification_prefs_json FROM users WHERE active = 1`),
    db.execute(`
      SELECT ps.phd_student_id, s.email, s.full_name
      FROM phd_supervisions ps
      JOIN scientists s ON s.id = ps.scientist_id
      WHERE ps.is_active = 1 AND s.email IS NOT NULL AND s.email != ''
    `),
  ]);

  const phds = phdsRes.rows as any[];
  const allUsers = allUsersRes.rows as Array<{
    id: number;
    email: string;
    role: string;
    active: number;
    notification_prefs_json?: string | null;
  }>;

  const optedOutEmails = new Set<string>();
  const staffRows: Array<{ id: number; email: string }> = [];
  for (const u of allUsers) {
    const em = String(u.email || '').trim().toLowerCase();
    if (!em) continue;
    if (isDeadlineEmailOptedOut(u.notification_prefs_json)) {
      optedOutEmails.add(em);
      continue;
    }
    if (u.role === 'admin' || u.role === 'staff') {
      staffRows.push({ id: Number(u.id), email: em });
    }
  }

  const supByPhd = new Map<number, Array<{ email: string; full_name: string }>>();
  for (const r of supRes.rows as any[]) {
    const pid = Number(r.phd_student_id);
    if (!supByPhd.has(pid)) supByPhd.set(pid, []);
    supByPhd.get(pid)!.push({ email: String(r.email).trim().toLowerCase(), full_name: r.full_name });
  }

  let createdCount = 0;
  let skippedLegacyOverdue = 0;
  const details: Array<{ phdCode: string; kind: string; level: string }> = [];

  // Buckets for consolidated CTSV staff Digest (1 single email per admin instead of dozens!)
  const digestIr: string[] = [];
  const digestUpcoming: string[] = [];
  const digestRecentOverdue: string[] = [];
  const digestLegacyOverdue: string[] = [];

  const maxOverdueDays = schedule.skipOverdueOlderThanDays;
  const isLegacyOverdue = (daysLeft: number | null) =>
    maxOverdueDays > 0 && daysLeft !== null && daysLeft < -maxOverdueDays;

  for (const phd of phds) {
    const dl = computeDeadlinesCountdown(phd, config, true);
    const pid = Number(phd.id);
    const supervisors = supByPhd.get(pid) || [];

    // 1. Standard & Max Training Deadlines
    const trainingChecks = [
      { key: 'standard', label: 'hạn đào tạo chuẩn', metric: dl.standard },
      { key: 'max', label: 'hạn đào tạo tối đa', metric: dl.max },
    ];
    for (const chk of trainingChecks) {
      if (!['warning', 'urgent', 'overdue'].includes(chk.metric.level)) continue;
      const legacy = isLegacyOverdue(chk.metric.daysLeft);
      const line = `• ${phd.phd_code} · ${phd.full_name} — ${chk.label}: ${chk.metric.date} (${chk.metric.label})`;

      if (legacy) digestLegacyOverdue.push(line);
      else if (chk.metric.level === 'overdue') digestRecentOverdue.push(line);
      else digestUpcoming.push(line);

      const recipients = new Set<string>();
      if (schedule.notifyPhdAndSupervisors) {
        if (legacy) {
          skippedLegacyOverdue++;
        } else {
          if (phd.email) recipients.add(String(phd.email).trim().toLowerCase());
          supervisors.forEach((s) => recipients.add(s.email));
        }
      }
      if (!schedule.staffDigestMode) {
        staffRows.forEach((st) => recipients.add(st.email));
      }

      if (recipients.size > 0) {
        const rendered = await renderEmailTemplate(
          'deadline_standard',
          {
            kind_label: chk.label,
            full_name: phd.full_name,
            phd_code: phd.phd_code,
            deadline: chk.metric.date,
            days_label: chk.metric.label,
          },
          {
            subject: `[UET PhDHub] Nhắc ${chk.label}: ${phd.full_name} (${phd.phd_code}) — ${chk.metric.label}`,
            body: `Nghiên cứu sinh ${phd.full_name} (Mã NCS: ${phd.phd_code}) có mốc ${chk.label} là ngày ${chk.metric.date} (${chk.metric.label}).`,
          }
        );

        for (const email of recipients) {
          if (optedOutEmails.has(email)) continue;
          const dedupeKey = `deadline:${pid}:${chk.key}:${chk.metric.level}:${monthBucket}:${email}`;
          const created = await createNotification({
            recipient_email: email,
            phd_student_id: pid,
            type: `deadline_${chk.key}`,
            subject: rendered.subject,
            body: rendered.body,
            delivery_mode: 'website_and_email',
            dedupe_key: dedupeKey,
            created_by_user_id: actorUserId ?? null,
            sendNow: false,
          });
          if (created) createdCount++;
        }
      }
      details.push({ phdCode: phd.phd_code, kind: chk.key, level: chk.metric.level });
    }

    // 2. Output Foreign Language Review Deadline
    if (['warning', 'urgent', 'overdue'].includes(dl.outputFlReview.level)) {
      const legacy = isLegacyOverdue(dl.outputFlReview.daysLeft);
      const line = `• ${phd.phd_code} · ${phd.full_name} — hạn xét lại CĐR NN: ${dl.outputFlReview.date} (${dl.outputFlReview.label})`;
      if (legacy) digestLegacyOverdue.push(line);
      else if (dl.outputFlReview.level === 'overdue') digestRecentOverdue.push(line);
      else digestUpcoming.push(line);

      const recipients = new Set<string>();
      if (schedule.notifyPhdAndSupervisors && !legacy && phd.email) {
        recipients.add(String(phd.email).trim().toLowerCase());
      }
      if (!schedule.staffDigestMode) {
        staffRows.forEach((st) => recipients.add(st.email));
      }

      if (recipients.size > 0) {
        const rendered = await renderEmailTemplate(
          'deadline_fl',
          {
            full_name: phd.full_name,
            phd_code: phd.phd_code,
            deadline: dl.outputFlReview.date,
            days_label: dl.outputFlReview.label,
          },
          {
            subject: `[UET PhDHub] Nhắc hạn xét lại CĐR Ngoại ngữ: ${phd.full_name} (${phd.phd_code})`,
            body: `Nghiên cứu sinh ${phd.full_name} (${phd.phd_code}) có thời hạn xét lại Chuẩn đầu ra Ngoại ngữ vào ngày ${dl.outputFlReview.date} (${dl.outputFlReview.label}).`,
          }
        );

        for (const email of recipients) {
          if (optedOutEmails.has(email)) continue;
          const dedupeKey = `deadline:${pid}:output_fl:${dl.outputFlReview.level}:${monthBucket}:${email}`;
          const created = await createNotification({
            recipient_email: email,
            phd_student_id: pid,
            type: 'deadline_fl',
            subject: rendered.subject,
            body: rendered.body,
            delivery_mode: 'website_and_email',
            dedupe_key: dedupeKey,
            created_by_user_id: actorUserId ?? null,
            sendNow: false,
          });
          if (created) createdCount++;
        }
      }
      details.push({ phdCode: phd.phd_code, kind: 'output_fl', level: dl.outputFlReview.level });
    }

    // 3. Independent Review Due Date -> STRICTLY CONFIDENTIAL: ONLY CTSV Admin & Staff!
    if (dl.irDue && ['warning', 'urgent', 'overdue'].includes(dl.irDue.level)) {
      digestIr.push(`• [MẬT] ${phd.phd_code} · ${phd.full_name} — hạn PBĐL: ${dl.irDue.date} (${dl.irDue.label})`);

      if (!schedule.staffDigestMode) {
        const rendered = await renderEmailTemplate(
          'deadline_ir',
          {
            full_name: phd.full_name,
            phd_code: phd.phd_code,
            deadline: dl.irDue.date,
            days_label: dl.irDue.label,
          },
          {
            subject: `[MẬT - Phòng CTSV] Hạn nhận xét Phản biện độc lập: ${phd.full_name} (${phd.phd_code})`,
            body: `[Thông báo nội bộ Phòng CTSV] Hồ sơ NCS ${phd.full_name} (${phd.phd_code}) có hạn nộp nhận xét Phản biện độc lập ngày ${dl.irDue.date} (${dl.irDue.label}).`,
          }
        );

        for (const st of staffRows) {
          const dedupeKey = `deadline:${pid}:ir_due:${dl.irDue.level}:${irBucket}:${st.email}`;
          const created = await createNotification({
            recipient_user_id: st.id,
            recipient_email: st.email,
            phd_student_id: pid,
            type: 'deadline_ir_confidential',
            subject: rendered.subject,
            body: rendered.body,
            delivery_mode: 'website_and_email',
            dedupe_key: dedupeKey,
            created_by_user_id: actorUserId ?? null,
            sendNow: false,
          });
          if (created) createdCount++;
        }
      }
      details.push({ phdCode: phd.phd_code, kind: 'ir_due', level: dl.irDue.level });
    }
  }

  // 4. Consolidated CTSV Staff Digest (1 single email per admin instead of dozens of individual alerts)
  const totalDigestItems = digestIr.length + digestUpcoming.length + digestRecentOverdue.length + digestLegacyOverdue.length;
  if (schedule.staffDigestMode && totalDigestItems > 0 && staffRows.length > 0) {
    const sections: string[] = [
      `Tổng hợp mốc thời hạn Nghiên cứu sinh UET ngày ${todayIso} (${totalDigestItems} mục cần lưu ý):`,
    ];
    if (digestIr.length > 0) {
      sections.push(`\n[1] PHẢN BIỆN ĐỘC LẬP — MẬT CTSV (${digestIr.length}):\n${digestIr.slice(0, 30).join('\n')}`);
    }
    if (digestUpcoming.length > 0) {
      sections.push(`\n[2] SẮP ĐẾN HẠN (${digestUpcoming.length}):\n${digestUpcoming.slice(0, 40).join('\n')}`);
    }
    if (digestRecentOverdue.length > 0) {
      sections.push(`\n[3] QUÁ HẠN GẦN ĐÂY (${digestRecentOverdue.length}):\n${digestRecentOverdue.slice(0, 40).join('\n')}`);
    }
    if (digestLegacyOverdue.length > 0) {
      sections.push(
        `\n[4] QUÁ HẠN LÂU (> ${maxOverdueDays} ngày — đã tạm không gửi email tới NCS để chờ rà soát trạng thái, ${digestLegacyOverdue.length} mục):\n` +
          digestLegacyOverdue.slice(0, 30).join('\n') +
          (digestLegacyOverdue.length > 30 ? `\n... và ${digestLegacyOverdue.length - 30} mục khác (xem bộ lọc "Cần rà soát" trên UET PhDHub).` : '')
      );
    }
    sections.push('\nVui lòng truy cập UET PhDHub (Tổng quan / Nghiên cứu sinh -> Cần rà soát) để cập nhật trạng thái hồ sơ.');

    const digestSubject = `[UET PhDHub] Tổng hợp nhắc hạn NCS (${digestBucket}): ${digestUpcoming.length} sắp hạn, ${digestRecentOverdue.length + digestLegacyOverdue.length} quá hạn${digestIr.length > 0 ? `, ${digestIr.length} PBĐL` : ''}`;
    const digestBody = sections.join('\n');

    for (const st of staffRows) {
      const dedupeKey = `deadline_digest:${digestBucket}:${st.email}`;
      const created = await createNotification({
        recipient_user_id: st.id,
        recipient_email: st.email,
        type: 'deadline_staff_digest',
        subject: digestSubject,
        body: digestBody,
        delivery_mode: 'website_and_email',
        dedupe_key: dedupeKey,
        created_by_user_id: actorUserId ?? null,
        sendNow: false,
      });
      if (created) createdCount++;
    }
  }

  return {
    scannedPhds: phds.length,
    alertsFound: details.length,
    notificationsCreated: createdCount,
    skippedLegacyOverdue,
    staffDigestMode: schedule.staffDigestMode,
    details: details.slice(0, 50),
  };
}

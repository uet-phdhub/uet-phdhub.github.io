import { calculatePublicationPoint, getVietnamTodayIso, mergeRegulationConfig } from '../../shared/regulation3638';
import type { Regulation3638Config, ReminderFrequency, ReminderScheduleConfig, SystemBannerConfig } from '../../shared/types';
import { db, executeBatch } from '../db';

let cachedConfig: Regulation3638Config | null = null;
let cacheLoadedAt = 0;
let cachedBanner: SystemBannerConfig | null = null;
let bannerLoadedAt = 0;
let cachedReminderSchedule: ReminderScheduleConfig | null = null;
let reminderLoadedAt = 0;
let cachedCatalogs: { data: any; loadedAt: number } | null = null;
const CACHE_TTL_MS = 10_000;
const CATALOGS_CACHE_TTL_MS = 60_000;

export function clearRegulationConfigCache() {
  cachedConfig = null;
  cacheLoadedAt = 0;
  cachedBanner = null;
  bannerLoadedAt = 0;
  cachedReminderSchedule = null;
  reminderLoadedAt = 0;
  cachedCatalogs = null;
}

export function clearCatalogsCache() {
  cachedCatalogs = null;
}

export function getCachedCatalogs(): any | null {
  if (cachedCatalogs && Date.now() - cachedCatalogs.loadedAt < CATALOGS_CACHE_TTL_MS) {
    return cachedCatalogs.data;
  }
  return null;
}

export function setCachedCatalogs(data: any) {
  cachedCatalogs = { data, loadedAt: Date.now() };
}

export async function getRegulationConfig(forceRefresh = false): Promise<Regulation3638Config> {
  if (!forceRefresh && cachedConfig && Date.now() - cacheLoadedAt < CACHE_TTL_MS) {
    return cachedConfig;
  }
  const row = (
    await db.execute({
      sql: "SELECT value FROM settings WHERE key = 'regulation_3638_config'",
    })
  ).rows[0] as { value?: string } | undefined;

  let parsed: Partial<Regulation3638Config> | null = null;
  if (row?.value) {
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = null;
    }
  }
  cachedConfig = mergeRegulationConfig(parsed);
  cacheLoadedAt = Date.now();
  return cachedConfig;
}

export async function getRegulationConfigByVersionId(versionId?: number | null): Promise<Regulation3638Config> {
  if (!versionId) return getRegulationConfig();
  const row = (
    await db.execute({
      sql: 'SELECT config_json FROM regulation_versions WHERE id = ?',
      args: [Number(versionId)],
    })
  ).rows[0] as { config_json?: string } | undefined;
  if (!row?.config_json) return getRegulationConfig();
  try {
    return mergeRegulationConfig(JSON.parse(row.config_json));
  } catch {
    return getRegulationConfig();
  }
}

export async function saveRegulationConfig(input: Partial<Regulation3638Config>): Promise<Regulation3638Config> {
  const current = await getRegulationConfig(true);
  const merged = mergeRegulationConfig({
    ...current,
    ...input,
    pubTypePoints: {
      ...current.pubTypePoints,
      ...(input.pubTypePoints || {}),
    },
  });

  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at)
          VALUES ('regulation_3638_config', ?, datetime('now', '+7 hours'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [JSON.stringify(merged)],
  });

  // Keep default regulation_versions row synchronized
  await db.execute({
    sql: `UPDATE regulation_versions
          SET config_json = ?, revision = revision + 1, updated_at = datetime('now', '+7 hours')
          WHERE is_default = 1`,
    args: [JSON.stringify(merged)],
  });

  cachedConfig = merged;
  cacheLoadedAt = Date.now();
  cachedCatalogs = null;
  await recalculateAllPublicationPoints(merged);
  return merged;
}

export async function recalculateAllPublicationPoints(config: Regulation3638Config) {
  const [sciPubsRes, phdPubsRes] = await Promise.all([
    db.execute('SELECT id, pub_type, author_role, hdgsnn_max_point, total_authors FROM scientist_publications'),
    db.execute('SELECT id, pub_type, author_role, hdgsnn_max_point, total_authors FROM phd_publications'),
  ]);

  const stmts: Array<{ sql: string; args?: any[] }> = [];
  for (const p of sciPubsRes.rows as any[]) {
    const pt = calculatePublicationPoint(
      {
        pubType: p.pub_type,
        authorRole: p.author_role,
        hdgsnnMaxPoint: p.hdgsnn_max_point,
        totalAuthors: p.total_authors,
      },
      config
    );
    stmts.push({ sql: 'UPDATE scientist_publications SET calculated_point = ? WHERE id = ?', args: [pt, Number(p.id)] });
  }
  for (const p of phdPubsRes.rows as any[]) {
    const pt = calculatePublicationPoint(
      {
        pubType: p.pub_type,
        authorRole: p.author_role,
        hdgsnnMaxPoint: p.hdgsnn_max_point,
        totalAuthors: p.total_authors,
      },
      config
    );
    stmts.push({ sql: 'UPDATE phd_publications SET calculated_point = ? WHERE id = ?', args: [pt, Number(p.id)] });
  }
  if (stmts.length > 0) {
    await executeBatch(stmts, 'write');
  }
}

const DEFAULT_BANNER: SystemBannerConfig = {
  maintenanceMode: false,
  maintenanceMessage: 'Hệ thống đang bảo trì định kỳ. Vui lòng quay lại sau ít phút.',
  bannerText: '',
  bannerTone: 'info',
};

export async function getSystemBannerConfig(forceRefresh = false): Promise<SystemBannerConfig> {
  if (!forceRefresh && cachedBanner && Date.now() - bannerLoadedAt < CACHE_TTL_MS) {
    return cachedBanner;
  }
  try {
    const row = (
      await db.execute("SELECT value FROM settings WHERE key = 'system_banner_config'")
    ).rows[0] as { value?: string } | undefined;
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      cachedBanner = {
        maintenanceMode: Boolean(parsed.maintenanceMode),
        maintenanceMessage: String(parsed.maintenanceMessage || DEFAULT_BANNER.maintenanceMessage),
        bannerText: String(parsed.bannerText || ''),
        bannerTone: parsed.bannerTone === 'warning' ? 'warning' : 'info',
      };
    } else {
      cachedBanner = { ...DEFAULT_BANNER };
    }
  } catch {
    cachedBanner = { ...DEFAULT_BANNER };
  }
  bannerLoadedAt = Date.now();
  return cachedBanner;
}

export async function saveSystemBannerConfig(patch: Partial<SystemBannerConfig>): Promise<SystemBannerConfig> {
  const cur = await getSystemBannerConfig(true);
  const next: SystemBannerConfig = {
    maintenanceMode: patch.maintenanceMode !== undefined ? Boolean(patch.maintenanceMode) : cur.maintenanceMode,
    maintenanceMessage:
      patch.maintenanceMessage !== undefined ? String(patch.maintenanceMessage).trim() : cur.maintenanceMessage,
    bannerText: patch.bannerText !== undefined ? String(patch.bannerText).trim() : cur.bannerText,
    bannerTone: patch.bannerTone === 'warning' ? 'warning' : patch.bannerTone === 'info' ? 'info' : cur.bannerTone,
  };
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at)
          VALUES ('system_banner_config', ?, datetime('now', '+7 hours'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [JSON.stringify(next)],
  });
  cachedBanner = next;
  bannerLoadedAt = Date.now();
  cachedCatalogs = null;
  return next;
}

export const DEFAULT_REMINDER_SCHEDULE: ReminderScheduleConfig = {
  frequency: 'manual',
  staffDigestMode: true,
  irFrequency: 'weekly',
  skipOverdueOlderThanDays: 365,
  notifyPhdAndSupervisors: true,
  autoDrainQueue: false,
};

const VALID_FREQUENCIES = new Set<ReminderFrequency>(['manual', 'weekly_monday', 'monthly_first', 'weekdays']);

function normalizeReminderSchedule(raw: any): ReminderScheduleConfig {
  const freq = VALID_FREQUENCIES.has(raw?.frequency) ? (raw.frequency as ReminderFrequency) : DEFAULT_REMINDER_SCHEDULE.frequency;
  const skipDaysRaw = Number(raw?.skipOverdueOlderThanDays);
  const skipDays = Number.isFinite(skipDaysRaw) && skipDaysRaw >= 0 ? Math.min(Math.floor(skipDaysRaw), 3650) : DEFAULT_REMINDER_SCHEDULE.skipOverdueOlderThanDays;
  return {
    frequency: freq,
    staffDigestMode: raw?.staffDigestMode !== undefined ? Boolean(raw.staffDigestMode) : DEFAULT_REMINDER_SCHEDULE.staffDigestMode,
    irFrequency: raw?.irFrequency === 'monthly' ? 'monthly' : 'weekly',
    skipOverdueOlderThanDays: skipDays,
    notifyPhdAndSupervisors:
      raw?.notifyPhdAndSupervisors !== undefined ? Boolean(raw.notifyPhdAndSupervisors) : DEFAULT_REMINDER_SCHEDULE.notifyPhdAndSupervisors,
    autoDrainQueue: raw?.autoDrainQueue !== undefined ? Boolean(raw.autoDrainQueue) : DEFAULT_REMINDER_SCHEDULE.autoDrainQueue,
  };
}

export async function getReminderScheduleConfig(forceRefresh = false): Promise<ReminderScheduleConfig> {
  if (!forceRefresh && cachedReminderSchedule && Date.now() - reminderLoadedAt < CACHE_TTL_MS) {
    return cachedReminderSchedule;
  }
  try {
    const row = (
      await db.execute("SELECT value FROM settings WHERE key = 'reminder_schedule_config'")
    ).rows[0] as { value?: string } | undefined;
    if (row?.value) {
      cachedReminderSchedule = normalizeReminderSchedule(JSON.parse(row.value));
    } else {
      cachedReminderSchedule = { ...DEFAULT_REMINDER_SCHEDULE };
    }
  } catch {
    cachedReminderSchedule = { ...DEFAULT_REMINDER_SCHEDULE };
  }
  reminderLoadedAt = Date.now();
  return cachedReminderSchedule;
}

export async function saveReminderScheduleConfig(patch: Partial<ReminderScheduleConfig>): Promise<ReminderScheduleConfig> {
  const cur = await getReminderScheduleConfig(true);
  const next = normalizeReminderSchedule({ ...cur, ...patch });
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at)
          VALUES ('reminder_schedule_config', ?, datetime('now', '+7 hours'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [JSON.stringify(next)],
  });
  cachedReminderSchedule = next;
  reminderLoadedAt = Date.now();
  return next;
}

export function shouldRunAutoReminderToday(cfg: ReminderScheduleConfig, now: Date = new Date()): { run: boolean; reason: string } {
  if (cfg.frequency === 'manual') {
    return { run: false, reason: 'Lịch nhắc hạn tự động đang tắt (chế độ Thủ công).' };
  }
  const iso = getVietnamTodayIso(now);
  const dt = new Date(`${iso}T00:00:00Z`);
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const dom = dt.getUTCDate();
  if (cfg.frequency === 'weekly_monday' && dow !== 1) {
    return { run: false, reason: `Chỉ chạy tự động vào sáng Thứ 2 (hôm nay ${iso}).` };
  }
  if (cfg.frequency === 'monthly_first' && dom !== 1) {
    return { run: false, reason: `Chỉ chạy tự động vào ngày mùng 1 hằng tháng (hôm nay ${iso}).` };
  }
  if (cfg.frequency === 'weekdays' && (dow === 0 || dow === 6)) {
    return { run: false, reason: `Chỉ chạy tự động Thứ 2–Thứ 6 (hôm nay ${iso} là cuối tuần).` };
  }
  return { run: true, reason: 'Khớp lịch nhắc hạn tự động.' };
}

export async function renderEmailTemplate(
  code: string,
  vars: Record<string, string | number | null | undefined>,
  fallback: { subject: string; body: string }
): Promise<{ subject: string; body: string }> {
  try {
    const row = (
      await db.execute({
        sql: 'SELECT subject_template, body_template, active FROM email_templates WHERE code = ?',
        args: [code],
      })
    ).rows[0] as any;
    if (!row || Number(row.active) === 0) return fallback;
    const interpolate = (tpl: string) =>
      tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => String(vars[k] ?? ''));
    return {
      subject: interpolate(String(row.subject_template)),
      body: interpolate(String(row.body_template)),
    };
  } catch {
    return fallback;
  }
}

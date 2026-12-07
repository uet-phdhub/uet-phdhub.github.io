import { createApp } from './app';
import { ALLOW_DEV_LOGIN, DEFAULT_JWT_SECRET, JWT_SECRET } from './config';
import { initDb } from './db/initDb';
import { seedDemoDataIfEmpty } from './db/seedData';
import { getActiveEmailProvider, isEmailAutoDrainEnabled, sendQueuedNotificationBatch } from './services/email';
import { getReminderScheduleConfig } from './services/settings';

export async function startServer() {
  if (process.env.NODE_ENV === 'production' && !ALLOW_DEV_LOGIN && (JWT_SECRET === DEFAULT_JWT_SECRET || JWT_SECRET.length < 24)) {
    throw new Error('Cấu hình bảo mật không hợp lệ: cần thiết lập JWT_SECRET ngẫu nhiên (>= 24 ký tự) trên môi trường production.');
  }
  await initDb();
  const shouldSeed = process.env.SEED_DEMO ? process.env.SEED_DEMO === 'true' : process.env.NODE_ENV !== 'production';
  if (shouldSeed) {
    await seedDemoDataIfEmpty();
  }
  const app = await createApp();
  const PORT = Number(process.env.PORT) || 3000;

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[UET PhDHub] Server running on http://localhost:${PORT}`);
  });

  // Auto-drain email queue every 30 minutes only when both env & UI schedule autoDrainQueue are enabled
  const drainQueue = async () => {
    if (getActiveEmailProvider() === 'none' || !isEmailAutoDrainEnabled()) return;
    try {
      const schedule = await getReminderScheduleConfig();
      if (!schedule.autoDrainQueue) return;
      const res = await sendQueuedNotificationBatch({ ignoreBatchSize: false });
      if (res.sent > 0 || res.failed > 0) {
        console.log(`[UET PhDHub EmailQueue] sent=${res.sent}, failed=${res.failed}, remaining=${res.remaining_today}`);
      }
    } catch (err: any) {
      console.error('[UET PhDHub EmailQueue] error:', err?.message || err);
    }
  };
  setTimeout(drainQueue, 15_000);
  setInterval(drainQueue, 30 * 60 * 1000);
}

process.on('unhandledRejection', (reason) => {
  console.error('[UET PhDHub] Unhandled promise rejection (kept alive):', reason);
});

startServer().catch((err) => {
  console.error('[UET PhDHub] Failed to start server:', err);
  process.exit(1);
});

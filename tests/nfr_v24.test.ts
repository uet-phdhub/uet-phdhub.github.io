import assert from 'node:assert/strict';
import fs from 'node:fs';
import http, { type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { createApp } from '../server/app';
import { initDb } from '../server/db/initDb';
import { seedDemoDataIfEmpty } from '../server/db/seedData';
import { resetAllRateLimitersForTest } from '../server/middlewares/security';
import { getEmailRedirectTo, isEmailAutoDrainEnabled } from '../server/services/email';
import { shouldRunAutoReminderToday } from '../server/services/settings';
import { computeSupervisorStats } from '../shared/supervisorStats';
import { matchesVietnameseQuery, normalizeVietnamese } from '../shared/text';

let server: Server;
let baseUrl = '';
let port = 0;
let tempDbFile = '';

async function reqJson(urlPath: string, options: RequestInit = {}, token?: string) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { ...options, headers });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, buf, headers: res.headers };
}

async function devLogin(email: string): Promise<{ token: string; user: any }> {
  const r = await reqJson('/api/auth/dev-login', { method: 'POST', body: JSON.stringify({ email }) });
  assert.equal(r.status, 200, `Expected dev-login 200 for ${email}, got ${r.status}: ${r.text}`);
  return r.json;
}

function rawHttpGet(urlPath: string, headers: Record<string, string>) {
  return new Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_DEV_LOGIN = 'true';
  tempDbFile = path.join(os.tmpdir(), `uet-phdhub-nfr-v24-test-${Date.now()}.db`);
  await initDb(`file:${tempDbFile}`);
  await seedDemoDataIfEmpty();
  resetAllRateLimitersForTest();

  const app = await createApp({ vite: false });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      port = addr.port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  resetAllRateLimitersForTest();
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    if (tempDbFile && fs.existsSync(tempDbFile)) fs.unlinkSync(tempDbFile);
  } catch {}
});

test('v2.4 Vietnamese accent-insensitive normalization & matching', () => {
  assert.equal(normalizeVietnamese('Nguyễn Minh Hải'), 'nguyen minh hai');
  assert.equal(normalizeVietnamese('GS.TSKH Nguyễn Đình Đức'), 'gs.tskh nguyen dinh duc');
  assert.equal(normalizeVietnamese('Đặng Khánh Linh'), 'dang khanh linh');

  assert.equal(matchesVietnameseQuery('minh hai', ['Nguyễn Minh Hải']), true);
  assert.equal(matchesVietnameseQuery('dinh duc', ['GS.TSKH Nguyễn Đình Đức']), true);
  assert.equal(matchesVietnameseQuery('dang khanh', ['Đặng Khánh Linh', 'CNTT']), true);
  assert.equal(matchesVietnameseQuery('cntt linh', ['Đặng Khánh Linh', 'CNTT']), true);
  assert.equal(matchesVietnameseQuery('minh quang', ['Nguyễn Minh Hải']), false);
});

test('v2.4 OWASP security headers, X-Request-Id & disabled X-Powered-By', async () => {
  const health = await reqJson('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok((health.headers.get('permissions-policy') || '').includes('camera=()'));
  assert.ok((health.headers.get('x-request-id') || '').length >= 8);

  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const dataRes = await reqJson('/api/catalogs', {}, admin.token);
  assert.equal(dataRes.status, 200);
  assert.equal(dataRes.headers.get('cache-control'), 'no-store, private');
});

test('v2.4 HTTP gzip compression on JSON responses > 1 KB', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const rawRes = await rawHttpGet('/api/phd-students', {
    Authorization: `Bearer ${admin.token}`,
    'Accept-Encoding': 'gzip, deflate',
  });
  assert.equal(rawRes.statusCode, 200);
  assert.equal(rawRes.headers['content-encoding'], 'gzip');

  const decompressed = zlib.gunzipSync(rawRes.body).toString('utf8');
  const parsed = JSON.parse(decompressed);
  assert.ok(Array.isArray(parsed.items));
  assert.ok(decompressed.length > 1024, 'Expected seeded payload > 1KB');
  assert.ok(rawRes.body.length < decompressed.length, 'Expected gzipped payload smaller than raw JSON');
});

test('v2.4 User Auth Cache instant invalidation on session revoke', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  // Populate 20s auth cache
  const firstMe = await reqJson('/api/profile/me', {}, admin.token);
  assert.equal(firstMe.status, 200);

  // Revoke other sessions (increments session_version & invalidates userCache immediately)
  const revokeRes = await reqJson('/api/profile/revoke-other-sessions', { method: 'POST' }, admin.token);
  assert.equal(revokeRes.status, 200);
  assert.ok(revokeRes.json?.token);

  // Old token must fail IMMEDIATELY with 401 (no stale 20s cache window!)
  const staleRes = await reqJson('/api/profile/me', {}, admin.token);
  assert.equal(staleRes.status, 401);

  // New token works immediately
  const freshRes = await reqJson('/api/profile/me', {}, revokeRes.json.token);
  assert.equal(freshRes.status, 200);
});

test('v2.4 Catalogs Cache instant invalidation on faculty creation', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  // Prime /api/catalogs cache
  const cat1 = await reqJson('/api/catalogs', {}, admin.token);
  assert.equal(cat1.status, 200);
  const initialCount = cat1.json.faculties.length;

  // Create a new faculty (must clear catalogs cache)
  const createRes = await reqJson(
    '/api/settings/faculties',
    {
      method: 'POST',
      body: JSON.stringify({ code: 'KHTN_TEST', name: 'Viện Kiểm thử NFR', short_name: 'KHTN' }),
    },
    admin.token
  );
  assert.equal(createRes.status, 201);

  // Next GET /api/catalogs immediately reflects the new faculty
  const cat2 = await reqJson('/api/catalogs', {}, admin.token);
  assert.equal(cat2.status, 200);
  assert.equal(cat2.json.faculties.length, initialCount + 1);
  assert.ok(cat2.json.faculties.some((f: any) => f.code === 'KHTN_TEST'));
});

test('v2.4 Scientist optimistic locking returns 409 on stale expectedRevision', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const listRes = await reqJson('/api/scientists?listType=all', {}, admin.token);
  assert.equal(listRes.status, 200);
  const target = listRes.json.items[0];
  assert.ok(target?.id);

  // Stale expectedRevision -> 409 Conflict
  const conflictRes = await reqJson(
    `/api/scientists/${target.id}`,
    {
      method: 'PUT',
      body: JSON.stringify({ notes: 'Should fail', expectedRevision: 999 }),
    },
    admin.token
  );
  assert.equal(conflictRes.status, 409);

  // Matching expectedRevision -> 200 OK and revision incremented
  const currentRev = Number(target.revision || 1);
  const okRes = await reqJson(
    `/api/scientists/${target.id}`,
    {
      method: 'PUT',
      body: JSON.stringify({ notes: 'Updated cleanly v2.4', expectedRevision: currentRev }),
    },
    admin.token
  );
  assert.equal(okRes.status, 200);
  assert.equal(Number(okRes.json.revision), currentRev + 1);
});

test('v2.4 Sliding-window rate limiter enforces 429 + Retry-After on sensitive auth endpoint', async () => {
  resetAllRateLimitersForTest();
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  for (let i = 0; i < 10; i++) {
    const r = await reqJson('/api/auth/claim-profile/candidates', { method: 'GET' }, admin.token);
    assert.notEqual(r.status, 429, `Request ${i + 1} should not be rate limited`);
  }

  const blocked = await reqJson('/api/auth/claim-profile/candidates', { method: 'GET' }, admin.token);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  resetAllRateLimitersForTest();
});

test('v2.4.1 Email safety: EMAIL_REDIRECT_TO, EMAIL_AUTO_DRAIN & clear-queue endpoint', async () => {
  const prevRedirect = process.env.EMAIL_REDIRECT_TO;
  const prevAutoDrain = process.env.EMAIL_AUTO_DRAIN;
  try {
    process.env.EMAIL_REDIRECT_TO = 'TestAdmin@vnu.edu.vn';
    process.env.EMAIL_AUTO_DRAIN = 'false';
    assert.equal(getEmailRedirectTo(), 'testadmin@vnu.edu.vn');
    assert.equal(isEmailAutoDrainEnabled(), false);

    const admin = await devLogin('ctsv.admin@vnu.edu.vn');

    // Queue a notification
    const sendRes = await reqJson(
      '/api/notifications/send',
      {
        method: 'POST',
        body: JSON.stringify({
          targetGroup: 'custom',
          emails: ['student.sample@vnu.edu.vn'],
          subject: 'Test clear queue',
          body: 'Test body',
          delivery_mode: 'website_and_email',
        }),
      },
      admin.token
    );
    assert.equal(sendRes.status, 200);

    const beforeStats = await reqJson('/api/notifications/admin', {}, admin.token);
    assert.equal(beforeStats.status, 200);
    assert.equal(beforeStats.json.stats.redirectTo, 'testadmin@vnu.edu.vn');
    assert.equal(beforeStats.json.stats.autoDrain, false);
    assert.ok(beforeStats.json.stats.queued >= 1);

    // Clear queue -> converts queued/failed to website_only
    const clearRes = await reqJson('/api/notifications/clear-queue', { method: 'POST' }, admin.token);
    assert.equal(clearRes.status, 200);
    assert.ok(clearRes.json.cleared >= 1);

    const afterStats = await reqJson('/api/notifications/admin', {}, admin.token);
    assert.equal(afterStats.json.stats.queued, 0);
    assert.equal(afterStats.json.stats.failed, 0);
  } finally {
    if (prevRedirect === undefined) delete process.env.EMAIL_REDIRECT_TO;
    else process.env.EMAIL_REDIRECT_TO = prevRedirect;
    if (prevAutoDrain === undefined) delete process.env.EMAIL_AUTO_DRAIN;
    else process.env.EMAIL_AUTO_DRAIN = prevAutoDrain;
  }
});

test('v2.4.2 Google Apps Script Relay (provider=gas) handles 302 redirect, EMAIL_REDIRECT_TO & auth error fail-fast', async () => {
  const received: any[] = [];
  let mode: 'ok' | 'unauth' | 'html' = 'ok';
  let gasServer: Server | null = null;
  let gasUrl = '';

  await new Promise<void>((resolve) => {
    gasServer = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/exec') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
          received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          // Simulate Google Apps Script 302 redirect to echo endpoint
          res.writeHead(302, { Location: '/echo' });
          res.end();
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/echo') {
        if (mode === 'html') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<!DOCTYPE html><html><body>Google Sign-in</body></html>');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (mode === 'unauth') {
          res.end(JSON.stringify({ ok: false, code: 'unauthorized', error: 'Sai GAS_EMAIL_SECRET.' }));
        } else {
          res.end(JSON.stringify({ ok: true, messageId: 'gas-test-123', remainingQuota: 1499 }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });
    gasServer.listen(0, '127.0.0.1', () => {
      const addr = gasServer!.address() as any;
      gasUrl = `http://127.0.0.1:${addr.port}/exec`;
      resolve();
    });
  });

  const savedEnv = {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    GAS_EMAIL_URL: process.env.GAS_EMAIL_URL,
    GAS_EMAIL_SECRET: process.env.GAS_EMAIL_SECRET,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_REDIRECT_TO: process.env.EMAIL_REDIRECT_TO,
    EMAIL_SEND_IMMEDIATE: process.env.EMAIL_SEND_IMMEDIATE,
  };

  try {
    process.env.EMAIL_PROVIDER = 'gas';
    process.env.GAS_EMAIL_URL = gasUrl;
    process.env.GAS_EMAIL_SECRET = 'super-secret-gas-key-123456';
    process.env.EMAIL_FROM = 'UET PhDHub - Phòng CTSV <tuyenkv@vnu.edu.vn>';
    process.env.EMAIL_REDIRECT_TO = 'sandbox.admin@vnu.edu.vn';
    process.env.EMAIL_SEND_IMMEDIATE = 'false';

    const admin = await devLogin('ctsv.admin@vnu.edu.vn');
    await reqJson('/api/notifications/clear-queue', { method: 'POST' }, admin.token);

    // 1. Successful GAS delivery via 302 redirect + EMAIL_REDIRECT_TO rewrite
    const send1 = await reqJson(
      '/api/notifications/send',
      {
        method: 'POST',
        body: JSON.stringify({
          targetGroup: 'custom',
          emails: ['real.student@vnu.edu.vn'],
          subject: 'Nhắc tiến độ HK1',
          body: 'Nội dung thử nghiệm GAS',
          delivery_mode: 'website_and_email',
        }),
      },
      admin.token
    );
    assert.equal(send1.status, 200);

    const drain1 = await reqJson('/api/notifications/process-queue', { method: 'POST' }, admin.token);
    assert.equal(drain1.status, 200);
    assert.equal(drain1.json.provider, 'gas');
    assert.equal(drain1.json.sent, 1);
    assert.equal(drain1.json.failed, 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].secret, 'super-secret-gas-key-123456');
    assert.equal(received[0].to, 'sandbox.admin@vnu.edu.vn');
    assert.ok(received[0].subject.includes('[TEST → real.student@vnu.edu.vn]'));
    assert.equal(received[0].senderName, 'UET PhDHub - Phòng CTSV');

    // 2. HTML sign-in page (wrong Web App access permission) triggers fail-fast auth_error
    mode = 'html';
    await reqJson(
      '/api/notifications/send',
      {
        method: 'POST',
        body: JSON.stringify({
          targetGroup: 'custom',
          emails: ['a@vnu.edu.vn', 'b@vnu.edu.vn'],
          subject: 'Test fail-fast',
          body: 'Body',
          delivery_mode: 'website_and_email',
        }),
      },
      admin.token
    );
    const drain2 = await reqJson('/api/notifications/process-queue', { method: 'POST' }, admin.token);
    assert.equal(drain2.status, 200);
    assert.equal(drain2.json.failed, 1, 'Expected fail-fast to stop after first auth/HTML error');
    assert.equal(drain2.json.skipped, 1, 'Expected second queued email skipped instead of failing');
    await reqJson('/api/notifications/clear-queue', { method: 'POST' }, admin.token);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (gasServer) {
      gasServer.closeAllConnections?.();
      await new Promise<void>((resolve) => gasServer!.close(() => resolve()));
    }
  }
});

test('v2.5 Quick Status Update (PATCH :id/status + Undo + 409) and Bulk Status Update', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const phdUser = await devLogin('anhnd.ncs@vnu.edu.vn');

  const list = await reqJson('/api/phd-students', {}, admin.token);
  assert.equal(list.status, 200);
  const activePhds = list.json.items.filter((p: any) => !p.is_completed);
  assert.ok(activePhds.length >= 2, 'Expected at least 2 active PhDs');
  const first = activePhds[0];
  const second = activePhds[1];

  // 1. Non-staff (PhD student) cannot quick-update status -> 403
  const forbidden = await reqJson(
    `/api/phd-students/${first.id}/status`,
    { method: 'PATCH', body: JSON.stringify({ study_status: 'graduated' }) },
    phdUser.token
  );
  assert.equal(forbidden.status, 403);

  // 2. Stale revision -> 409 Conflict
  const conflict = await reqJson(
    `/api/phd-students/${first.id}/status`,
    { method: 'PATCH', body: JSON.stringify({ study_status: 'defended', expectedRevision: 999 }) },
    admin.token
  );
  assert.equal(conflict.status, 409);

  // 3. Quick-update to defended -> keeps is_completed=0, stops overdue alert, returns previous for Undo
  const toDefended = await reqJson(
    `/api/phd-students/${first.id}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        study_status: 'defended',
        defense_date: '2026-05-15',
        study_status_detail: 'Đã bảo vệ thành công LATS',
        expectedRevision: first.revision,
      }),
    },
    admin.token
  );
  assert.equal(toDefended.status, 200);
  assert.equal(toDefended.json.current.study_status, 'defended');
  assert.equal(toDefended.json.current.is_completed, 0);
  assert.equal(toDefended.json.current.defense_date, '2026-05-15');
  assert.equal(toDefended.json.previous.study_status, first.study_status);

  // 4. Quick-update to graduated -> auto sets is_completed=1
  const toGraduated = await reqJson(
    `/api/phd-students/${first.id}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        study_status: 'graduated',
        graduation_year: 2026,
        degree_award_decision_no: '999/QĐ-ĐHQGHN',
      }),
    },
    admin.token
  );
  assert.equal(toGraduated.status, 200);
  assert.equal(toGraduated.json.current.study_status, 'graduated');
  assert.equal(toGraduated.json.current.is_completed, 1);
  assert.equal(toGraduated.json.current.graduation_year, 2026);

  // 5. Undo back to exact previous state
  const undoRes = await reqJson(
    `/api/phd-students/${first.id}/status`,
    { method: 'PATCH', body: JSON.stringify(toDefended.json.previous) },
    admin.token
  );
  assert.equal(undoRes.status, 200);
  assert.equal(undoRes.json.current.study_status, first.study_status);
  assert.equal(undoRes.json.current.is_completed, Number(first.is_completed || 0));

  // 6. Bulk status update on 2 PhDs -> auto syncs is_completed=1 for graduated
  const bulkRes = await reqJson(
    '/api/phd-students/bulk-status',
    {
      method: 'POST',
      body: JSON.stringify({
        ids: [first.id, second.id],
        study_status: 'graduated',
        graduation_year: 2025,
        study_status_detail: 'Rà soát hàng loạt khóa cũ',
      }),
    },
    admin.token
  );
  assert.equal(bulkRes.status, 200);
  assert.equal(bulkRes.json.updated, 2);
  assert.equal(bulkRes.json.is_completed, 1);

  const checkFirst = await reqJson(`/api/phd-students/${first.id}`, {}, admin.token);
  assert.equal(checkFirst.json.study_status, 'graduated');
  assert.equal(Number(checkFirst.json.is_completed), 1);
});

test('v2.6 Reminder Schedule (manual default, digest CTSV, opt-out) & Queue Cleanup/Delete APIs', async () => {
  // 1. Schedule date evaluation
  const mon = new Date('2026-12-07T00:05:00Z'); // Mon 07:05 VN
  const tue = new Date('2026-12-08T00:05:00Z'); // Tue 07:05 VN
  const dec1 = new Date('2026-12-01T00:05:00Z'); // 1st of month VN
  const sun = new Date('2026-12-06T00:05:00Z'); // Sun VN
  const base = {
    staffDigestMode: true,
    irFrequency: 'weekly' as const,
    skipOverdueOlderThanDays: 365,
    notifyPhdAndSupervisors: true,
    autoDrainQueue: false,
  };
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'manual' }, mon).run, false);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'weekly_monday' }, mon).run, true);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'weekly_monday' }, tue).run, false);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'monthly_first' }, dec1).run, true);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'monthly_first' }, mon).run, false);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'weekdays' }, mon).run, true);
  assert.equal(shouldRunAutoReminderToday({ ...base, frequency: 'weekdays' }, sun).run, false);

  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  // 2. Default schedule is manual + digest + autoDrainQueue=false
  const cfgRes = await reqJson('/api/notifications/reminder-settings', {}, admin.token);
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.json.schedule.frequency, 'manual');
  assert.equal(cfgRes.json.schedule.staffDigestMode, true);
  assert.equal(cfgRes.json.schedule.autoDrainQueue, false);

  // 3. Cron process-email-queue skips when frequency === 'manual'
  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cron-v26';
  try {
    const cronSkip = await reqJson('/api/cron/process-email-queue', {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'test-cron-v26' },
    });
    assert.equal(cronSkip.status, 200);
    assert.equal(cronSkip.json.skipped, true);
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }

  // 4. Update schedule to weekly_monday and confirm persistence
  const updRes = await reqJson(
    '/api/notifications/reminder-settings',
    {
      method: 'PUT',
      body: JSON.stringify({ frequency: 'weekly_monday', skipOverdueOlderThanDays: 180 }),
    },
    admin.token
  );
  assert.equal(updRes.status, 200);
  assert.equal(updRes.json.schedule.frequency, 'weekly_monday');
  assert.equal(updRes.json.schedule.skipOverdueOlderThanDays, 180);

  // 5. Clear all, send 3 sample notifications, test single DELETE + bulk cancel + bulk scope delete
  await reqJson('/api/notifications/bulk-delete', { method: 'POST', body: JSON.stringify({ scope: 'all', action: 'delete' }) }, admin.token);
  await reqJson(
    '/api/notifications/send',
    {
      method: 'POST',
      body: JSON.stringify({
        targetGroup: 'custom',
        emails: ['one@vnu.edu.vn', 'two@vnu.edu.vn', 'three@vnu.edu.vn'],
        subject: 'Queue cleanup test',
        body: 'Body',
        delivery_mode: 'website_and_email',
      }),
    },
    admin.token
  );

  const list1 = await reqJson('/api/notifications/admin?status=queued', {}, admin.token);
  assert.equal(list1.status, 200);
  assert.equal(list1.json.items.length, 3);

  const firstId = Number(list1.json.items[0].id);
  const secondId = Number(list1.json.items[1].id);
  const delOne = await reqJson(`/api/notifications/${firstId}`, { method: 'DELETE' }, admin.token);
  assert.equal(delOne.status, 200);
  assert.equal(delOne.json.affected, 1);

  const cancelSelected = await reqJson(
    '/api/notifications/bulk-delete',
    { method: 'POST', body: JSON.stringify({ ids: [secondId], action: 'cancel_to_web' }) },
    admin.token
  );
  assert.equal(cancelSelected.status, 200);

  const statsMid = await reqJson('/api/notifications/admin', {}, admin.token);
  assert.equal(statsMid.json.stats.queued, 1);
  assert.equal(statsMid.json.stats.websiteOnly, 1);

  const delWeb = await reqJson(
    '/api/notifications/bulk-delete',
    { method: 'POST', body: JSON.stringify({ scope: 'website_only', action: 'delete' }) },
    admin.token
  );
  assert.equal(delWeb.status, 200);
  assert.equal(delWeb.json.affected, 1);
});

test('v2.7 Supervisor Stats engine math (Master/Bachelor, Year/Semester, In-Term/Overdue, Internal/External) & UET Excel Export', async () => {
  // 1. Deterministic unit math verification against UET rates
  const sampleRows = [
    // Internal supervisor #1: 1 Master independent (in-term), 1 Bachelor primary (in-term), 1 Master secondary (overdue)
    {
      scientist_id: 101,
      scientist_full_name: 'Nguyễn Văn A',
      academic_rank: 'GS',
      academic_degree: 'TS',
      work_unit: 'Khoa CNTT, UET',
      is_internal: 1,
      role: 'independent' as const,
      phd_id: 1,
      phd_code: '24020001',
      phd_full_name: 'NCS Thạc sĩ Độc lập',
      cohort: 'QH-2024',
      faculty_name: 'CNTT',
      admission_category: 'Từ Thạc sĩ',
      study_status: 'studying',
      is_completed: 0,
      standard_deadline: '2027-09-01',
      training_start_date: '2024-09-01',
    },
    {
      scientist_id: 101,
      scientist_full_name: 'Nguyễn Văn A',
      academic_rank: 'GS',
      academic_degree: 'TS',
      work_unit: 'Khoa CNTT, UET',
      is_internal: 1,
      role: 'primary' as const,
      phd_id: 2,
      phd_code: '24020002',
      phd_full_name: 'NCS Cử nhân Chính',
      cohort: 'QH-2024',
      faculty_name: 'CNTT',
      admission_category: 'Từ cử nhân',
      study_status: 'studying',
      is_completed: 0,
      standard_deadline: '2028-09-01',
      training_start_date: '2024-09-01',
    },
    {
      scientist_id: 101,
      scientist_full_name: 'Nguyễn Văn A',
      academic_rank: 'GS',
      academic_degree: 'TS',
      work_unit: 'Khoa CNTT, UET',
      is_internal: 1,
      role: 'secondary' as const,
      phd_id: 3,
      phd_code: '20020003',
      phd_full_name: 'NCS Quá hạn',
      cohort: 'QH-2020',
      faculty_name: 'CNTT',
      admission_category: 'Từ Thạc sĩ',
      study_status: 'extended',
      is_completed: 0,
      standard_deadline: '2023-09-01',
      training_start_date: '2020-09-01',
    },
    // External supervisor #2: 1 Bachelor secondary (in-term) + 1 Master primary (defended)
    {
      scientist_id: 202,
      scientist_full_name: 'Trần Thị B',
      academic_rank: 'PGS',
      academic_degree: 'TS',
      work_unit: 'Viện Hàn lâm KHCNVN',
      is_internal: 0,
      role: 'secondary' as const,
      phd_id: 2,
      phd_code: '24020002',
      phd_full_name: 'NCS Cử nhân Chính',
      cohort: 'QH-2024',
      faculty_name: 'CNTT',
      admission_category: 'Từ cử nhân',
      study_status: 'studying',
      is_completed: 0,
      standard_deadline: '2028-09-01',
      training_start_date: '2024-09-01',
    },
    {
      scientist_id: 202,
      scientist_full_name: 'Trần Thị B',
      academic_rank: 'PGS',
      academic_degree: 'TS',
      work_unit: 'Viện Hàn lâm KHCNVN',
      is_internal: 0,
      role: 'primary' as const,
      phd_id: 4,
      phd_code: '23020004',
      phd_full_name: 'NCS Đã bảo vệ',
      cohort: 'QH-2023',
      faculty_name: 'CNTT',
      admission_category: 'Từ Thạc sĩ',
      study_status: 'defended',
      is_completed: 0,
      standard_deadline: '2026-12-31',
      training_start_date: '2023-12-31',
    },
  ];

  // Year mode, default (overdue = 0h, defended excluded)
  const yearDefault = computeSupervisorStats(sampleRows, {
    scope: 'all',
    term: 'all',
    period: 'year',
    asOfDate: '2026-06-01',
    includeDefended: false,
    countOverdueHours: false,
  });
  assert.equal(yearDefault.rows.length, 2);
  const supA = yearDefault.rows.find((r) => r.scientistId === 101)!;
  assert.equal(supA.independentCount, 1);
  assert.equal(supA.primaryCount, 1);
  assert.equal(supA.secondaryCount, 1);
  assert.equal(supA.totalPhdCount, 3);
  assert.equal(supA.masterCount, 2);
  assert.equal(supA.bachelorCount, 1);
  assert.equal(supA.inTermCount, 2);
  assert.equal(supA.overdueCount, 1);
  assert.equal(supA.hoursIndependentMaster, 60);
  assert.equal(supA.hoursPrimaryBachelor, 33.33);
  assert.equal(supA.hoursSecondaryMaster, 0, 'Overdue PhD must yield 0h by default');
  assert.equal(supA.totalHours, 93.33);

  const supB = yearDefault.rows.find((r) => r.scientistId === 202)!;
  assert.equal(supB.totalPhdCount, 1, 'Defended PhD excluded by default');
  assert.equal(supB.hoursSecondaryBachelor, 16.67);
  assert.equal(supB.totalHours, 16.67);

  // Semester mode + countOverdueHours=true + includeDefended=true
  const semFull = computeSupervisorStats(sampleRows, {
    scope: 'all',
    term: 'all',
    period: 'semester',
    asOfDate: '2026-06-01',
    includeDefended: true,
    countOverdueHours: true,
  });
  const supASem = semFull.rows.find((r) => r.scientistId === 101)!;
  assert.equal(supASem.hoursIndependentMaster, 30);
  assert.equal(supASem.hoursPrimaryBachelor, 16.67);
  assert.equal(supASem.hoursSecondaryMaster, 10);
  assert.equal(supASem.totalHours, 56.67);

  const supBSem = semFull.rows.find((r) => r.scientistId === 202)!;
  assert.equal(supBSem.totalPhdCount, 2, 'Defended PhD included when includeDefended=true');
  assert.equal(supBSem.hoursPrimaryMaster, 20);
  assert.equal(supBSem.hoursSecondaryBachelor, 8.33);
  assert.equal(supBSem.totalHours, 28.33);

  // Scope + term filters
  const extOverdue = computeSupervisorStats(sampleRows, {
    scope: 'external',
    term: 'overdue',
    period: 'year',
    asOfDate: '2026-06-01',
  });
  assert.equal(extOverdue.rows.length, 0);

  const intInTerm = computeSupervisorStats(sampleRows, {
    scope: 'internal',
    term: 'in_term',
    period: 'year',
    asOfDate: '2026-06-01',
  });
  assert.equal(intInTerm.rows.length, 1);
  assert.equal(intInTerm.rows[0].totalPhdCount, 2);

  // 2. API authorization & JSON response
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const phdUser = await devLogin('anhnd.ncs@vnu.edu.vn');

  const forbiddenStats = await reqJson('/api/reports/supervisor-stats', {}, phdUser.token);
  assert.equal(forbiddenStats.status, 403);

  const apiStats = await reqJson('/api/reports/supervisor-stats?scope=all&term=all&period=year', {}, admin.token);
  assert.equal(apiStats.status, 200);
  assert.ok(Array.isArray(apiStats.json.rows));
  assert.ok(typeof apiStats.json.totals.totalHours === 'number');

  // 3. Filtered Excel export (.xlsx validation via ExcelJS)
  const filteredRes = await reqJson(
    '/api/excel/export/supervisor-stats?mode=filtered&scope=internal&term=in_term&period=year&asOfDate=2026-06-01',
    {},
    admin.token
  );
  assert.equal(filteredRes.status, 200);
  assert.ok(
    (filteredRes.headers.get('content-type') || '').includes('spreadsheetml.sheet'),
    'Expected xlsx content-type'
  );
  const wbFiltered = new ExcelJS.Workbook();
  await wbFiltered.xlsx.load(filteredRes.buf);
  assert.deepEqual(
    wbFiltered.worksheets.map((s) => s.name),
    ['CBHD Trong UET', 'Chi tiết đối soát']
  );
  const ws0 = wbFiltered.worksheets[0];
  assert.equal(ws0.getCell('A2').value, 'TRƯỜNG ĐẠI HỌC CÔNG NGHỆ');
  assert.equal(ws0.getCell('A7').value, 'STT');
  assert.equal(ws0.getCell('J7').value, 'Giờ chuẩn CBHD độc lập');
  assert.equal(ws0.getCell('J8').value, 'Từ cử nhân');
  assert.equal(ws0.getCell('K8').value, 'Từ Thạc sĩ');
  assert.equal(ws0.getCell('P7').value, 'Tổng giờ chuẩn quy đổi');
  assert.equal(ws0.getCell('A7').font?.name, 'Times New Roman');

  // 4. Full Pack 5-sheet Excel export
  const fullPackRes = await reqJson(
    '/api/excel/export/supervisor-stats?mode=full_pack&period=semester&asOfDate=2026-06-01',
    {},
    admin.token
  );
  assert.equal(fullPackRes.status, 200);
  const wbFull = new ExcelJS.Workbook();
  await wbFull.xlsx.load(fullPackRes.buf);
  assert.deepEqual(
    wbFull.worksheets.map((s) => s.name),
    [
      'Trong UET - Trong hạn',
      'Trong UET - Quá hạn',
      'Ngoài UET - Trong hạn',
      'Ngoài UET - Quá hạn',
      'Chi tiết đối soát',
    ]
  );
});

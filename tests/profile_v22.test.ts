import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { db } from '../server/db';
import { initDb } from '../server/db/initDb';
import { seedDemoDataIfEmpty } from '../server/db/seedData';

let server: Server;
let baseUrl = '';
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

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_DEV_LOGIN = 'true';
  tempDbFile = path.join(os.tmpdir(), `uet-phdhub-v22-profile-test-${Date.now()}.db`);
  await initDb(`file:${tempDbFile}`);
  await seedDemoDataIfEmpty();

  const app = await createApp({ vite: false });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    if (tempDbFile && fs.existsSync(tempDbFile)) fs.unlinkSync(tempDbFile);
  } catch {}
});

test('v2.2 Profile Self-Service & Legal Field Protection for PhD Student + Admin', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const phd = await devLogin('anhnd.ncs@vnu.edu.vn');

  // 1. Admin updates own staff metadata & notification prefs
  const adminPut = await reqJson(
    '/api/profile/me',
    {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Chuyên viên CTSV Kiểm thử',
        job_title: 'Phó Trưởng phòng CTSV',
        department: 'Phòng Công tác sinh viên',
        phone: '0912345678',
        signature_text: 'Trân trọng, Phòng CTSV ĐHCN',
        notification_prefs: {
          deadline_email: true,
          request_email: true,
          progress_cycle_email: false,
          system_email: true,
        },
      }),
    },
    admin.token
  );
  assert.equal(adminPut.status, 200);

  const adminProfile = await reqJson('/api/profile/me', {}, admin.token);
  assert.equal(adminProfile.status, 200);
  assert.equal(adminProfile.json.account.job_title, 'Phó Trưởng phòng CTSV');
  assert.equal(adminProfile.json.account.notification_prefs.progress_cycle_email, false);
  assert.ok(adminProfile.json.adminActivity);
  assert.equal(adminProfile.json.completeness.percent, 100);

  // 2. PhD student updates allowed self-service fields & tries to tamper legal fields
  const phdBefore = await reqJson('/api/profile/me', {}, phd.token);
  assert.equal(phdBefore.status, 200);
  const origDob = phdBefore.json.phdProfile.dob;
  const origFullName = phdBefore.json.phdProfile.full_name;
  const origStatus = phdBefore.json.phdProfile.study_status;

  const phdPut = await reqJson(
    '/api/profile/me',
    {
      method: 'PUT',
      body: JSON.stringify({
        phone: '0988111222',
        secondary_email: 'anhnd.personal@gmail.com',
        phdSelfUpdate: {
          phone: '0988111222',
          secondary_email: 'anhnd.personal@gmail.com',
          work_unit: 'Viện AI - ĐHCN',
          google_scholar_url: 'https://scholar.google.com/citations?user=test123',
          orcid: '0000-0002-1825-0097',
          research_bio: 'Nghiên cứu mô hình ngôn ngữ lớn cho tiếng Việt.',
          // Tampered legal fields MUST be ignored:
          full_name: 'HACKED NAME',
          dob: '1900-01-01',
          study_status: 'graduated',
          cccd_passport: '999999999999',
        },
      }),
    },
    phd.token
  );
  assert.equal(phdPut.status, 200);

  const phdAfter = await reqJson('/api/profile/me', {}, phd.token);
  assert.equal(phdAfter.status, 200);
  assert.equal(phdAfter.json.phdProfile.work_unit, 'Viện AI - ĐHCN');
  assert.equal(phdAfter.json.phdProfile.orcid, '0000-0002-1825-0097');
  assert.equal(phdAfter.json.phdProfile.secondary_email, 'anhnd.personal@gmail.com');
  // Assert legal fields untouched
  assert.equal(phdAfter.json.phdProfile.full_name, origFullName);
  assert.equal(phdAfter.json.phdProfile.dob, origDob);
  assert.equal(phdAfter.json.phdProfile.study_status, origStatus);
  assert.equal(phdAfter.json.completeness.percent, 100);
});

test('v2.2 Self-Revoke Other Sessions invalidates old JWT and keeps fresh JWT alive', async () => {
  const session1 = await devLogin('anhnd.ncs@vnu.edu.vn');
  const session2 = await devLogin('anhnd.ncs@vnu.edu.vn');

  const revokeRes = await reqJson('/api/profile/revoke-other-sessions', { method: 'POST' }, session2.token);
  assert.equal(revokeRes.status, 200);
  assert.ok(revokeRes.json.token);

  // Old tokens from session1 and pre-revoke session2 MUST fail with 401
  const oldCheck1 = await reqJson('/api/profile/me', {}, session1.token);
  assert.equal(oldCheck1.status, 401);
  const oldCheck2 = await reqJson('/api/profile/me', {}, session2.token);
  assert.equal(oldCheck2.status, 401);

  // Returned fresh token MUST succeed with 200 and record self_revoke_sessions event
  const freshCheck = await reqJson('/api/profile/me', {}, revokeRes.json.token);
  assert.equal(freshCheck.status, 200);
  assert.ok(freshCheck.json.authEvents.some((e: any) => e.event_type === 'self_revoke_sessions'));
});

test('v2.2 Profile Correction Request applies atomic updates for both PhD and Scientist', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  const phd = await devLogin('anhnd.ncs@vnu.edu.vn');
  const supervisor = await devLogin('phuongttm@vnu.edu.vn');

  // 1. PhD submits legal correction
  const phdReq = await reqJson(
    '/api/requests',
    {
      method: 'POST',
      body: JSON.stringify({
        request_type: 'profile_correction',
        reason: 'Cập nhật chứng chỉ IELTS 7.5 vừa cấp.',
        payload: {
          fields: {
            birth_place: 'Thành phố Hà Nội',
            output_foreign_language: 'IELTS 7.5 (2026)',
          },
        },
      }),
    },
    phd.token
  );
  assert.equal(phdReq.status, 201);
  assert.equal(phdReq.json.status, 'supervisor_approved'); // goes straight to CTSV approval

  const approvePhd = await reqJson(
    `/api/requests/${phdReq.json.id}/decision`,
    { method: 'PUT', body: JSON.stringify({ decision: 'approved', admin_comment: 'Đã đối chiếu chứng chỉ gốc' }) },
    admin.token
  );
  assert.equal(approvePhd.status, 200);

  const phdDetail = await reqJson(`/api/phd-students/${phd.user.phd_student_id}`, {}, admin.token);
  assert.equal(phdDetail.json.birth_place, 'Thành phố Hà Nội');
  assert.equal(phdDetail.json.output_foreign_language, 'IELTS 7.5 (2026)');

  // 2. Supervisor submits rank promotion request (PGS -> GS)
  const sciReq = await reqJson(
    '/api/requests',
    {
      method: 'POST',
      body: JSON.stringify({
        request_type: 'profile_correction',
        reason: 'Được công nhận chức danh Giáo sư năm 2026.',
        payload: {
          fields: {
            academic_rank: 'GS',
            academic_degree: 'TS',
            recognition_year: '2026',
          },
        },
      }),
    },
    supervisor.token
  );
  assert.equal(sciReq.status, 201);

  const approveSci = await reqJson(
    `/api/requests/${sciReq.json.id}/decision`,
    { method: 'PUT', body: JSON.stringify({ decision: 'approved', decision_no: '108/QĐ-HĐGSNN' }) },
    admin.token
  );
  assert.equal(approveSci.status, 200);

  const sciDetail = await reqJson(`/api/scientists/${supervisor.user.scientist_id}`, {}, admin.token);
  assert.equal(sciDetail.json.academic_rank, 'GS');
  assert.equal(sciDetail.json.title_display, 'GS.TS');
  assert.equal(sciDetail.json.recognition_year, 2026);
});

test('v2.2 Account Claim E2E Onboarding (unlisted @vnu.edu.vn -> search -> claim -> approve -> login)', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  // Insert an unlinked scientist WITH sensitive fields (must NOT be leaked during claim search!)
  const ins = await db.execute({
    sql: `INSERT INTO scientists (full_name, academic_rank, academic_degree, title_display, work_unit, is_internal, email, phone, cccd, bank_account, is_supervisor)
          VALUES ('Nguyễn Văn Chưa Gắn', 'PGS', 'TS', 'PGS.TS', 'Khoa CNTT - ĐHCN', 1, NULL, '0909123456', '001099887766', '19033445566', 1)`,
    args: [],
  });
  const unlinkedSciId = Number(ins.lastInsertRowid);

  // 1. Unlisted @vnu.edu.vn attempts login -> 403 + canClaimProfile + claimToken
  const deniedRes = await reqJson('/api/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify({ email: 'chuagan.nv@vnu.edu.vn' }),
  });
  assert.equal(deniedRes.status, 403);
  assert.equal(deniedRes.json.canClaimProfile, true);
  assert.ok(deniedRes.json.claimToken);
  const claimToken = deniedRes.json.claimToken;

  // 2. Search candidates -> finds scientist, ZERO sensitive fields leaked
  const searchRes = await reqJson('/api/auth/claim-profile/candidates', {
    method: 'POST',
    body: JSON.stringify({ claimToken, query: 'Chưa Gắn' }),
  });
  assert.equal(searchRes.status, 200);
  const cand = searchRes.json.items.find((it: any) => it.target_type === 'scientist' && it.target_id === unlinkedSciId);
  assert.ok(cand, 'Should find unlinked scientist');
  assert.ok(!searchRes.text.includes('001099887766'), 'MUST NOT leak CCCD');
  assert.ok(!searchRes.text.includes('0909123456'), 'MUST NOT leak phone');
  assert.ok(!searchRes.text.includes('19033445566'), 'MUST NOT leak bank_account');

  // 3. Submit claim request
  const claimRes = await reqJson('/api/auth/claim-profile', {
    method: 'POST',
    body: JSON.stringify({
      claimToken,
      target_type: 'scientist',
      target_id: unlinkedSciId,
      note: 'Tôi là PGS.TS Nguyễn Văn Chưa Gắn, bộ môn KHMT.',
    }),
  });
  assert.equal(claimRes.status, 201);
  assert.ok(claimRes.json.requestId);

  // 4. Admin approves claim request -> email linked & user activated
  const approveClaim = await reqJson(
    `/api/requests/${claimRes.json.requestId}/decision`,
    { method: 'PUT', body: JSON.stringify({ decision: 'approved', admin_comment: 'Đã xác minh đúng cán bộ' }) },
    admin.token
  );
  assert.equal(approveClaim.status, 200);

  // 5. Previously unlisted email can now login cleanly as supervisor!
  const nowLoggedIn = await devLogin('chuagan.nv@vnu.edu.vn');
  assert.equal(nowLoggedIn.user.role, 'supervisor');
  assert.equal(nowLoggedIn.user.scientist_id, unlinkedSciId);
});

test('v2.2 Supervisor Payment History strictly anonymizes Independent Review (PBĐL) PhD identity', async () => {
  const supervisor = await devLogin('phuongttm@vnu.edu.vn');

  const batchIns = await db.execute({
    sql: `INSERT INTO payment_batches (batch_code, title, period_from, period_to, status, total_gross, total_tax, total_net, created_by_user_id)
          VALUES ('TL-2026-IR-TEST', 'Đợt chi thù lao PBĐL test', '2026-01-01', '2026-06-30', 'confirmed', 2000000, 0, 2000000, 1)`,
    args: [],
  });
  const batchId = Number(batchIns.lastInsertRowid);
  await db.execute({
    sql: `INSERT INTO payment_items (batch_id, scientist_id, source_type, source_id, role_code, phd_code, phd_name, description, quantity, unit_amount, gross_amount, tax_amount, net_amount)
          VALUES (?, ?, 'independent_review', 'ir-1-slot1', 'ir_reviewer', 'NCS230101', 'Nguyễn Đức Anh', 'PBĐL cho NCS Nguyễn Đức Anh (NCS230101)', 1, 2000000, 2000000, 0, 2000000)`,
    args: [batchId, supervisor.user.scientist_id],
  });

  const supProfile = await reqJson('/api/profile/me', {}, supervisor.token);
  assert.equal(supProfile.status, 200);
  const irPay = supProfile.json.paymentHistory.find((p: any) => p.batch_code === 'TL-2026-IR-TEST');
  assert.ok(irPay, 'Should include confirmed IR payment item');
  assert.equal(irPay.description, 'Nhận xét phản biện độc lập LATS (Ẩn danh)');
  assert.ok(!irPay.description.includes('Nguyễn Đức Anh'), 'MUST NOT leak PhD student name in IR payment');
  assert.ok(!irPay.description.includes('NCS230101'), 'MUST NOT leak PhD code in IR payment');
});

test('v2.2 Admin Unlinked Profiles Panel & Quick-Link Email', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');

  // Insert an active PhD student without email
  const ins = await db.execute({
    sql: `INSERT INTO phd_students (phd_code, full_name, cohort, study_status, is_completed, email)
          VALUES ('NCS269999', 'Trần Thị Thiếu Email', 'QH-2026', 'studying', 0, NULL)`,
    args: [],
  });
  const unlinkedPhdId = Number(ins.lastInsertRowid);

  const listBefore = await reqJson('/api/settings/users/unlinked', {}, admin.token);
  assert.equal(listBefore.status, 200);
  assert.ok(listBefore.json.counts.unlinkedActivePhds >= 1);
  assert.ok(listBefore.json.unlinkedPhds.some((p: any) => Number(p.id) === unlinkedPhdId));

  // Quick-link email
  const linkRes = await reqJson(
    '/api/settings/users/quick-link-email',
    {
      method: 'PUT',
      body: JSON.stringify({
        target_type: 'phd_student',
        target_id: unlinkedPhdId,
        email: 'thieuemail.ncs@vnu.edu.vn',
      }),
    },
    admin.token
  );
  assert.equal(linkRes.status, 200);

  // Duplicate email rejected with 409
  const dupRes = await reqJson(
    '/api/settings/users/quick-link-email',
    {
      method: 'PUT',
      body: JSON.stringify({
        target_type: 'phd_student',
        target_id: unlinkedPhdId,
        email: 'anhnd.ncs@vnu.edu.vn',
      }),
    },
    admin.token
  );
  assert.equal(dupRes.status, 409);

  // Now removed from unlinked list & can login directly!
  const listAfter = await reqJson('/api/settings/users/unlinked', {}, admin.token);
  assert.equal(listAfter.json.counts.unlinkedActivePhds, listBefore.json.counts.unlinkedActivePhds - 1);
  const loginNewPhd = await devLogin('thieuemail.ncs@vnu.edu.vn');
  assert.equal(loginNewPhd.user.role, 'phd_student');
  assert.equal(loginNewPhd.user.phd_student_id, unlinkedPhdId);
});

test('v2.2.2 D1 100-variable safety: GET /api/phd-students & /api/scientists succeed with 130+ records (chunked IN)', async () => {
  const admin = await devLogin('ctsv.admin@vnu.edu.vn');
  // Seed 125 extra PhDs and 125 extra Scientists to exceed Cloudflare D1's 100 SQL bound parameter limit
  const phdStmts = [];
  const sciStmts = [];
  for (let i = 1; i <= 125; i++) {
    phdStmts.push({
      sql: `INSERT INTO phd_students (phd_code, full_name, cohort, study_status, is_completed) VALUES (?, ?, 'QH-2025', 'studying', 0)`,
      args: [`BULK-NCS-${i}`, `Nghiên cứu sinh Bulk ${i}`],
    });
    sciStmts.push({
      sql: `INSERT INTO scientists (full_name, academic_degree, title_display, is_internal, is_supervisor) VALUES (?, 'TS', 'TS', 1, 1)`,
      args: [`Nhà khoa học Bulk ${i}`],
    });
  }
  await db.batch(phdStmts);
  await db.batch(sciStmts);

  const phdList = await reqJson('/api/phd-students', {}, admin.token);
  assert.equal(phdList.status, 200);
  assert.ok(phdList.json.items.length >= 125, `Expected >= 125 PhDs, got ${phdList.json.items.length}`);

  const sciList = await reqJson('/api/scientists?listType=all', {}, admin.token);
  assert.equal(sciList.status, 200);
  assert.ok(sciList.json.items.length >= 125, `Expected >= 125 Scientists, got ${sciList.json.items.length}`);
});

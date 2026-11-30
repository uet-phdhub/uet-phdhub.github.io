import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import * as XLSX from 'xlsx';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { db } from '../server/db';
import { initDb } from '../server/db/initDb';
import {
  classifyStudyStatus,
  cleanCccd,
  cleanVietnamesePhone,
  commitWorkbookImport,
  normalizeAdmissionCategory,
  normalizeCohortLabel,
  parseFlexibleExcelDate,
  parseScientistCell,
  previewWorkbookImport,
} from '../server/services/excel';

let server: Server;
let baseUrl = '';
let tempDbFile = '';

test('v2.1 Excel hygiene helpers: phone, CCCD, date typos, statuses, IR exempt & scientist cell parser', () => {
  const w: string[] = [];
  assert.equal(cleanVietnamesePhone(984610545, w), '0984610545');
  assert.equal(cleanVietnamesePhone('0904 687 282'), '0904687282');
  assert.equal(cleanCccd(38082000151, w), '038082000151');
  assert.equal(cleanCccd(1081006470, w), '001081006470');

  const dTypo = parseFlexibleExcelDate('25/07/224', w, 'Ngày ký');
  assert.equal(dTypo.iso, '2024-07-25');

  const dMulti = parseFlexibleExcelDate('16/6/2026 và 19/6/2026', w, 'Ngày Seminar');
  assert.equal(dMulti.iso, '2026-06-16');
  assert.ok(dMulti.extraNote.includes('19/6/2026'));

  assert.equal(normalizeCohortLabel('QH-2019', w), 'QH-2019 (K26)');
  assert.equal(normalizeAdmissionCategory('Kinh', w), 'Từ Thạc sĩ');
  assert.equal(normalizeAdmissionCategory('Hoa', w), 'Từ Thạc sĩ');

  // Complex real-world status variants
  assert.equal(classifyStudyStatus('Đang triển khai quy trình đánh giá LATS, đã nhận bằng TS').status, 'graduated');
  assert.equal(classifyStudyStatus('Đang triển khai quy trình đánh giá LATS, đã nhận bằng TS').isCompleted, 1);
  assert.equal(classifyStudyStatus('thôi học theo QĐ xin thôi theo QĐ 28/QĐ-HĐHCN\nNCS đang học tại UTS').status, 'withdrawn');
  assert.equal(classifyStudyStatus('Đã chuyển cơ sở đào tạo').status, 'transferred');
  assert.equal(classifyStudyStatus('Đã bảo vệ cấp ĐHQG').status, 'defended');
  assert.equal(classifyStudyStatus('Đã bảo vệ cấp ĐHQG').isCompleted, 0);
  assert.equal(classifyStudyStatus('Đang học\nĐã hoàn thành các học phần trong CTĐT, đang trong quy trình ĐGLATS').status, 'ready_defense');

  // Multi-line & missing-comma scientist cell parser
  const s1 = parseScientistCell('GS. TSKH. Nguyễn Đình Đức Trường ĐH Công nghệ, ĐHQGHN\n\nEmail: ducnd@vnu.edu.vn\nSĐT:');
  assert.ok(s1);
  assert.equal(s1.academicRank, 'GS');
  assert.equal(s1.academicDegree, 'TSKH');
  assert.equal(s1.fullName, 'Nguyễn Đình Đức');
  assert.equal(s1.email, 'ducnd@vnu.edu.vn');
  assert.equal(s1.isInternal, 1);

  const s2 = parseScientistCell('TS. Phạm Hồng Công, Trung tâm Tin học và Tính toán, Viện Hàn Lâm KH&CN VN\nEmail: phcong@cic.vast.vn/ congph54@gmail.com\nSĐT: 0964888003');
  assert.ok(s2);
  assert.equal(s2.fullName, 'Phạm Hồng Công');
  assert.equal(s2.email, 'phcong@cic.vast.vn');
  assert.equal(s2.phone, '0964888003');
  assert.equal(s2.isInternal, 0);

  const s3 = parseScientistCell('CBHD: PGS.TS. Hoàng Văn Xiêm, Trường ĐH Công nghệ');
  assert.ok(s3);
  assert.equal(s3.fullName, 'Hoàng Văn Xiêm');
  assert.equal(s3.academicRank, 'PGS');

  const s4 = parseScientistCell('GS.Massimo Piccardi, Trường ĐH Công nghệ Sydney');
  assert.ok(s4);
  assert.equal(s4.fullName, 'Massimo Piccardi');
  assert.equal(s4.academicRank, 'GS');
  assert.equal(s4.isInternal, 0);

  assert.equal(parseScientistCell('Đặc cách PBĐL theo CV 123'), null);
});

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_DEV_LOGIN = 'true';
  tempDbFile = path.join(os.tmpdir(), `uet-phdhub-excel21-${Date.now()}.db`);
  await initDb(`file:${tempDbFile}`);
  await db.execute({
    sql: "INSERT OR IGNORE INTO users (email, name, role, is_supervisor, active) VALUES ('admin.excel@vnu.edu.vn', 'Admin Excel Test', 'admin', 0, 1)",
  });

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
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    if (tempDbFile && fs.existsSync(tempDbFile)) fs.unlinkSync(tempDbFile);
  } catch {}
});

test('v2.1 Multi-sheet Workbook Master Import (5 sheets + IR exempt merge + example skip) & new Reports (TK quy mo, TK số lượng HD LATS)', async () => {
  // Build synthetic 5-sheet workbook mirroring real UET structure
  const wb = XLSX.utils.book_new();

  const dlRows: any[][] = [
    [
      'K', 'CCCD/\nHộ chiếu', 'Mã NCS', 'Họ và tên', 'Giới tính', 'Ngày sinh', 'Nơi sinh',
      'Khóa', 'Ngành/chuyên ngành đào tạo', 'Mã ngành đào tạo', 'SĐT', 'Email', 'Đơn vị công tác',
      'Đối tượng', 'CĐ vào ngoại ngữ', 'Số TCTL', 'Thông tin các HP đã tích lũy', 'Trình trạng học',
      'Tên đề tài LATS', 'CBHD chính/đồng HD', 'CBHD phụ/đồng HD',
      'Thông tin phản biện độc lập 1', 'Ngày gửi phản biện độc lập 1', 'Thông tin phản biện độc lập 2',
      'Số QĐ hội đồng', 'Ngày qđ', 'Ngày bảo vệ', 'Ngày ký cấp bằng', 'Ghi chú', 'Báo cáo tiến độ', '', 'Q trình ký Phụ lục văn bằng',
    ],
    // Row 2: Example row (must be skipped!)
    [
      '', '125730659', 20025010, 'Nguyễn Thị Minh', 'Nữ', '14/10/1998', 'Bắc Ninh',
      'QH-2020', 'Hệ thống thông tin', '9480104', '0347554567', 'vd@example.com', '',
      'ThS', 'VD: IELTS', 42, 'Cái này anh Thiệu đang làm đấy', 'VD: Đã nhận bằng TS',
      'VD: Đề tài', 'PGS. Nguyễn Thị X, Trường ĐH Công nghệ', '', '', '', '', '', '', '', '', '', '', '', '',
    ],
    // Row 3: Instruction row (must be skipped!)
    ['', '', '', '', '', '', '', '', '', '', '', '', '', 'Học từ cử nhân lên thì viết CN, ThS', 'O nay tinh tu dong', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    // Row 4: Real active PhD with IR exempt merged across V4:X4 & typo date & numeric phone/CCCD
    [
      1, 38082000151, 24028001, 'Phạm Văn Thử', 'Nam', '15/08/1992', 'Hà Nội',
      'QH-2026 (K33)', 'Kỹ thuật vật liệu', '', 984610545, 'thupv@gmail.com', 'ĐH Công nghệ',
      'Kinh', 'IELTS 6.5', 99, 'Đã học xong 03 HP', 'Đang học\nĐã hoàn thành 03/04 HP',
      'Nghiên cứu vật liệu mới', 'PGS.TS. Lê Minh A, Trường ĐH Công nghệ, ĐHQGHN', 'TS. Trần Quốc B, Viện Vật lý',
      'Đặc cách PBĐL theo CV số 4145/ĐHQGHN-ĐT ngày 06/09/2024', '', '',
      '602/QĐ-ĐHCN ngày 05/07/2025', '05/07/2025', '24/08/2025', '25/07/224', '', 'Báo cáo kỳ 1', '18/10/2025: Trình ký', '24/10/2025: Xin cấp phôi',
    ],
    // Row 5: Real graduated PhD with single independent supervisor
    [
      '', '001085001234', 22028002, 'Trần Thị Tốt Nghiệp', 'Nữ', '01/02/1988', 'Hải Phòng',
      'QH-2019', 'Vật liệu và linh kiện nano (chuyên ngành)', '9440126.01QTD', '0912345678', '', 'Viện HL',
      'Từ Thạc sĩ', 'B2', 100, 'Đã học xong HP', 'Đã nhận bằng TS',
      'Vật liệu nano', 'PGS.TS. Lê Minh A, Trường ĐH Công nghệ, ĐHQGHN', '',
      'GS.TS. Nguyễn Phản Biện, ĐH Bách khoa HN', '10/01/2024', '',
      '919/QĐ-ĐHCN', '13/09/2024', '17/10/2024', '12/07/2024', '', '', '', '',
    ],
  ];
  const dlWs = XLSX.utils.aoa_to_sheet(dlRows);
  dlWs['!merges'] = [{ s: { r: 3, c: 21 }, e: { r: 3, c: 23 } }];
  XLSX.utils.book_append_sheet(wb, dlWs, 'DL gốc đang dùng');

  const cbhdWs = XLSX.utils.aoa_to_sheet([
    ['', 'Ghi chú: 1-chính, 2-phụ, 3 -đồng, 4-độc lập'],
    [],
    ['STT', 'Họ tên CBHD', 'Học vị, Học hàm', 'Nơi làm việc', 'MÃ NCS', 'Họ tên NCS', 'Ngành', 'Khoa', 'Ghi chú', '', 'Khóa', 'Hướng dẫn', 'Tên đề tài'],
    [1, 'Lê Minh A', 'PGS.TS', 'Trường ĐHCN', 24028001, 'Phạm Văn Thử', 'Kỹ thuật vật liệu', 'Khoa VLKT & CNNN', 'Đang học', '', 2026, 1, 'Nghiên cứu vật liệu mới'],
    [2, 'Trần Quốc B', 'TS', 'Viện Vật lý', 24028001, 'Phạm Văn Thử', 'Kỹ thuật vật liệu', 'Khoa VLKT & CNNN', 'Đang học', '', 2026, 2, 'Nghiên cứu vật liệu mới'],
    [3, 'Lê Minh A', 'PGS.TS', 'Trường ĐHCN', 22028002, 'Trần Thị Tốt Nghiệp', 'Vật liệu và linh kiện nano', 'Khoa VLKT & CNNN', 'Tốt nghiệp', '', 2019, 4, 'Vật liệu nano'],
  ]);
  XLSX.utils.book_append_sheet(wb, cbhdWs, 'CBHD');

  const pbdlWs = XLSX.utils.aoa_to_sheet([
    ['STT', 'HH, HV, Họ và tên', 'Cơ quan công tác', 'ĐT', 'Email', 'Link google scholar', 'PBĐL cho NCS, Khóa', 'Ngành'],
    [1, 'GS.TS. Nguyễn Phản Biện', 'ĐH Bách khoa HN', '0904 687 282', 'bien@hust.edu.vn', 'https://scholar.google.com/citations?user=test1', 'Trần Thị Tốt Nghiệp, QH-2019', 'Vật liệu và linh kiện nano'],
  ]);
  XLSX.utils.book_append_sheet(wb, pbdlWs, 'DS PBDL');

  const hdWs = XLSX.utils.aoa_to_sheet([
    ['STT', 'Họ và tên', 'Đơn vị công tác', 'Vai trò hội đồng', 'Chuyên ngành', 'căn cước công dân', 'Ngày cấp', 'Mã số thuế', 'Cấp ngày', 'Số tài khoản', 'Ngân hàng', 'Email', 'SĐT', 'Mã NCS', 'Hội đồng NCS', 'Thời gian họp', 'Ngày nộp lưu chiểu'],
    [1, 'GS.TS. Nguyễn Phản Biện', 'ĐH Bách khoa HN', 'Phản biện', 'Vật liệu', 1081006470, '26/08/2022', '8392541523', '13/04/2015', '881822181', 'BIDV', 'bien@hust.edu.vn', '0904687282', 24028001, 'Phạm Văn Thử', '24/08/2025', '01/09/2025'],
  ]);
  XLSX.utils.book_append_sheet(wb, hdWs, 'danh sách hội đồng');

  const semWs = XLSX.utils.aoa_to_sheet([
    ['STT', 'Họ và tên', 'Chuyên ngành', 'Đơn vị công tác', 'Vai trò hội đồng', 'Hội đồng NCS', 'Thời gian họp', 'Ngành'],
    [1, 'PGS.TS. Lê Minh A', 'Vật liệu', 'Trường ĐH Công nghệ, ĐHQGHN', 'Trưởng tiểu ban', 'Phạm Văn Thử', '23/05/2025', 'Kỹ thuật vật liệu'],
  ]);
  XLSX.utils.book_append_sheet(wb, semWs, 'DS tiểu ban seminar');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  // Login admin
  const loginRes = await fetch(`${baseUrl}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin.excel@vnu.edu.vn' }),
  });
  assert.equal(loginRes.status, 200);
  const { token, user } = await loginRes.json();

  // Preview + Commit via service
  const preview = await previewWorkbookImport(buf, 'synthetic-master.xlsx', user.id);
  assert.equal(preview.summary.total, 2, 'Should skip Row 2 (example) and Row 3 (instruction)');
  assert.equal(preview.summary.skipped, 2);
  assert.equal(preview.summary.detectedSheets.length, 5);
  assert.equal(preview.summary.scientistsTotal, 3);
  assert.equal(preview.summary.supervisionsTotal, 3);
  assert.equal(preview.summary.committeesTotal, 2);

  const committed = await commitWorkbookImport(preview.previewId, user);
  assert.equal(committed.phdCreated, 2);
  assert.equal(committed.sciCreated, 3);
  assert.equal(committed.supervisionsLinked, 3);
  assert.equal(committed.committeesLinked, 2);

  // Verify PhD data fidelity via API
  const listRes = await fetch(`${baseUrl}/api/phd-students`, { headers: { Authorization: `Bearer ${token}` } });
  const listJson = await listRes.json();
  assert.equal(listJson.total, 2);
  const p1 = listJson.items.find((x: any) => x.phd_code === '24028001');
  assert.ok(p1);
  assert.equal(p1.full_name, 'Phạm Văn Thử'); // NFC normalized
  assert.equal(p1.cccd_passport, '038082000151');
  assert.equal(p1.phone, '0984610545');
  assert.equal(p1.admission_category, 'Từ Thạc sĩ');
  assert.equal(p1.major_code, '9520309');
  assert.equal(p1.ir_exempt, 1);
  assert.equal(p1.ir1_info, '');
  assert.equal(p1.diploma_signed_date, '2024-07-25');
  assert.equal(p1.library_deposit_date, '2025-09-01');
  assert.equal(p1.diploma_process_notes, '18/10/2025: Trình ký');
  assert.equal(p1.diploma_appendix_status, '24/10/2025: Xin cấp phôi');

  // Verify Scientist enrichment (Google Scholar + CCCD padded + issue dates)
  const sciRes = await fetch(`${baseUrl}/api/scientists?listType=all`, { headers: { Authorization: `Bearer ${token}` } });
  const sciJson = await sciRes.json();
  const rev = sciJson.items.find((s: any) => s.full_name === 'Nguyễn Phản Biện');
  assert.ok(rev);
  assert.equal(rev.google_scholar_url, 'https://scholar.google.com/citations?user=test1');
  assert.equal(rev.cccd, '001081006470');
  assert.equal(rev.cccd_issue_date, '2022-08-26');
  assert.equal(rev.is_independent_reviewer, 1);
  assert.equal(rev.is_defense_council_member, 1);

  // Verify new Excel export endpoints ("TK quy mo" & "TK số lượng HD LATS")
  const scaleRes = await fetch(`${baseUrl}/api/excel/export/training-scale`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(scaleRes.status, 200);
  const scaleWb = XLSX.read(Buffer.from(await scaleRes.arrayBuffer()), { type: 'buffer' });
  assert.equal(scaleWb.SheetNames[0], 'TK quy mo');

  const loadRes = await fetch(`${baseUrl}/api/excel/export/supervisor-load`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(loadRes.status, 200);
  const loadWb = XLSX.read(Buffer.from(await loadRes.arrayBuffer()), { type: 'buffer' });
  assert.equal(loadWb.SheetNames[0], 'TK số lượng HD LATS');

  // Idempotency check: re-importing same workbook creates 0 duplicates
  const preview2 = await previewWorkbookImport(buf, 'synthetic-master.xlsx', user.id);
  assert.equal(preview2.summary.create, 0);
  assert.equal(preview2.summary.update, 2);
  const committed2 = await commitWorkbookImport(preview2.previewId, user);
  assert.equal(committed2.phdCreated, 0);
  assert.equal(committed2.sciCreated, 0);
  assert.equal(committed2.supervisionsLinked, 0);
  assert.equal(committed2.committeesLinked, 0);
});

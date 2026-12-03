/**
 * UET PhDHub — Google Apps Script Email Relay (HTTPS)
 * Chạy trên tài khoản Google Workspace (@vnu.edu.vn: 1.500 email/ngày) hoặc Gmail (100 email/ngày).
 *
 * Hướng dẫn cài đặt (2 phút):
 * 1. Mở https://script.google.com bằng tài khoản gửi (vd: @vnu.edu.vn hoặc Gmail Phòng CTSV) -> Dự án mới.
 * 2. Dán toàn bộ đoạn mã này vào file Code.gs và bấm Lưu.
 * 3. Vào Project Settings (biểu tượng bánh răng bên trái) -> Script Properties -> Add script property:
 *      Property: GAS_EMAIL_SECRET
 *      Value:    <tự đặt 1 chuỗi bí mật dài >= 24 ký tự, giống biến GAS_EMAIL_SECRET trên Render>
 * 4. Bấm Deploy -> New deployment -> Type: Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 *    Bấm Deploy, cấp quyền gửi Mail cho chính tài khoản của bạn, rồi copy Web app URL (.../exec).
 * 5. Trên Render (uet-phdhub-api -> Environment) thiết lập:
 *      EMAIL_PROVIDER   = gas
 *      GAS_EMAIL_URL    = <Web app URL vừa copy>
 *      GAS_EMAIL_SECRET = <chuỗi bí mật khớp Bước 3>
 *      EMAIL_FROM       = UET PhDHub - Phòng CTSV <email_cua_ban@vnu.edu.vn>
 */

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'uet-phdhub-gas-email-relay',
    remainingQuota: MailApp.getRemainingDailyQuota(),
  });
}

function doPost(e) {
  try {
    var expectedSecret = PropertiesService.getScriptProperties().getProperty('GAS_EMAIL_SECRET');
    if (!expectedSecret) {
      return jsonResponse({
        ok: false,
        code: 'unauthorized',
        error: 'Chưa khai báo Script Property GAS_EMAIL_SECRET trong Project Settings.',
      });
    }

    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

    if (!data.secret || data.secret !== expectedSecret) {
      return jsonResponse({
        ok: false,
        code: 'unauthorized',
        error: 'Sai GAS_EMAIL_SECRET.',
      });
    }

    var to = String(data.to || '').trim();
    var subject = String(data.subject || '').trim();
    var body = String(data.body || '');
    if (!to || !subject) {
      return jsonResponse({
        ok: false,
        code: 'invalid_payload',
        error: 'Thiếu địa chỉ người nhận (to) hoặc tiêu đề (subject).',
      });
    }

    var remaining = MailApp.getRemainingDailyQuota();
    if (remaining <= 0) {
      return jsonResponse({
        ok: false,
        code: 'quota_exceeded',
        error: 'Đã hết hạn mức gửi email trong ngày của Google MailApp.',
        remainingQuota: 0,
      });
    }

    var options = {
      to: to,
      subject: subject,
      body: body,
      name: String(data.senderName || 'UET PhDHub - Phòng CTSV'),
    };
    if (data.replyTo && String(data.replyTo).indexOf('@') > 0) {
      options.replyTo = String(data.replyTo).trim();
    }

    MailApp.sendEmail(options);

    return jsonResponse({
      ok: true,
      messageId: 'gas-' + new Date().getTime(),
      remainingQuota: MailApp.getRemainingDailyQuota(),
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      code: 'send_error',
      error: String(err && err.message ? err.message : err),
    });
  }
}

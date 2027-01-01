const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const layout = ({ preheader, title, intro, content, footer }) => `<!doctype html>
<html lang="vi">
  <body style="margin:0;padding:24px;background:#f3f6f4;font-family:Arial,Helvetica,sans-serif;color:#17231c;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4ebe6;border-radius:16px;overflow:hidden;">
      <tr><td style="padding:22px 28px;background:#176b45;color:#ffffff;font-size:18px;font-weight:700;">STORE MANAGER</td></tr>
      <tr><td style="padding:30px 28px 10px;"><h1 style="margin:0;font-size:24px;line-height:1.3;color:#17231c;">${escapeHtml(title)}</h1></td></tr>
      <tr><td style="padding:10px 28px;color:#425248;font-size:15px;line-height:1.7;">${intro}</td></tr>
      <tr><td style="padding:8px 28px 24px;">${content}</td></tr>
      <tr><td style="padding:18px 28px;background:#f8faf8;border-top:1px solid #e8eee9;color:#728077;font-size:12px;line-height:1.6;">${footer}</td></tr>
    </table>
  </body>
</html>`;

export const credentialsEmailHtml = ({ name, email, password }) =>
  layout({
    preheader: 'Thông tin đăng nhập Store Manager của bạn',
    title: 'Tài khoản của bạn đã sẵn sàng',
    intro: `Xin chào <strong>${escapeHtml(name)}</strong>, thông tin đăng nhập ứng dụng của bạn ở bên dưới.`,
    content: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f8f5;border:1px solid #dce9df;border-radius:12px;">
      <tr><td style="padding:16px 18px;color:#66736a;font-size:12px;">EMAIL ĐĂNG NHẬP</td></tr>
      <tr><td style="padding:0 18px 14px;color:#173d2a;font-size:16px;font-weight:700;word-break:break-word;">${escapeHtml(email)}</td></tr>
      <tr><td style="padding:12px 18px 4px;color:#66736a;font-size:12px;">MẬT KHẨU TẠM THỜI</td></tr>
      <tr><td style="padding:4px 18px 18px;color:#173d2a;font-family:monospace;font-size:20px;font-weight:700;letter-spacing:1px;word-break:break-word;">${escapeHtml(password)}</td></tr>
    </table>`,
    footer: 'Vui lòng đăng nhập bằng thông tin trên và đổi mật khẩu sau khi vào ứng dụng. Nếu bạn không mong đợi email này, hãy liên hệ quản trị viên cửa hàng.',
  });

export const verificationCodeEmailHtml = ({ name, code }) =>
  layout({
    preheader: 'Mã xác minh đổi mật khẩu có hiệu lực trong 10 phút',
    title: 'Xác minh đổi mật khẩu',
    intro: `Xin chào <strong>${escapeHtml(name)}</strong>, nhập mã bên dưới trong ứng dụng để xác nhận yêu cầu đổi mật khẩu.`,
    content: `<div style="padding:22px 16px;text-align:center;background:#f4f8f5;border:1px solid #dce9df;border-radius:12px;">
      <div style="margin-bottom:8px;color:#66736a;font-size:12px;letter-spacing:1px;">MÃ XÁC MINH</div>
      <div style="color:#176b45;font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;">${escapeHtml(code)}</div>
      <div style="margin-top:10px;color:#66736a;font-size:13px;">Có hiệu lực trong 10 phút</div>
    </div>`,
    footer: 'Nếu bạn không yêu cầu đổi mật khẩu, hãy bỏ qua email này. Mã chỉ dùng được một lần.',
  });

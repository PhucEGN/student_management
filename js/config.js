/**
 * Cấu hình chung của web.
 *
 * Khoá publishable của Supabase được phép công khai (bảo mật nằm ở RLS trong database).
 * TUYỆT ĐỐI không đặt khoá secret / service_role ở đây — repo GitHub Pages là công khai.
 */
export const CONFIG = {
  supabaseUrl: 'https://sishsnwipnogqeyjyhme.supabase.co',              // Singapore (ap-southeast-1)
  supabaseAnonKey: 'sb_publishable_YRD4T12ShTWJBw9C_WYjfg_MtWYEhhL', // khoá publishable, được phép công khai

  appName: 'Quản lý học sinh',
  appSub: 'Trường Văn hóa CAND III',
  timezone: 'Asia/Ho_Chi_Minh',

  /* Nội dung mã QR trên thẻ: <qrPrefix>|<mã HS>|v<phiên bản thẻ> */
  qrPrefix: 'HSNT',

  /* Tài khoản đăng nhập bằng TÊN (bảo vệ): "Lê Văn Khôi" → levankhoi@<loginDomain> (không phải email thật) */
  loginDomain: 'taikhoan.local',

  /* Độ dài tối thiểu của mật khẩu người dùng tự đặt */
  minPasswordLength: 8,
};

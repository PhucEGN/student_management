/**
 * Kết nối Supabase — nơi DUY NHẤT tạo client.
 *
 * - Service (js/services/) import từ đây. View KHÔNG BAO GIỜ import file này.
 * - Thư viện supabase-js được nạp bằng thẻ <script> trong index.html (bản UMD → window.supabase).
 *   Khi chạy test bằng Node, test tự gán globalThis.supabase trước khi import.
 * - Quyền thật sự do database kiểm tra (RLS, trigger trong supabase/migrations/002_security.sql).
 *   Web chỉ dùng khoá publishable (công khai), không bao giờ dùng khoá secret.
 */
import { CONFIG } from '../config.js';

const lib = globalThis.supabase;
if (!lib?.createClient) throw new Error('Không tải được thư viện Supabase. Kiểm tra kết nối mạng rồi tải lại trang.');

export const sb = lib.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'qlhs-auth' },
});

/** Đổi lỗi của Supabase/Postgres sang câu tiếng Việt dễ hiểu. */
export function friendly(err) {
  if (!err) return new Error('Có lỗi xảy ra.');
  const msg = String(err.message || err);
  const code = err.code || '';
  let text;
  if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg)) text = 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';
  else if (code === 'invalid_credentials' || /Invalid login credentials/i.test(msg)) text = 'Email / tên đăng nhập hoặc mật khẩu không đúng.';
  else if (code === 'user_banned' || /banned/i.test(msg)) text = 'Tài khoản đã bị khoá. Liên hệ Hiệu trưởng.';
  else if (code === 'same_password' || /should be different/i.test(msg)) text = 'Mật khẩu mới phải khác mật khẩu cũ.';
  else if (code === 'weak_password' || /Password should/i.test(msg)) text = 'Mật khẩu mới quá yếu. Hãy dùng ít nhất ' + CONFIG.minPasswordLength + ' ký tự, có cả chữ và số.';
  else if (code === 'PGRST301' || /JWT expired|session.*(missing|not found)/i.test(msg)) text = 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
  else if (code === '42501' || /row-level security|permission denied/i.test(msg)) text = 'Bạn không có quyền thực hiện thao tác này.';
  else if (code === '23505') text = 'Dữ liệu này đã tồn tại.';
  else if (code === '23503') text = 'Dữ liệu đang được dùng ở nơi khác, không xoá/sửa được.';
  else if (code === 'P0001') text = msg;                // lỗi do trigger/hàm trong database tự viết (đã là tiếng Việt)
  else text = msg;
  const e = new Error(text);
  e.code = code;
  e.cause = err;
  return e;
}

/** Chờ 1 truy vấn Supabase: trả về data, hoặc ném lỗi tiếng Việt. */
export async function q(query) {
  const { data, error } = await query;
  if (error) throw friendly(error);
  return data;
}

/** Gọi hàm (RPC) trong database. */
export const rpc = (fn, args = {}) => q(sb.rpc(fn, args));

/**
 * Đọc HẾT các dòng của 1 truy vấn (Supabase trả tối đa 1000 dòng mỗi lần).
 * `make` là hàm tạo truy vấn mới mỗi lần gọi, PHẢI có .order(...) để chia trang ổn định.
 *   all(() => sb.from('violations').select('*').order('id'))
 */
export async function all(make, size = 1000) {
  const out = [];
  for (let from = 0; ; from += size) {
    const rows = await q(make().range(from, from + size - 1));
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

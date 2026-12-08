/* Đăng nhập, đăng xuất, đổi mật khẩu, nạp phiên làm việc (quyền, lớp, cấu hình). */
import { sb, q, rpc, friendly } from '../data/backend.js';
import { session, clearSession } from '../core/session.js';
import { byClass, loginEmail } from '../core/utils.js';
import { CONFIG } from '../config.js';

const STAFF_COLS = 'id,user_id,full_name,email,staff_type,role,position,active,must_change_password';

/** Nạp hồ sơ, năm học, cấu hình, phân công, lớp và danh bạ của người đang đăng nhập. */
async function loadSession(userId) {
  // Mọi truy vấn chạy song song trong 1 vòng (mỗi vòng gọi máy chủ mất ~200 ms)
  const [me, year, settings, asg, directory, classes] = await Promise.all([
    q(sb.from('staff').select(STAFF_COLS).eq('user_id', userId).maybeSingle()),
    q(sb.from('school_years').select('id,name,start_date,end_date').eq('is_current', true).maybeSingle()),
    q(sb.from('settings').select('key,value')),
    q(sb.from('assignments').select('class_id,area_code,level,staff!assignments_staff_id_fkey!inner(user_id)').eq('staff.user_id', userId)),
    q(sb.from('staff_directory').select('id,full_name,staff_type,role')),
    // RLS đã lọc: giáo viên chỉ nhận về các lớp mình được phân công
    q(sb.from('classes').select('id,name,grade,level,homeroom_staff_id,school_years!inner(is_current)').eq('school_years.is_current', true)),
  ]);
  if (!me) throw Object.assign(new Error('Tài khoản chưa được gắn với hồ sơ cán bộ. Liên hệ Hiệu trưởng.'), { fatal: true });
  if (!me.active) throw Object.assign(new Error('Tài khoản đã bị khoá. Liên hệ Hiệu trưởng.'), { fatal: true });
  if (!year) throw new Error('Chưa có năm học hiện tại. Hiệu trưởng cần đặt năm học trong database.');
  const assignments = me.role === 'principal' ? [] : asg.map(({ staff, ...a }) => a);

  Object.assign(session, {
    user: me, year, assignments,
    settings: Object.fromEntries(settings.map(r => [r.key, r.value])),
    classes: classes.map(({ school_years, ...c }) => c).sort(byClass),
    directory: Object.fromEntries(directory.map(s => [s.id, s])),
  });
}

/** Khôi phục phiên đã đăng nhập trước đó (khi tải lại trang). */
export async function restore() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return null;
  try {
    await loadSession(data.session.user.id);
  } catch (e) {
    if (e.fatal) await logout();
    throw e;
  }
  return session.user;
}

/** Nạp lại quyền và lớp (sau khi Hiệu trưởng đổi phân công). */
export async function reload() {
  if (session.user) await loadSession(session.user.user_id);
}

export async function login(email, password) {
  // không có @ → đăng nhập bằng tên (VD bảo vệ gõ "Lê Văn Khôi" hoặc "levankhoi")
  const { data, error } = await sb.auth.signInWithPassword({ email: loginEmail(email), password });
  if (error) throw friendly(error);
  try {
    await loadSession(data.user.id);
  } catch (e) {
    await logout();
    throw e;
  }
  return session.user;
}

export async function logout() {
  clearSession();
  // scope 'local': chỉ đăng xuất trên máy này, không đá các thiết bị khác của cùng người dùng
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
}

/** Gọi `cb` khi phiên bị mất ngoài ý muốn (hết hạn, bị khoá, đăng xuất ở tab khác). */
export function onSignedOut(cb) {
  sb.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT' && session.user) { clearSession(); cb(); }
  });
}

/** Đổi mật khẩu. current = null khi đổi bắt buộc ở lần đăng nhập đầu. */
export async function changePassword(current, next) {
  next = String(next || '');
  if (next.length < CONFIG.minPasswordLength) throw new Error('Mật khẩu mới phải có ít nhất ' + CONFIG.minPasswordLength + ' ký tự.');
  if (current !== null) {
    if (next === current) throw new Error('Mật khẩu mới phải khác mật khẩu cũ.');
    const { error } = await sb.auth.signInWithPassword({ email: session.user.email, password: current });
    if (error) throw new Error(/Invalid login/i.test(error.message) ? 'Mật khẩu hiện tại không đúng.' : friendly(error).message);
  }
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) throw friendly(error);
  await rpc('mark_password_changed');
  session.user.must_change_password = false;
}

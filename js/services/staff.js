/*
 * Cán bộ, tài khoản và phân công (chỉ Hiệu trưởng).
 * Tạo tài khoản / đổi email đăng nhập / đặt lại mật khẩu / khoá đi qua Edge Function
 * "admin-users" (cần khoá secret, chỉ có trên máy chủ Supabase, không bao giờ ở trình duyệt).
 */
import { sb, q, friendly } from '../data/backend.js';
import { session, guardPrincipal } from '../core/session.js';
import { byName } from '../core/utils.js';

export const STAFF_TYPE = { giao_vien: 'Giáo viên', can_bo_quan_ly: 'Cán bộ quản lý' };
export const LEVELS = { view: 'Xem', edit: 'Sửa' };

const COLS = 'id,user_id,full_name,email,phone,staff_type,role,position,subjects,active,must_change_password';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkEmail(email) {
  email = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error('Email không hợp lệ.');
  return email;
}

/** Gọi Edge Function admin-users. */
async function adminCall(action, body) {
  const { data, error } = await sb.functions.invoke('admin-users', { body: { action, ...body } });
  if (!error) return data;
  let msg = '';
  const res = error.context;
  if (res && typeof res.json === 'function') {
    if (res.status === 404) msg = 'Chưa cài chức năng quản lý tài khoản trên máy chủ (Edge Function “admin-users”).';
    else { try { msg = (await res.json()).error || ''; } catch { /* không phải JSON */ } }
  }
  if (!msg && error.name === 'FunctionsFetchError') msg = 'Không gọi được chức năng quản lý tài khoản. Kiểm tra mạng, hoặc Edge Function “admin-users” chưa được cài.';
  throw new Error(msg || friendly(error).message);
}

const getStaff = id => q(sb.from('staff').select(COLS).eq('id', id).single());

export async function listStaff() {
  guardPrincipal();
  return (await q(sb.from('staff').select(COLS))).sort(byName);
}

/** Thêm cán bộ mới kèm tài khoản. Trả về { staff, password } (mật khẩu chỉ hiện 1 lần). */
export async function createStaff({ full_name, email, staff_type }) {
  guardPrincipal();
  full_name = String(full_name || '').trim().replace(/\s+/g, ' ');
  if (!full_name) throw new Error('Hãy nhập họ tên.');
  if (!STAFF_TYPE[staff_type]) throw new Error('Hãy chọn loại cán bộ.');
  email = checkEmail(email);
  const { data: staff, error } = await sb.from('staff').insert({ full_name, email, staff_type, role: 'teacher' }).select(COLS).single();
  if (error?.code === '23505') throw new Error('Email này đã được dùng cho người khác.');
  if (error) throw friendly(error);
  session.directory[staff.id] = { id: staff.id, full_name, staff_type, role: 'teacher' };
  try {
    return { staff, password: await createAccount(staff.id) };
  } catch (e) {
    throw new Error('Đã thêm hồ sơ ' + full_name + ' nhưng chưa tạo được tài khoản: ' + e.message + ' Bấm “Tạo tài khoản” để thử lại.');
  }
}

/** Tạo tài khoản đăng nhập cho người đã có hồ sơ. Trả về mật khẩu mặc định. */
export async function createAccount(id) {
  guardPrincipal();
  return (await adminCall('create_account', { staff_id: id })).password;
}

export async function updateEmail(id, email) {
  guardPrincipal();
  email = checkEmail(email);
  const s = await getStaff(id);
  if (s.user_id) { await adminCall('update_email', { staff_id: id, email }); return; }
  const { error } = await sb.from('staff').update({ email }).eq('id', id);   // chưa có tài khoản: chỉ sửa hồ sơ
  if (error?.code === '23505') throw new Error('Email này đã được dùng cho người khác.');
  if (error) throw friendly(error);
}

/** Sửa số điện thoại (để trống = xoá). Chỉ chữ số, cho phép khoảng trắng / dấu chấm; lưu dạng liền: 0939374545. */
export async function updatePhone(id, phone) {
  guardPrincipal();
  const v = String(phone || '').replace(/[\s.\-]/g, '');
  if (v && !/^\+?\d{8,12}$/.test(v)) throw new Error('Số điện thoại không hợp lệ (8–12 chữ số).');
  await q(sb.from('staff').update({ phone: v || null }).eq('id', id));
}

export async function resetPassword(id) {
  guardPrincipal();
  return (await adminCall('reset_password', { staff_id: id })).password;
}

export async function setActive(id, active) {
  guardPrincipal();
  if (id === session.user.id) throw new Error('Không thể tự khoá tài khoản của mình.');
  const s = await getStaff(id);
  if (s.user_id) await adminCall('set_active', { staff_id: id, active: !!active });
  else await q(sb.from('staff').update({ active: !!active }).eq('id', id));
}

/* ---------- phân công ---------- */
export async function listAssignments(staffId) {
  guardPrincipal();
  return q(sb.from('assignments').select('id,staff_id,class_id,area_code,level').eq('staff_id', staffId));
}

/** level: 'view' | 'edit' | '' (bỏ phân công). */
export async function setAssignment(staffId, classId, area, level) {
  guardPrincipal();
  const match = query => query.eq('staff_id', staffId).eq('class_id', classId).eq('area_code', area);
  if (!level) { await q(match(sb.from('assignments').delete())); return; }
  if (!LEVELS[level]) throw new Error('Mức quyền không hợp lệ.');
  await q(sb.from('assignments').upsert({ staff_id: staffId, class_id: classId, area_code: area, level },
    { onConflict: 'staff_id,class_id,area_code' }));
}

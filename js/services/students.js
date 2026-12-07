/* Học sinh: danh sách theo lớp, thêm/sửa/chuyển lớp/cho nghỉ (Hiệu trưởng). */
import { sb, q, rpc, friendly } from '../data/backend.js';
import { session, isPrincipal, canSeeClass, guardPrincipal } from '../core/session.js';
import { byName } from '../core/utils.js';

export const STUDENT_STATUS = {
  dang_hoc: ['Đang học', 'ok'],
  da_nghi: ['Đã nghỉ học', 'm'],
  chuyen_truong: ['Chuyển trường', 'm'],
};

const COLS = 'ma_hs,full_name,gender,ethnicity,card_version,status';

/**
 * Học sinh của 1 lớp (năm học hiện tại), sắp theo tên.
 * Hiệu trưởng + includeInactive: lấy cả học sinh đã nghỉ / chuyển trường (hàm admin_students).
 */
export async function listByClass(classId, { includeInactive = false } = {}) {
  if (!canSeeClass(classId)) throw new Error('Bạn không được phân công lớp này.');
  let rows;
  if (isPrincipal() && includeInactive) {
    rows = await rpc('admin_students', { p_class: classId });
  } else {
    const data = await q(sb.from('enrollments').select('students!inner(' + COLS + ')')
      .eq('class_id', classId).eq('school_year_id', session.year.id));
    rows = data.map(e => e.students);
  }
  return rows.filter(s => includeInactive || s.status === 'dang_hoc').sort(byName);
}

export async function addStudent({ ma_hs, full_name, gender, ethnicity, class_id }) {
  guardPrincipal();
  ma_hs = String(ma_hs || '').trim();
  full_name = String(full_name || '').trim().replace(/\s+/g, ' ');
  if (!/^[0-9A-Za-z-]+$/.test(ma_hs)) throw new Error('Mã HS chỉ gồm chữ số/chữ cái, không có khoảng trắng.');
  if (!full_name) throw new Error('Hãy nhập họ tên học sinh.');
  if (!class_id) throw new Error('Hãy chọn lớp.');
  const { error } = await sb.from('students').insert({
    ma_hs, full_name, gender: gender || null, ethnicity: ethnicity || null,
  });
  if (error?.code === '23505') throw new Error('Mã HS ' + ma_hs + ' đã tồn tại.');
  if (error) throw friendly(error);
  await q(sb.from('enrollments').insert({ ma_hs, class_id, school_year_id: session.year.id }));
}

export async function updateStudent(ma_hs, patch) {
  guardPrincipal();
  const allowed = ['full_name', 'gender', 'ethnicity'];
  const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k)));
  await q(sb.from('students').update(clean).eq('ma_hs', ma_hs));
}

/** Chuyển lớp trong năm học hiện tại. Dữ liệu cũ vẫn tính cho lớp cũ (đã lưu class_id lúc ghi). */
export async function moveClass(ma_hs, class_id) {
  guardPrincipal();
  const rows = await q(sb.from('enrollments').update({ class_id })
    .eq('ma_hs', ma_hs).eq('school_year_id', session.year.id).select('id'));
  if (!rows.length) await q(sb.from('enrollments').insert({ ma_hs, class_id, school_year_id: session.year.id }));
}

export async function setStatus(ma_hs, status) {
  guardPrincipal();
  if (!STUDENT_STATUS[status]) throw new Error('Trạng thái không hợp lệ.');
  await q(sb.from('students').update({ status }).eq('ma_hs', ma_hs));
}

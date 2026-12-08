/*
 * Lớp trưởng: tài khoản của 1 học sinh, chỉ có quyền điểm danh lớp mình (chỉ Hiệu trưởng / Phó hiệu trưởng quản lý).
 * Lớp trưởng nằm trong bảng staff (staff_type = 'lop_truong', ma_hs = học sinh), quyền là 1 dòng assignments.
 * Database tự chặn: lớp trưởng không nhận được lĩnh vực khác, lớp khác, và không báo "không điểm danh" được (009).
 */
import { sb, q, all, friendly } from '../data/backend.js';
import { session, guardPrincipal } from '../core/session.js';
import { byName } from '../core/utils.js';
import { createAccount } from './staff.js';

const COLS = 'id,user_id,full_name,email,ma_hs,active,must_change_password';

/** Email mặc định khi chưa có email thật: loptruong.6a1@demo.local */
export const demoEmail = className => 'loptruong.' + className.toLowerCase().replace(/[^a-z0-9]+/g, '') + '@demo.local';

/**
 * Mỗi lớp 1 dòng: { cls, students (đang học, theo tên), monitor | null, canAttend }.
 * 3 truy vấn chạy song song.
 */
export async function overview() {
  guardPrincipal();
  const [monitors, rights, enrolled] = await Promise.all([
    q(sb.from('staff').select(COLS).eq('staff_type', 'lop_truong')),
    q(sb.from('assignments').select('staff_id,class_id,staff!assignments_staff_id_fkey!inner(staff_type)')
      .eq('staff.staff_type', 'lop_truong').eq('area_code', 'diem_danh')),
    all(() => sb.from('enrollments').select('class_id,students!inner(ma_hs,full_name,status)')
      .eq('school_year_id', session.year.id).eq('students.status', 'dang_hoc').order('id')),
  ]);
  const byClassId = {}, classOf = {};
  for (const e of enrolled) {
    (byClassId[e.class_id] ||= []).push(e.students);
    classOf[e.students.ma_hs] = e.class_id;
  }
  const has = new Set(rights.map(r => r.staff_id + '|' + r.class_id));
  return session.classes.map(cls => {
    const monitor = monitors.find(m => classOf[m.ma_hs] === cls.id) || null;
    return {
      cls, monitor,
      students: (byClassId[cls.id] || []).sort(byName),
      canAttend: !!monitor && has.has(monitor.id + '|' + cls.id),
    };
  });
}

/**
 * Chọn học sinh làm lớp trưởng của lớp.
 * - Lớp đã có lớp trưởng: đổi sang em mới, GIỮ tài khoản (email, mật khẩu) → nên đặt lại mật khẩu rồi giao cho em mới.
 * - Lớp chưa có: tạo hồ sơ + quyền điểm danh + tài khoản (email demo, sửa sau). Trả về { password? , warn? }.
 */
export async function setMonitor(row, ma_hs) {
  guardPrincipal();
  const st = row.students.find(s => s.ma_hs === ma_hs);
  if (!st) throw new Error('Học sinh không thuộc lớp ' + row.cls.name + '.');
  const taken = (await q(sb.from('staff').select('id').eq('ma_hs', ma_hs).neq('id', row.monitor?.id || '00000000-0000-0000-0000-000000000000')));
  if (taken.length) throw new Error(st.full_name + ' đã có tài khoản lớp trưởng.');

  if (row.monitor) {
    await q(sb.from('staff').update({ ma_hs, full_name: st.full_name }).eq('id', row.monitor.id));
    session.directory[row.monitor.id] = { ...session.directory[row.monitor.id], full_name: st.full_name };
    return {};
  }

  const { data: staff, error } = await sb.from('staff').insert({
    full_name: st.full_name, email: demoEmail(row.cls.name), staff_type: 'lop_truong', role: 'teacher',
    ma_hs, position: 'Lớp trưởng ' + row.cls.name,
  }).select(COLS).single();
  if (error?.code === '23505') throw new Error('Email ' + demoEmail(row.cls.name) + ' đã được dùng. Đổi email của tài khoản cũ trước.');
  if (error) throw friendly(error);
  session.directory[staff.id] = { id: staff.id, full_name: st.full_name, staff_type: 'lop_truong', role: 'teacher' };
  await setAttendRight(staff.id, row.cls.id, true);
  try {
    return { password: await createAccount(staff.id) };
  } catch (e) {
    return { warn: 'Đã lưu lớp trưởng ' + st.full_name + ' và quyền điểm danh, nhưng chưa tạo được tài khoản: ' + e.message };
  }
}

/** Bật / tắt quyền điểm danh của lớp trưởng (tài khoản vẫn giữ). */
export async function setAttendRight(staffId, classId, on) {
  guardPrincipal();
  const match = query => query.eq('staff_id', staffId).eq('class_id', classId).eq('area_code', 'diem_danh');
  if (!on) { await q(match(sb.from('assignments').delete())); return; }
  await q(sb.from('assignments').upsert({ staff_id: staffId, class_id: classId, area_code: 'diem_danh', level: 'edit' },
    { onConflict: 'staff_id,class_id,area_code' }));
}

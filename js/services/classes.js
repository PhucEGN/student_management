/* Lớp học và GVCN. */
import { sb, q, rpc, all } from '../data/backend.js';
import { session, guardPrincipal, staffName } from '../core/session.js';
import { byClass } from '../core/utils.js';

/** Tất cả lớp của năm học hiện tại, kèm tên GVCN và sĩ số (dùng cho trang Hiệu trưởng). */
export async function listClassesDetailed() {
  const [classes, enrolled] = await Promise.all([
    q(sb.from('classes').select('id,name,grade,level,homeroom_staff_id').eq('school_year_id', session.year.id)),
    all(() => sb.from('enrollments').select('class_id,students!inner(status)')
      .eq('school_year_id', session.year.id).eq('students.status', 'dang_hoc').order('id')),
  ]);
  const size = {};
  for (const e of enrolled) size[e.class_id] = (size[e.class_id] || 0) + 1;
  return classes.sort(byClass).map(c => ({ ...c, homeroom_name: staffName(c.homeroom_staff_id), size: size[c.id] || 0 }));
}

/**
 * Đổi GVCN: cập nhật GVCN của lớp VÀ chuyển toàn bộ quyền của GVCN cũ
 * ở lớp đó sang GVCN mới. Lớp chưa có GVCN thì cấp quyền mặc định.
 * (Làm trong 1 giao dịch ở database: hàm set_homeroom.)
 */
export async function setHomeroom(classId, staffId) {
  guardPrincipal();
  await rpc('set_homeroom', { p_class: classId, p_staff: staffId || null });
  const c = session.classes.find(x => x.id === classId);
  if (c) c.homeroom_staff_id = staffId || null;
}

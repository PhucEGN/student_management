/**
 * Phiên đăng nhập hiện tại + kiểm tra quyền phía giao diện.
 *
 * Quyền thật sự được kiểm tra ở database (RLS, hàm can()). Ở đây chỉ dùng để
 * dựng menu, ẩn nút và báo lỗi dễ hiểu trước khi gửi lên máy chủ.
 */
import { todayVN, dmy } from './utils.js';

export const session = {
  user: null,        // hồ sơ staff đang đăng nhập
  assignments: [],   // [{class_id, area_code, level}]
  classes: [],       // các lớp người dùng được thấy (Hiệu trưởng: tất cả)
  settings: {},      // cấu hình (buổi, bữa, ngưỡng phép...)
  year: null,        // năm học hiện tại
  directory: {},     // { staff_id: {full_name, staff_type, role} } — tên cán bộ để hiển thị
};

export function clearSession() {
  Object.assign(session, { user: null, assignments: [], classes: [], settings: {}, year: null, directory: {} });
}

/** Tên cán bộ theo id (người ghi biên bản, GVCN...). */
export const staffName = id => (id && session.directory[id]?.full_name) || '';

export const AREAS = {
  diem_danh:  'Điểm danh',
  phieu_phep: 'Phiếu phép',
  the_qr:     'Thẻ QR',
  gio_an:     'Giờ ăn',
  vi_pham:    'Vi phạm',
  ve_nha:     'Về nhà',
};

export const isPrincipal = () => session.user?.role === 'principal';

/** Tài khoản lớp trưởng (học sinh): chỉ có trang Điểm danh của lớp mình. */
export const isMonitor = () => session.user?.staff_type === 'lop_truong';

/** Tài khoản bảo vệ: chỉ có trang quét thẻ ra vào cổng (toàn trường, không phân công lớp). */
export const isGuard = () => session.user?.staff_type === 'bao_ve';

/** Tên loại tài khoản để hiển thị. */
export const STAFF_TYPE_NAME = { giao_vien: 'Giáo viên', can_bo_quan_ly: 'Cán bộ quản lý', lop_truong: 'Lớp trưởng (học sinh)', bao_ve: 'Bảo vệ' };

/**
 * Chức danh của tài khoản Ban giám hiệu. Phó hiệu trưởng dùng chung role 'principal'
 * (cùng mọi quyền), chỉ khác tên: nhận ra qua cột position.
 */
export const principalTitle = (s = session.user) =>
  /^\s*phó\s+hiệu\s+trưởng/i.test(s?.position || '') ? 'Phó hiệu trưởng' : 'Hiệu trưởng';

/** Có quyền lĩnh vực `area` ở lớp `classId` không? edit=true: cần quyền sửa. */
export function can(area, classId, edit = false) {
  if (!session.user) return false;
  if (isPrincipal()) return true;
  return session.assignments.some(a =>
    a.class_id === classId && a.area_code === area && (!edit || a.level === 'edit'));
}

/** Có bất kỳ lĩnh vực nào ở lớp này không (để được xem danh sách học sinh). */
export const canSeeClass = classId => isPrincipal() || session.assignments.some(a => a.class_id === classId);

export function guard(area, classId, edit = true) {
  if (!can(area, classId, edit)) throw new Error('Bạn không có quyền thực hiện thao tác này.');
}
export function guardPrincipal() {
  if (!isPrincipal()) throw new Error('Chỉ Hiệu trưởng được thực hiện thao tác này.');
}
/** Khoá cuối ngày: chỉ sửa dữ liệu của hôm nay, trừ Hiệu trưởng. */
export function guardDay(date) {
  if (date !== todayVN() && !isPrincipal()) {
    throw new Error('Dữ liệu ngày ' + dmy(date) + ' đã khoá. Liên hệ Hiệu trưởng nếu cần sửa.');
  }
}

export const sessionName = code => (session.settings.attendance_sessions || []).find(s => s.code === code)?.name || code;
export const mealName = code => (session.settings.meals || []).find(m => m.code === code)?.name || code;

/*
 * Nhật ký thay đổi dữ liệu (chỉ Hiệu trưởng).
 * Database tự ghi bằng trigger (002 + 006): không ai sửa hay xoá được nhật ký, kể cả Hiệu trưởng.
 * Hàm audit_feed trả kèm tên người làm, lớp, học sinh; ở đây chỉ đổi thành câu tiếng Việt dễ đọc.
 */
import { rpc } from '../data/backend.js';
import { session, guardPrincipal, staffName, AREAS, sessionName, mealName } from '../core/session.js';
import { dmy, ddmm, hm, dateOf, addDays } from '../core/utils.js';
import { listTypes } from './violations.js';
import { LEAVE_STATUS } from './leaves.js';
import { STUDENT_STATUS } from './students.js';
import { SESSION_STATUS } from './attendance.js';

/** Nhóm hiển thị trong bộ lọc → các bảng trong database. */
export const AUDIT_GROUPS = {
  leave:      { name: 'Phiếu phép',             tables: ['leave_requests'] },
  violation:  { name: 'Vi phạm',                tables: ['violations'] },
  attendance: { name: 'Điểm danh',              tables: ['attendance_sessions', 'attendance_records'] },
  meal:       { name: 'Giờ ăn',                 tables: ['meal_sessions', 'meal_logs'] },
  home:       { name: 'Về nhà & ra vào cổng',   tables: ['home_visits', 'gate_trips'] },
  student:    { name: 'Học sinh & lớp',         tables: ['students', 'enrollments', 'classes'] },
  staff:      { name: 'Tài khoản & phân công',  tables: ['staff', 'assignments'] },
  config:     { name: 'Danh mục & cấu hình',    tables: ['violation_types', 'calendar_off', 'settings', 'school_years'] },
};
const GROUP_OF = Object.fromEntries(Object.entries(AUDIT_GROUPS).flatMap(([g, v]) => v.tables.map(t => [t, g])));

export const PAGE = 100;

let typeNames = null;
async function lookups() {
  if (!typeNames) typeNames = Object.fromEntries((await listTypes({ all: true })).map(t => [t.id, t.name]));
  return { typeNames };
}

/**
 * Đọc nhật ký. f = { from, to, actor, group, classId }. before: id nhỏ nhất của trang trước (tải thêm).
 * Trả về các dòng đã kèm { text, details, group }.
 */
export async function feed(f, { before = null, limit = PAGE } = {}) {
  guardPrincipal();
  const [rows, lk] = await Promise.all([
    rpc('audit_feed', {
      p_from: f.from, p_to: f.to, p_actor: f.actor || null, p_tables: f.group ? AUDIT_GROUPS[f.group].tables : null,
      p_class: f.classId || null, p_before: before, p_limit: limit,
    }),
    lookups(),
  ]);
  return rows.map(r => ({ ...r, group: GROUP_OF[r.table_name] || 'config', ...describe(r, lk) }));
}

/* ---------- đổi 1 dòng nhật ký thành câu ---------- */
const ATT = { present: 'Có mặt', excused: 'Vắng có phép', unexcused: 'Vắng không phép' };
const className = id => session.classes.find(c => c.id === id)?.name || '';
const label = (map, k) => (Array.isArray(map[k]) ? map[k][0] : map[k]) || k || '—';

function describe(r, { typeNames }) {
  const o = r.old_data || {}, n = r.new_data || {}, d = r.action === 'delete' ? o : n;
  const who = r.student_name ? r.student_name + (r.class_name ? ' (' + r.class_name + ')' : '') : '';
  const when = r.ctx_date ? (r.ctx_slot ? slotName(r.table_name, r.ctx_slot) + ' ' : '') + dmy(r.ctx_date) : '';
  const changed = k => r.action === 'update' && JSON.stringify(o[k]) !== JSON.stringify(n[k]);
  let text;

  switch (r.table_name) {
    case 'leave_requests': {
      const no = 'phiếu phép #' + (d.no ?? '');
      const span = d.from_date ? ' (' + dmy(d.from_date) + (d.to_date !== d.from_date ? ' – ' + dmy(d.to_date) : '') + ')' : '';
      if (r.action === 'insert') text = 'Lập ' + no + ' cho ' + who + span + ': ' + (d.reason || '') + ' · ' + label(LEAVE_STATUS, d.status);
      else if (r.action === 'delete') text = 'Xoá ' + no + ' của ' + who + span;
      else if (changed('status')) {
        text = ({ approved: 'Duyệt ', rejected: 'Từ chối ', cancelled: 'Huỷ ', pending: 'Chuyển về chờ duyệt ' }[n.status] || 'Đổi trạng thái ') + no + ' của ' + who + span;
      } else text = 'Sửa ' + no + ' của ' + who + span;
      break;
    }
    case 'violations': {
      const what = '“' + (typeNames[d.type_id] || 'vi phạm') + '”';
      if (r.action === 'insert') text = 'Ghi vi phạm ' + what + ' cho ' + who;
      else if (r.action === 'delete') text = 'Xoá biên bản vi phạm ' + what + ' của ' + who + (d.date ? ' (ngày ' + dmy(d.date) + ')' : '');
      else text = 'Sửa biên bản vi phạm ' + what + ' của ' + who;
      break;
    }
    case 'attendance_records': {
      if (r.action === 'insert') text = 'Điểm danh ' + who + ': ' + label(ATT, n.status) + ' · ' + when;
      else if (r.action === 'delete') text = 'Bỏ điểm danh ' + who + ' (đang là ' + label(ATT, o.status).toLowerCase() + ') · ' + when;
      else text = 'Đổi điểm danh ' + who + ': ' + label(ATT, o.status) + ' → ' + label(ATT, n.status) + ' · ' + when;
      break;
    }
    case 'attendance_sessions': {
      const where = 'lớp ' + r.class_name + ', ' + when;
      if (r.action === 'delete') text = 'Xoá buổi điểm danh ' + where;
      else if (n.status === 'khong_diem_danh' && o.status !== 'khong_diem_danh') text = 'Báo không điểm danh ' + where + ': ' + (n.skip_reason || '');
      else if (o.status === 'khong_diem_danh' && n.status !== 'khong_diem_danh') text = 'Bỏ báo không điểm danh ' + where;
      else if (o.status === 'da_gui' && n.status === 'dang_lam') text = 'Mở lại báo cáo điểm danh đã gửi ' + where;
      else if (n.status === 'da_gui') text = 'Gửi báo cáo điểm danh ' + where;
      else text = (r.action === 'insert' ? 'Mở buổi điểm danh ' : 'Sửa buổi điểm danh ') + where + ' · ' + label(SESSION_STATUS, n.status);
      break;
    }
    case 'meal_logs': {
      if (r.action === 'insert') text = (n.skipped ? 'Báo cắt cơm ' : 'Ghi vào ăn ') + who + ' · ' + when;
      else if (r.action === 'delete') text = (o.skipped ? 'Bỏ báo cắt cơm ' : 'Huỷ lượt vào ăn của ') + who + ' · ' + when;
      else text = 'Sửa giờ ăn của ' + who + ' · ' + when;
      break;
    }
    case 'meal_sessions': {
      const where = 'lớp ' + r.class_name + ', ' + when;
      if (changed('closed')) text = (n.closed ? 'Chốt ' : 'Mở lại bữa đã chốt: ') + where;
      else text = (r.action === 'insert' ? 'Mở ' : r.action === 'delete' ? 'Xoá ' : 'Sửa ') + where;
      break;
    }
    case 'home_visits': {
      const wk = d.weekend ? ' cuối tuần ' + ddmm(d.weekend) + '–' + ddmm(addDays(d.weekend, 1)) : '';
      if (r.action === 'insert') text = 'Xác nhận về nhà: ' + who + wk;
      else if (r.action === 'delete') text = 'Bỏ xác nhận về nhà: ' + who + wk;
      else text = 'Sửa đăng ký về nhà của ' + who + wk;
      break;
    }
    case 'gate_trips': {
      const at = d.out_at ? ' (ra cổng ' + hm(d.out_at) + ' ' + dmy(dateOf(d.out_at)) + ')' : '';
      if (r.action === 'delete') text = 'Huỷ lượt ra cổng của ' + who + at;
      else if (o.in_at && !n.in_at) text = 'Huỷ lượt trở lại trường của ' + who + at;
      else text = 'Sửa lượt ra vào cổng của ' + who + at;
      break;
    }
    case 'students': {
      const name = d.full_name + ' (mã ' + d.ma_hs + ')';
      if (r.action === 'insert') text = 'Thêm học sinh ' + name;
      else if (r.action === 'delete') text = 'Xoá học sinh ' + name;
      else if (changed('status')) text = 'Đổi trạng thái học sinh ' + name + ': ' + label(STUDENT_STATUS, o.status) + ' → ' + label(STUDENT_STATUS, n.status);
      else if (changed('card_version')) text = 'Cấp lại thẻ QR cho ' + name + ' (thẻ lần ' + n.card_version + ')';
      else text = 'Sửa thông tin học sinh ' + name;
      break;
    }
    case 'enrollments': {
      if (r.action === 'update' && changed('class_id')) text = 'Chuyển lớp ' + (r.student_name || d.ma_hs) + ': ' + className(o.class_id) + ' → ' + className(n.class_id);
      else text = (r.action === 'insert' ? 'Xếp ' : r.action === 'delete' ? 'Bỏ xếp ' : 'Sửa xếp lớp ') + (r.student_name || d.ma_hs) + ' vào lớp ' + className(d.class_id);
      break;
    }
    case 'classes': {
      if (changed('homeroom_staff_id')) text = 'Đổi GVCN lớp ' + d.name + ': ' + (staffName(o.homeroom_staff_id) || 'chưa có') + ' → ' + (staffName(n.homeroom_staff_id) || 'chưa có');
      else text = (r.action === 'insert' ? 'Thêm lớp ' : r.action === 'delete' ? 'Xoá lớp ' : 'Sửa lớp ') + d.name;
      break;
    }
    case 'assignments': {
      const what = (AREAS[d.area_code] || d.area_code) + ' lớp ' + className(d.class_id) + ' của ' + staffName(d.staff_id);
      if (r.action === 'delete') text = 'Bỏ quyền ' + what;
      else if (r.action === 'insert') text = 'Cấp quyền ' + (n.level === 'edit' ? 'sửa' : 'xem') + ' ' + what;
      else text = 'Đổi quyền ' + what + ': ' + (o.level === 'edit' ? 'sửa' : 'xem') + ' → ' + (n.level === 'edit' ? 'sửa' : 'xem');
      break;
    }
    case 'staff': {
      if (r.action === 'insert') text = 'Thêm cán bộ ' + d.full_name + ' (' + d.email + ')';
      else if (r.action === 'delete') text = 'Xoá cán bộ ' + d.full_name;
      else if (changed('active')) text = (n.active ? 'Mở khoá tài khoản ' : 'Khoá tài khoản ') + d.full_name;
      else if (changed('email')) text = 'Đổi email ' + d.full_name + ': ' + o.email + ' → ' + n.email;
      else if (changed('user_id') && n.user_id) text = 'Tạo tài khoản đăng nhập cho ' + d.full_name;
      else if (changed('must_change_password') && n.must_change_password) text = 'Đặt lại mật khẩu cho ' + d.full_name;
      else if (changed('must_change_password')) text = d.full_name + ' đổi mật khẩu lần đầu';
      else text = 'Sửa hồ sơ cán bộ ' + d.full_name;
      break;
    }
    case 'violation_types':
      text = (r.action === 'insert' ? 'Thêm loại lỗi ' : r.action === 'delete' ? 'Xoá loại lỗi ' : changed('active') ? (n.active ? 'Dùng lại loại lỗi ' : 'Ngừng dùng loại lỗi ') : 'Sửa loại lỗi ') +
        '“' + d.name + '”' + (changed('name') ? ' (tên cũ: “' + o.name + '”)' : '');
      break;
    case 'calendar_off':
      text = (r.action === 'delete' ? 'Xoá lịch nghỉ ' : r.action === 'insert' ? 'Thêm lịch nghỉ ' : 'Sửa lịch nghỉ ') +
        (d.session ? sessionName(d.session) + ' ' : 'cả ngày ') + dmy(d.date) + ' · ' + (d.class_id ? 'lớp ' + className(d.class_id) : 'toàn trường') + ': ' + d.reason;
      break;
    case 'settings':
      text = 'Đổi cấu hình “' + (SETTING_NAMES[d.key] || d.key) + '”';
      break;
    default:
      text = ({ insert: 'Thêm', update: 'Sửa', delete: 'Xoá' }[r.action] || r.action) + ' ' + r.table_name;
  }
  return { text, details: diff(r, typeNames) };
}

const slotName = (table, code) => (table.startsWith('meal') ? mealName(code) : 'buổi ' + sessionName(code).toLowerCase());

const SETTING_NAMES = {
  school_name: 'Tên trường', attendance_sessions: 'Các buổi điểm danh', meals: 'Các bữa ăn',
  meal_max_minutes: 'Thời gian ăn tối đa', leave_auto_approve_days: 'Số ngày phép tự duyệt',
};

/* ---------- chi tiết: các trường thay đổi (trước → sau) ---------- */
const FIELD = {
  status: 'Trạng thái', reason: 'Lý do', from_date: 'Từ ngày', to_date: 'Đến ngày', note: 'Ghi chú', type_id: 'Loại lỗi',
  class_id: 'Lớp', ma_hs: 'Mã HS', full_name: 'Họ tên', gender: 'Giới tính', ethnicity: 'Dân tộc', email: 'Email',
  phone: 'SĐT', active: 'Đang hoạt động', level: 'Mức quyền', area_code: 'Lĩnh vực', staff_id: 'Cán bộ', homeroom_staff_id: 'GVCN',
  skip_reason: 'Lý do không điểm danh', closed: 'Đã chốt', in_at: 'Giờ vào', out_at: 'Giờ ra', skipped: 'Cắt cơm',
  scanned_at: 'Giờ quét', method: 'Cách ghi', recorded_by: 'Người ghi', submitted_by: 'Người gửi', submitted_at: 'Giờ gửi',
  approved_by: 'Người duyệt', approved_at: 'Giờ duyệt', created_by: 'Người lập', date: 'Ngày', session: 'Buổi', meal: 'Bữa',
  name: 'Tên', value: 'Giá trị', weekend: 'Cuối tuần (thứ bảy)', out_at: 'Giờ ra cổng', out_by: 'Bảo vệ cho ra', in_by: 'Bảo vệ ghi trở lại', basis: 'Căn cứ', confirmed_by: 'Người xác nhận', confirmed_at: 'Lúc xác nhận', photo_path: 'Ảnh', card_version: 'Lần cấp thẻ', position: 'Chức vụ', staff_type: 'Loại cán bộ',
};
const SKIP = new Set(['id', 'no', 'created_at', 'updated_at', 'session_id', 'meal_session_id', 'user_id', 'must_change_password', 'school_year_id', 'sort_order', 'points', 'description', 'occurred_at', 'grade', 'level_code', 'cccd', 'subjects', 'role', 'key', 'closed_at', 'closed_by']);
const STAFF_KEYS = new Set(['recorded_by', 'submitted_by', 'approved_by', 'created_by', 'staff_id', 'homeroom_staff_id', 'confirmed_by', 'out_by', 'in_by']);

function fmt(k, v, table, typeNames) {
  if (v == null || v === '') return '—';
  if (STAFF_KEYS.has(k)) return staffName(v) || '(không rõ)';
  if (k === 'class_id') return className(v) || v;
  if (k === 'type_id') return typeNames[v] || v;
  if (k === 'photo_path') return 'có ảnh';
  if (k === 'area_code') return AREAS[v] || v;
  if (k === 'level') return v === 'edit' ? 'Sửa' : 'Xem';
  if (k === 'method') return v === 'qr' ? 'Quét QR' : 'Nhập tay';
  if (k === 'session') return sessionName(v);
  if (k === 'meal') return mealName(v);
  if (k === 'status') {
    const map = { leave_requests: LEAVE_STATUS, students: STUDENT_STATUS, attendance_sessions: SESSION_STATUS, attendance_records: ATT }[table];
    return map ? label(map, v) : v;
  }
  if (typeof v === 'boolean') return v ? 'Có' : 'Không';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return dmy(dateOf(v)) + ' ' + hm(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return dmy(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function diff(r, typeNames) {
  const o = r.old_data || {}, n = r.new_data || {};
  const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter(k => !SKIP.has(k));
  const rows = [];
  for (const k of keys) {
    const before = r.action === 'insert' ? undefined : o[k], after = r.action === 'delete' ? undefined : n[k];
    if (r.action === 'update' && JSON.stringify(before) === JSON.stringify(after)) continue;
    if (r.action !== 'update' && (r.action === 'insert' ? after : before) == null) continue;
    rows.push({
      field: FIELD[k] || k,
      before: r.action === 'insert' ? '' : fmt(k, before, r.table_name, typeNames),
      after: r.action === 'delete' ? '' : fmt(k, after, r.table_name, typeNames),
    });
  }
  return rows;
}

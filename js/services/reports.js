/*
 * Báo cáo xuất Excel cho Hiệu trưởng.
 * Số liệu điểm danh / giờ ăn được database tính sẵn (007_reports.sql), ở đây chỉ sắp xếp thành bảng.
 * Mỗi hàm trả về { filename, sheets } để đưa thẳng cho lib/excel.js.
 */
import { sb, q, all } from '../data/backend.js';
import { session, guardPrincipal, principalTitle, staffName, sessionName, mealName, AREAS, STAFF_TYPE_NAME } from '../core/session.js';

/** Thứ tự trong danh sách cán bộ: Hiệu trưởng, Phó hiệu trưởng, rồi những người khác. */
const bghRank = s => s.role !== 'principal' ? 2 : principalTitle(s) === 'Hiệu trưởng' ? 0 : 1;
import { dmy, ddmm, hm, dateOf, dowOf, SDOW, byClass, byName, daysBetween } from '../core/utils.js';
import { LEAVE_STATUS } from './leaves.js';
import { STUDENT_STATUS, listByClass } from './students.js';
import { listClassesDetailed } from './classes.js';
import { schoolWeekend, weekendLong, grades } from './homeVisits.js';
import { weekendTrips, latestBy } from './gate.js';

export const ABSENCE = { excused: 'Vắng có phép', unexcused: 'Vắng không phép', pending: 'Chưa xác nhận' };

/* ---------- tiện ích ---------- */
const school = () => session.settings.school_name || 'Trường nội trú';
const range = (from, to) => (from === to ? 'Ngày ' + dmy(from) : 'Từ ' + dmy(from) + ' đến ' + dmy(to));
const title = (name, from, to) => [school(), name, ...(from ? [range(from, to)] : []), 'Xuất lúc ' + hm() + ' ' + dmy(dateOf(new Date().toISOString()))];
const fileDate = (from, to) => (from === to ? from : from + '_den_' + to);
const order = (list, names) => [...list].sort((a, b) => names.indexOf(a) - names.indexOf(b));
const classOrder = () => [...session.classes].sort(byClass).map(c => c.name);
const byClassName = names => (a, b) => names.indexOf(a.class_name) - names.indexOf(b.class_name);
const slotIndex = (list, code) => Math.max(0, (list || []).findIndex(s => s.code === code));
const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : '');
const stamp = iso => (iso ? dmy(dateOf(iso)) + ' ' + hm(iso) : '');

/* ---------- 1. Học sinh vắng ---------- */
/** Các lượt vắng trong khoảng ngày (database tính, gồm cả học sinh có phiếu phép). */
export async function absences({ from, to, classId = '' }) {
  guardPrincipal();
  const cls = classId && session.classes.find(c => c.id === classId);
  const rows = await all(() => {
    let query = sb.rpc('report_absences', { p_from: from, p_to: to })
      .order('date').order('session').order('class_name').order('ma_hs');
    if (cls) query = query.eq('class_name', cls.name);
    return query;
  });
  const sessions = session.settings.attendance_sessions;
  rows.sort((a, b) => a.date.localeCompare(b.date) || slotIndex(sessions, a.session) - slotIndex(sessions, b.session));
  return rows;
}

/** Gộp theo học sinh: số buổi vắng từng loại + danh sách ngày vắng. */
export function absenceSummary(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = r.ma_hs;
    if (!by.has(k)) by.set(k, { ma_hs: r.ma_hs, full_name: r.full_name, class_name: r.class_name, grade: r.grade, excused: 0, unexcused: 0, pending: 0, days: [] });
    const s = by.get(k);
    s[r.status]++;
    s.days.push(ddmm(r.date) + ' ' + sessionName(r.session).toLowerCase() + (r.status === 'unexcused' ? ' (KP)' : r.status === 'pending' ? ' (?)' : ''));
  }
  const names = classOrder();
  return [...by.values()].map(s => ({ ...s, total: s.excused + s.unexcused + s.pending }))
    .sort((a, b) => names.indexOf(a.class_name) - names.indexOf(b.class_name) || byName(a, b));
}

export async function absencesReport(f) {
  const rows = await absences(f);
  const sum = absenceSummary(rows);
  const cls = f.classId && session.classes.find(c => c.id === f.classId);
  return {
    filename: 'Hoc-sinh-vang_' + (cls ? cls.name + '_' : '') + fileDate(f.from, f.to) + '.xlsx',
    sheets: [
      {
        name: 'Tổng hợp theo học sinh',
        title: title('DANH SÁCH HỌC SINH VẮNG' + (cls ? ' – LỚP ' + cls.name : ''), f.from, f.to).concat('Tính theo buổi điểm danh. (KP) = không phép, (?) = chưa xác nhận lý do.'),
        head: ['STT', 'Lớp', 'Mã HS', 'Họ tên', 'Vắng có phép', 'Vắng không phép', 'Chưa xác nhận', 'Tổng buổi vắng', 'Các buổi vắng'],
        rows: sum.map((s, i) => [i + 1, s.class_name, s.ma_hs, s.full_name, s.excused, s.unexcused, s.pending, s.total, s.days.join(', ')]),
      },
      {
        name: 'Chi tiết từng buổi',
        title: title('CHI TIẾT CÁC BUỔI VẮNG' + (cls ? ' – LỚP ' + cls.name : ''), f.from, f.to),
        head: ['Ngày', 'Thứ', 'Buổi', 'Lớp', 'Mã HS', 'Họ tên', 'Trạng thái', 'Số phiếu phép', 'Lý do (theo phiếu phép)'],
        rows: rows.map(r => [dmy(r.date), SDOW[dowOf(r.date)], sessionName(r.session), r.class_name, r.ma_hs, r.full_name,
          ABSENCE[r.status], r.leave_no ? '#' + r.leave_no : '', r.leave_reason || '']),
      },
    ],
  };
}

/* ---------- 2. Chuyên cần theo lớp ---------- */
export async function attendanceByClass({ from, to }) {
  guardPrincipal();
  const names = classOrder();
  return (await q(sb.rpc('report_attendance_classes', { p_from: from, p_to: to })))
    .map(r => ({ ...r, homeroom_name: staffName(r.homeroom_staff_id), total: r.present + r.excused + r.unexcused + r.pending }))
    .sort(byClassName(names));
}

export async function attendanceReport({ from, to }) {
  guardPrincipal();
  const [rows, skips] = await Promise.all([
    attendanceByClass({ from, to }),
    all(() => sb.from('attendance_sessions').select('date,session,skip_reason,submitted_by,submitted_at,classes(name)')
      .eq('status', 'khong_diem_danh').gte('date', from).lte('date', to).order('date').order('id')),
  ]);
  const t = rows.reduce((s, r) => { for (const k of ['sent', 'open', 'skipped', 'present', 'excused', 'unexcused', 'pending', 'total']) s[k] += r[k]; return s; },
    { sent: 0, open: 0, skipped: 0, present: 0, excused: 0, unexcused: 0, pending: 0, total: 0 });
  const names = classOrder();
  return {
    filename: 'Chuyen-can-theo-lop_' + fileDate(from, to) + '.xlsx',
    sheets: [
      {
        name: 'Chuyên cần theo lớp',
        title: title('TỔNG HỢP CHUYÊN CẦN THEO LỚP', from, to).concat('Lượt = 1 học sinh × 1 buổi. Tỉ lệ chuyên cần = có mặt / tổng lượt.'),
        head: ['Lớp', 'GVCN', 'Buổi đã gửi báo cáo', 'Buổi chưa gửi', 'Buổi không điểm danh', 'Lượt có mặt', 'Vắng có phép', 'Vắng không phép', 'Chưa xác nhận', 'Tổng lượt', 'Tỉ lệ chuyên cần (%)'],
        rows: [
          ...rows.map(r => [r.class_name, r.homeroom_name, r.sent, r.open, r.skipped, r.present, r.excused, r.unexcused, r.pending, r.total, pct(r.present, r.total)]),
          ['TOÀN TRƯỜNG', '', t.sent, t.open, t.skipped, t.present, t.excused, t.unexcused, t.pending, t.total, pct(t.present, t.total)],
        ],
      },
      {
        name: 'Buổi không điểm danh',
        title: title('CÁC BUỔI GIÁO VIÊN BÁO KHÔNG ĐIỂM DANH', from, to),
        head: ['Ngày', 'Buổi', 'Lớp', 'Lý do', 'Người báo', 'Lúc'],
        rows: skips.sort((a, b) => a.date.localeCompare(b.date) || names.indexOf(a.classes?.name) - names.indexOf(b.classes?.name))
          .map(s => [dmy(s.date), sessionName(s.session), s.classes?.name || '', s.skip_reason || '', staffName(s.submitted_by), stamp(s.submitted_at)]),
      },
    ],
  };
}

/* ---------- 3. Phiếu phép ---------- */
export async function leavesReport({ from, to }) {
  guardPrincipal();
  const rows = await all(() => sb.from('leave_requests')
    .select('no,ma_hs,from_date,to_date,reason,status,created_by,created_at,approved_by,approved_at,students(full_name),classes(name)')
    .lte('from_date', to).gte('to_date', from).order('no'));
  return {
    filename: 'Phieu-phep_' + fileDate(from, to) + '.xlsx',
    sheets: [{
      name: 'Phiếu phép',
      title: title('DANH SÁCH PHIẾU PHÉP (có hiệu lực trong khoảng ngày)', from, to),
      head: ['Số phiếu', 'Lớp', 'Mã HS', 'Họ tên', 'Từ ngày', 'Đến ngày', 'Số ngày', 'Lý do', 'Trạng thái', 'Người lập', 'Lúc lập', 'Người duyệt', 'Lúc duyệt'],
      rows: rows.map(l => ['#' + l.no, l.classes?.name || '', l.ma_hs, l.students?.full_name || '', dmy(l.from_date), dmy(l.to_date),
        daysBetween(l.from_date, l.to_date) + 1, l.reason, LEAVE_STATUS[l.status]?.[0] || l.status, staffName(l.created_by), stamp(l.created_at),
        staffName(l.approved_by), stamp(l.approved_at)]),
    }],
  };
}

/* ---------- 4. Vi phạm ---------- */
export async function violationsReport({ from, to }) {
  guardPrincipal();
  const [rows, types] = await Promise.all([
    all(() => sb.from('violations').select('date,occurred_at,ma_hs,note,photo_path,recorded_by,type_id,violation_types(name),students(full_name),classes(name)')
      .gte('date', from).lte('date', to).order('occurred_at').order('id')),
    q(sb.from('violation_types').select('id,name').order('sort_order')),
  ]);
  const names = classOrder();
  const used = types.filter(t => rows.some(v => v.type_id === t.id));
  const pivot = names.map(c => {
    const rs = rows.filter(v => v.classes?.name === c);
    return [c, ...used.map(t => rs.filter(v => v.type_id === t.id).length), rs.length];
  });
  const byStudent = new Map();
  for (const v of rows) {
    const s = byStudent.get(v.ma_hs) || { class_name: v.classes?.name || '', ma_hs: v.ma_hs, full_name: v.students?.full_name || '', n: 0, types: {} };
    s.n++;
    s.types[v.violation_types?.name] = (s.types[v.violation_types?.name] || 0) + 1;
    byStudent.set(v.ma_hs, s);
  }
  return {
    filename: 'Vi-pham_' + fileDate(from, to) + '.xlsx',
    sheets: [
      {
        name: 'Theo lớp và loại lỗi',
        title: title('TỔNG HỢP VI PHẠM THEO LỚP', from, to),
        head: ['Lớp', ...used.map(t => t.name), 'Tổng'],
        rows: [...pivot, ['TOÀN TRƯỜNG', ...used.map((t, i) => pivot.reduce((s, r) => s + r[i + 1], 0)), rows.length]],
      },
      {
        name: 'Theo học sinh',
        title: title('HỌC SINH VI PHẠM', from, to),
        head: ['STT', 'Lớp', 'Mã HS', 'Họ tên', 'Số lần', 'Các lỗi'],
        rows: [...byStudent.values()].sort((a, b) => names.indexOf(a.class_name) - names.indexOf(b.class_name) || b.n - a.n || byName(a, b))
          .map((s, i) => [i + 1, s.class_name, s.ma_hs, s.full_name, s.n, Object.entries(s.types).map(([k, n]) => k + (n > 1 ? ' ×' + n : '')).join(', ')]),
      },
      {
        name: 'Chi tiết biên bản',
        title: title('CHI TIẾT BIÊN BẢN VI PHẠM', from, to),
        head: ['Ngày', 'Giờ', 'Lớp', 'Mã HS', 'Họ tên', 'Loại lỗi', 'Ghi chú', 'Có ảnh', 'Người ghi'],
        rows: rows.map(v => [dmy(v.date), hm(v.occurred_at), v.classes?.name || '', v.ma_hs, v.students?.full_name || '',
          v.violation_types?.name || '', v.note || '', v.photo_path ? 'Có' : '', staffName(v.recorded_by)]),
      },
    ],
  };
}

/* ---------- 5. Suất ăn ---------- */
export async function mealsReport({ from, to }) {
  guardPrincipal();
  const meals = session.settings.meals || [];
  const names = classOrder();
  const rows = (await all(() => sb.rpc('report_meals', { p_from: from, p_to: to }).order('date').order('meal').order('class_name')))
    .sort((a, b) => a.date.localeCompare(b.date) || slotIndex(meals, a.meal) - slotIndex(meals, b.meal) || names.indexOf(a.class_name) - names.indexOf(b.class_name));
  const day = new Map();
  for (const r of rows) {
    const k = r.date + '|' + r.meal;
    const s = day.get(k) || { date: r.date, meal: r.meal, classes: 0, total: 0, ate: 0, skipped: 0, absent: 0 };
    s.classes++; s.total += r.total; s.ate += r.ate; s.skipped += r.skipped; s.absent += r.absent;
    day.set(k, s);
  }
  const cls = new Map();
  for (const r of rows) {
    const s = cls.get(r.class_name) || { class_name: r.class_name, n: 0, ate: 0, skipped: 0, absent: 0 };
    s.n++; s.ate += r.ate; s.skipped += r.skipped; s.absent += r.absent;
    cls.set(r.class_name, s);
  }
  return {
    filename: 'Suat-an_' + fileDate(from, to) + '.xlsx',
    sheets: [
      {
        name: 'Suất ăn theo ngày',
        title: title('TỔNG HỢP SUẤT ĂN TOÀN TRƯỜNG', from, to).concat('Chỉ tính các bữa đã được cán bộ mở trên web. Cắt cơm gồm cả học sinh nghỉ phép.'),
        head: ['Ngày', 'Thứ', 'Bữa', 'Số lớp', 'Sĩ số', 'Đã ăn', 'Cắt cơm / nghỉ phép', 'Không đến'],
        rows: [...day.values()].map(s => [dmy(s.date), SDOW[dowOf(s.date)], mealName(s.meal), s.classes, s.total, s.ate, s.skipped, s.absent]),
      },
      {
        name: 'Tổng theo lớp',
        title: title('TỔNG HỢP SUẤT ĂN THEO LỚP', from, to),
        head: ['Lớp', 'Số bữa đã mở', 'Lượt đã ăn', 'Lượt cắt cơm / nghỉ phép', 'Lượt không đến'],
        rows: order([...cls.keys()], names).map(c => { const s = cls.get(c); return [c, s.n, s.ate, s.skipped, s.absent]; }),
      },
      {
        name: 'Chi tiết từng bữa',
        title: title('CHI TIẾT TỪNG BỮA THEO LỚP', from, to),
        head: ['Ngày', 'Bữa', 'Lớp', 'Sĩ số', 'Đã ăn', 'Cắt cơm / nghỉ phép', 'Không đến', 'Đã chốt'],
        rows: rows.map(r => [dmy(r.date), mealName(r.meal), r.class_name, r.total, r.ate, r.skipped, r.absent, r.closed ? 'Đã chốt' : 'Chưa chốt']),
      },
    ],
  };
}

/* ---------- 5b. Về nhà cuối tuần ---------- */
/** Phạm vi xuất: '' = toàn trường, 'g:6' = khối 6, còn lại = id lớp. */
export const homeScopes = () => [
  { code: '', name: 'Toàn trường (theo lớp, kèm số lượng)' },
  ...grades().map(g => ({ code: 'g:' + g, name: 'Khối ' + g + ' (theo lớp, kèm số lượng)' })),
  ...[...session.classes].sort(byClass).map(c => ({ code: c.id, name: 'Lớp ' + c.name + ' (chi tiết tên học sinh)' })),
];

export async function homeVisitsReport({ weekend, scope = '' }) {
  guardPrincipal();
  const [classes, rows, allTrips] = await Promise.all([listClassesDetailed(), schoolWeekend(weekend), weekendTrips(weekend)]);
  const trips = latestBy(allTrips);
  const outAt = ma => (trips[ma] ? stamp(trips[ma].out_at) : ''), inAt = ma => (trips[ma]?.in_at ? stamp(trips[ma].in_at) : '');
  const cname = id => classes.find(c => c.id === id)?.name || '';
  const extraSheet = list => ({
    name: 'Ra cổng ngoài DS',
    title: [...title('HỌC SINH RA CỔNG KHÔNG CÓ TRONG DANH SÁCH VỀ NHÀ / PHIẾU PHÉP'), when],
    head: ['STT', 'Lớp', 'Mã HS', 'Họ tên', 'Lý do', 'Ra cổng', 'Trở lại', 'Bảo vệ cho ra'],
    rows: list.map((t, i) => [i + 1, cname(t.class_id), t.ma_hs, t.full_name, t.reason || '', stamp(t.out_at), t.in_at ? stamp(t.in_at) : '', staffName(t.out_by)]),
  });
  const when = 'Cuối tuần ' + weekendLong(weekend);
  const cls = scope && !scope.startsWith('g:') && classes.find(c => c.id === scope);

  if (cls) {
    const students = await listByClass(cls.id);
    const going = new Map(rows.filter(r => r.class_id === cls.id).map(r => [r.ma_hs, r]));
    const goList = students.filter(s => going.has(s.ma_hs));
    // học sinh đã đăng ký nhưng nay không còn trong danh sách lớp (chuyển lớp / nghỉ) vẫn hiện để đối chiếu
    for (const r of going.values()) if (!students.some(s => s.ma_hs === r.ma_hs)) goList.push({ ma_hs: r.ma_hs, full_name: r.full_name, gender: '' });
    const stay = students.filter(s => !going.has(s.ma_hs));
    const head = ['STT', 'Mã HS', 'Họ tên', 'Giới tính'];
    return {
      filename: 'Ve-nha_' + cls.name + '_' + weekend + '.xlsx',
      sheets: [
        {
          name: 'Về nhà',
          title: [...title('DANH SÁCH HỌC SINH VỀ NHÀ CUỐI TUẦN – LỚP ' + cls.name), when,
            'GVCN: ' + (cls.homeroom_name || '—') + ' · Sĩ số: ' + students.length + ' · Về nhà: ' + goList.length + ' · Ở lại trường: ' + stay.length],
          head: [...head, 'Người xác nhận', 'Lúc xác nhận', 'Ra cổng', 'Trở lại trường'],
          rows: goList.map((s, i) => { const g = going.get(s.ma_hs); return [i + 1, s.ma_hs, s.full_name, s.gender || '', staffName(g.confirmed_by), stamp(g.confirmed_at), outAt(s.ma_hs), inAt(s.ma_hs)]; }),
        },
        {
          name: 'Ở lại trường',
          title: [...title('DANH SÁCH HỌC SINH Ở LẠI TRƯỜNG CUỐI TUẦN – LỚP ' + cls.name), when],
          head,
          rows: stay.map((s, i) => [i + 1, s.ma_hs, s.full_name, s.gender || '']),
        },
        extraSheet(allTrips.filter(t => !t.basis && t.class_id === cls.id)),
      ],
    };
  }

  const grade = scope.startsWith('g:') ? +scope.slice(2) : null;
  const list = classes.filter(c => grade == null || c.grade === grade);
  const sum = list.map(c => {
    const rs = rows.filter(r => r.class_id === c.id), n = rs.length;
    return [c.name, c.homeroom_name || '', c.size, n, Math.max(0, c.size - n), rs.filter(r => trips[r.ma_hs]).length, rs.filter(r => trips[r.ma_hs]?.in_at).length];
  });
  const tot = k => sum.reduce((s, r) => s + r[k], 0);
  const label = grade == null ? 'TOÀN TRƯỜNG' : 'KHỐI ' + grade;
  return {
    filename: 'Ve-nha_' + (grade == null ? 'toan-truong' : 'khoi-' + grade) + '_' + weekend + '.xlsx',
    sheets: [{
      name: 'Theo lớp',
      title: [...title('SỐ HỌC SINH VỀ NHÀ CUỐI TUẦN – ' + label), when],
      head: ['Lớp', 'GVCN', 'Sĩ số', 'Số HS về nhà', 'Ở lại trường', 'Đã ra cổng', 'Đã trở lại'],
      rows: [...sum, ['TỔNG ' + label, '', tot(2), tot(3), tot(4), tot(5), tot(6)]],
    }, extraSheet(allTrips.filter(t => !t.basis && list.some(c => c.id === t.class_id)))],
  };
}

/* ---------- 6. Danh sách học sinh ---------- */
export async function studentsReport() {
  guardPrincipal();
  const rows = await all(() => sb.from('enrollments').select('ma_hs,class_id,students!inner(full_name,gender,ethnicity,status)')
    .eq('school_year_id', session.year.id).order('id'));
  const classes = [...session.classes].sort(byClass);
  const list = classes.flatMap(c => rows.filter(e => e.class_id === c.id)
    .map(e => ({ ...e.students, ma_hs: e.ma_hs, class_name: c.name, gvcn: staffName(c.homeroom_staff_id) }))
    .sort((a, b) => (a.status === 'dang_hoc' ? 0 : 1) - (b.status === 'dang_hoc' ? 0 : 1) || byName(a, b)));
  return {
    filename: 'Danh-sach-hoc-sinh_' + session.year.name + '.xlsx',
    sheets: [
      {
        name: 'Sĩ số theo lớp',
        title: title('SĨ SỐ THEO LỚP – NĂM HỌC ' + session.year.name),
        head: ['Lớp', 'GVCN', 'Nam', 'Nữ', 'Đang học', 'Đã nghỉ / chuyển trường'],
        rows: [
          ...classes.map(c => {
            const rs = list.filter(s => s.class_name === c.name), on = rs.filter(s => s.status === 'dang_hoc');
            return [c.name, staffName(c.homeroom_staff_id), on.filter(s => s.gender === 'Nam').length, on.filter(s => s.gender === 'Nữ').length, on.length, rs.length - on.length];
          }),
          ['TOÀN TRƯỜNG', '', ...['Nam', 'Nữ'].map(g => list.filter(s => s.status === 'dang_hoc' && s.gender === g).length),
            list.filter(s => s.status === 'dang_hoc').length, list.filter(s => s.status !== 'dang_hoc').length],
        ],
      },
      {
        name: 'Danh sách học sinh',
        title: title('DANH SÁCH HỌC SINH – NĂM HỌC ' + session.year.name),
        head: ['STT', 'Lớp', 'GVCN', 'Mã HS', 'Họ tên', 'Giới tính', 'Dân tộc', 'Trạng thái'],
        rows: list.map((s, i) => [i + 1, s.class_name, s.gvcn, s.ma_hs, s.full_name, s.gender || '', s.ethnicity || '', STUDENT_STATUS[s.status]?.[0] || s.status]),
      },
    ],
  };
}

/* ---------- 7. Cán bộ & phân công ---------- */
export async function staffReport() {
  guardPrincipal();
  const [staff, asg] = await Promise.all([
    q(sb.from('staff').select('id,user_id,full_name,email,phone,staff_type,role,position,active')),
    all(() => sb.from('assignments').select('staff_id,class_id,area_code,level').order('id')),
  ]);
  const classes = [...session.classes].sort(byClass);
  const cname = id => classes.find(c => c.id === id)?.name || '';
  const names = classes.map(c => c.name);
  return {
    filename: 'Can-bo-va-phan-cong.xlsx',
    sheets: [
      {
        name: 'Cán bộ',
        title: title('DANH SÁCH CÁN BỘ CÓ TÀI KHOẢN / PHÂN CÔNG'),
        head: ['STT', 'Họ tên', 'Loại', 'Chức vụ', 'Email đăng nhập', 'SĐT', 'Tài khoản', 'Trạng thái', 'Chủ nhiệm lớp', 'Các lớp được phân công'],
        rows: staff.sort((a, b) => bghRank(a) - bghRank(b) || byName(a, b)).map((s, i) => [
          i + 1, s.full_name, s.role === 'principal' ? principalTitle(s) : STAFF_TYPE_NAME[s.staff_type] || s.staff_type, s.position || '', s.email, s.phone || '',
          s.user_id ? 'Đã có' : 'Chưa có', s.active ? 'Hoạt động' : 'Đã khoá',
          classes.filter(c => c.homeroom_staff_id === s.id).map(c => c.name).join(', '),
          order([...new Set(asg.filter(a => a.staff_id === s.id).map(a => cname(a.class_id)))], names).join(', '),
        ]),
      },
      {
        name: 'Phân công chi tiết',
        title: title('PHÂN CÔNG: NGƯỜI × LỚP × LĨNH VỰC'),
        head: ['Họ tên', 'Lớp', ...Object.values(AREAS)],
        rows: staff.filter(s => asg.some(a => a.staff_id === s.id)).sort(byName).flatMap(s =>
          order([...new Set(asg.filter(a => a.staff_id === s.id).map(a => cname(a.class_id)))], names).map(c => [
            s.full_name, c,
            ...Object.keys(AREAS).map(k => { const a = asg.find(x => x.staff_id === s.id && cname(x.class_id) === c && x.area_code === k); return a ? (a.level === 'edit' ? 'Sửa' : 'Xem') : ''; }),
          ])),
      },
    ],
  };
}

/* ---------- 8. Nhật ký (dùng ở trang Nhật ký) ---------- */
export function auditSheets(rows, f, groupName) {
  return {
    filename: 'Nhat-ky_' + fileDate(f.from, f.to) + '.xlsx',
    sheets: [{
      name: 'Nhật ký',
      title: title('NHẬT KÝ THAY ĐỔI DỮ LIỆU' + (groupName ? ' – ' + groupName.toUpperCase() : ''), f.from, f.to),
      head: ['Thời gian', 'Người làm', 'Nội dung', 'Lớp', 'Chi tiết thay đổi'],
      rows: rows.map(r => [stamp(r.at), r.actor_name || 'Hệ thống (ngoài web)', r.text, r.class_name || '',
        r.details.map(d => d.field + ': ' + (d.before && d.after ? d.before + ' → ' + d.after : d.after || d.before)).join('\n')]),
    }],
  };
}

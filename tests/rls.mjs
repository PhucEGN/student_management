// Kiểm thử phân quyền (RLS) trên Supabase THẬT, gọi thẳng REST API bằng tài khoản thật: `npm run test:rls`
// Test ghi dữ liệu thử vào HÔM NAY ở lớp 5A1 rồi tự dọn sạch bằng khoá secret khi kết thúc.
import { http, svc, loadAccounts, findAccount, loginRest, vnToday, shiftDay, tally, cleanup, SECRET } from './_lib.mjs';

const accounts = loadAccounts();
const acc = re => findAccount(accounts, re);
const login = a => loginRest(a.email); // mã dùng 1 lần, không cần biết mật khẩu hiện tại
const as = token => ({
  get: p => http('GET', '/rest/v1/' + p, { token }),
  post: (t, body, prefer = 'return=representation') => http('POST', '/rest/v1/' + t, { token, body, prefer }),
  patch: (p, body) => http('PATCH', '/rest/v1/' + p, { token, body, prefer: 'return=representation' }),
  del: p => http('DELETE', '/rest/v1/' + p, { token, prefer: 'return=representation' }),
  rpc: (fn, body = {}) => http('POST', '/rest/v1/rpc/' + fn, { token, body }),
});

const t = tally(), ok = t.ok;
const denied = r => !r.ok || (Array.isArray(r.data) && r.data.length === 0);

const today = vnToday(), yesterday = shiftDay(today, -1);
const started = new Date().toISOString();

const classes = Object.fromEntries((await svc.get('classes?select=id,name')).data.map(c => [c.name, c.id]));
const studentsOf = async cls => (await svc.get(`enrollments?select=ma_hs&class_id=eq.${classes[cls]}&order=ma_hs`)).data.map(e => e.ma_hs);
const s5a1 = await studentsOf('5A1'), s6a1 = await studentsOf('6A1');
const types = (await svc.get('violation_types?select=id&order=sort_order')).data;

try {
  const gv = as(await login(acc(/^GVCN 5A1$/)));
  const cb = as(await login(acc(/Quản lý 5A1, 5A4/)));
  const ht = as(await login(acc(/^Hiệu trưởng$/)));
  const anon = as(null);
  console.log('Đăng nhập: GVCN 5A1, Cán bộ quản lý 5A1+5A4, Hiệu trưởng ✓');

  /* ---- đọc ---- */
  let r = await gv.get('classes?select=name');
  ok(r.ok && r.data.length === 1 && r.data[0].name === '5A1', 'GVCN chỉ thấy lớp 5A1', r.data);
  r = await cb.get('classes?select=name&order=name');
  ok(r.data?.map(c => c.name).join() === '5A1,5A4', 'Cán bộ thấy 5A1, 5A4', r.data);
  r = await ht.get('classes?select=name');
  ok(r.data?.length === 32, 'Hiệu trưởng thấy 32 lớp', r.data?.length);
  r = await gv.get(`students?select=ma_hs,full_name&ma_hs=in.(${s5a1.join(',')})`);
  ok(r.data?.length === s5a1.length, 'GVCN đọc đủ học sinh lớp mình', r.data?.length);
  r = await gv.get(`students?select=ma_hs&ma_hs=in.(${s6a1.slice(0, 5).join(',')})`);
  ok(r.ok && r.data.length === 0, 'GVCN không thấy học sinh lớp khác', r.data);
  r = await ht.rpc('admin_students', { p_class: classes['6A1'] });
  ok(r.ok && r.data.length === s6a1.length, 'Hiệu trưởng đọc học sinh lớp qua admin_students', r.data?.length);
  ok(r.ok && !('national_id' in r.data[0]), 'Database không còn lưu số định danh học sinh', r.data?.[0]);
  r = await gv.rpc('admin_students', { p_class: classes['5A1'] });
  ok(!r.ok, 'GVCN không gọi được admin_students', r.status);
  r = await gv.get('staff?select=full_name,cccd');
  ok(r.data?.length === 1, 'GVCN chỉ đọc hồ sơ của chính mình', r.data?.length);
  r = await gv.get('staff_directory?select=full_name');
  ok(r.data?.length >= 47, 'Danh bạ tên cán bộ (không có SĐT/CCCD)', r.data?.length);
  /* người lạ có tài khoản đăng nhập nhưng KHÔNG có hồ sơ cán bộ (vd tự đăng ký) */
  const strangerEmail = 'nguoi-la-' + Date.now() + '@demo.local';
  const created = await http('POST', '/auth/v1/admin/users', { key: SECRET, body: { email: strangerEmail, password: 'Thu-' + Date.now(), email_confirm: true } });
  try {
    const nl = as(await loginRest(strangerEmail));
    for (const p of ['staff_directory?select=full_name', 'settings?select=key', 'school_years?select=id', 'violation_types?select=id',
                     'areas?select=code', 'calendar_off?select=id', 'classes?select=id', 'students?select=ma_hs', 'staff?select=id',
                     'attendance_sessions?select=id', 'leave_requests?select=id', 'violations?select=id', 'audit_log?select=id']) {
      r = await nl.get(p);
      ok(denied(r), 'Người lạ tự đăng ký: không đọc được ' + p.split('?')[0], r.data);
    }
    r = await nl.rpc('school_attendance', { p_date: today });
    ok(denied(r), 'Người lạ tự đăng ký: không xem được tổng hợp điểm danh', r.data?.length);
  } finally {
    if (created.data?.id) await http('DELETE', '/auth/v1/admin/users/' + created.data.id, { key: SECRET });
  }

  r = await anon.get('students?select=ma_hs&limit=1');
  ok(denied(r), 'Chưa đăng nhập: không đọc được học sinh', r);
  r = await anon.get('staff_directory?select=full_name&limit=1');
  ok(denied(r), 'Chưa đăng nhập: không đọc được danh bạ', r);

  /* ---- điểm danh ---- */
  r = await gv.post('attendance_sessions', { class_id: classes['5A1'], date: today, session: 'sang' });
  ok(r.ok, 'GVCN mở buổi điểm danh hôm nay', r.data);
  const sess = r.data?.[0];
  r = await gv.post('attendance_sessions', { class_id: classes['5A1'], date: yesterday, session: 'sang' });
  ok(!r.ok, 'GVCN KHÔNG ghi được ngày hôm qua (khoá cuối ngày)', r.status);
  r = await gv.post('attendance_sessions', { class_id: classes['6A1'], date: today, session: 'sang' });
  ok(!r.ok, 'GVCN không điểm danh lớp khác', r.status);
  r = await cb.post('attendance_sessions', { class_id: classes['5A1'], date: today, session: 'chieu' });
  ok(!r.ok, 'Cán bộ quản lý không điểm danh được', r.status);
  r = await gv.post('attendance_records', { session_id: sess.id, ma_hs: s5a1[0], status: 'present', scanned_at: new Date().toISOString(), method: 'qr' });
  ok(r.ok && r.data[0].recorded_by, 'GVCN ghi có mặt, recorded_by tự điền', r.data);
  r = await gv.patch(`attendance_sessions?id=eq.${sess.id}`, { status: 'da_gui' });
  ok(r.ok && r.data[0].submitted_by && r.data[0].submitted_at, 'Gửi báo cáo: submitted_by/at tự điền', r.data);
  r = await gv.post('attendance_records', { session_id: sess.id, ma_hs: s5a1[1], status: 'present' });
  ok(!r.ok, 'Đã gửi báo cáo thì không ghi thêm được', r.status);
  r = await cb.get(`attendance_records?select=ma_hs&session_id=eq.${sess.id}`);
  ok(r.ok && r.data.length === 0, 'Cán bộ quản lý không xem được điểm danh', r.data);
  r = await ht.rpc('school_attendance', { p_date: today });
  const row = r.data?.find(x => x.class_id === classes['5A1'] && x.session === 'sang');
  ok(r.data?.length === 96 && row?.status === 'da_gui' && row.present === 1, 'Tổng hợp điểm danh toàn trường (Hiệu trưởng)', row);
  r = await ht.post('attendance_sessions', { class_id: classes['5A1'], date: yesterday, session: 'sang' });
  ok(r.ok, 'Hiệu trưởng ghi được ngày cũ', r.data);

  /* ---- phiếu phép ---- */
  r = await gv.post('leave_requests', { ma_hs: s5a1[2], class_id: classes['5A1'], from_date: yesterday, to_date: today, reason: 'test' });
  ok(!r.ok && /hôm nay/.test(r.data?.message), 'GVCN không lập phép cho ngày đã qua', r.data);
  r = await gv.post('leave_requests', { ma_hs: s5a1[2], class_id: classes['5A1'], from_date: today, to_date: today, reason: 'test ngắn', status: 'pending' });
  ok(r.ok && r.data[0].status === 'approved', 'Phép ngắn tự duyệt (database quyết định)', r.data);
  r = await gv.post('leave_requests', { ma_hs: s5a1[3], class_id: classes['5A1'], from_date: today, to_date: shiftDay(today, 6), reason: 'test dài', status: 'approved' });
  ok(r.ok && r.data[0].status === 'pending', 'Phép dài chờ duyệt dù client gửi "approved"', r.data);
  const longLeave = r.data?.[0];
  r = await gv.patch(`leave_requests?id=eq.${longLeave.id}`, { status: 'approved' });
  ok(!r.ok, 'GVCN không tự duyệt phép', r.status);
  r = await gv.patch(`leave_requests?id=eq.${longLeave.id}`, { status: 'cancelled' });
  ok(r.ok, 'GVCN huỷ được phép còn hiệu lực', r.data);
  r = await cb.post('leave_requests', { ma_hs: s5a1[4], class_id: classes['5A1'], from_date: today, to_date: today, reason: 'test x' });
  ok(!r.ok, 'Cán bộ quản lý không lập phép', r.status);

  /* ---- giờ ăn ---- */
  r = await cb.post('meal_sessions', { class_id: classes['5A1'], date: today, meal: 'trua' });
  ok(r.ok, 'Cán bộ mở bữa ăn', r.data);
  const ms = r.data?.[0];
  r = await cb.post('meal_logs', { meal_session_id: ms.id, ma_hs: s5a1[0], in_at: new Date().toISOString() });
  ok(r.ok, 'Cán bộ quét vào phòng ăn', r.data);
  r = await gv.post('meal_logs', { meal_session_id: ms.id, ma_hs: s5a1[1], in_at: new Date().toISOString() });
  ok(!r.ok, 'GVCN (quyền xem) không quét giờ ăn được', r.status);
  r = await gv.get(`meal_logs?select=ma_hs&meal_session_id=eq.${ms.id}`);
  ok(r.ok && r.data.length === 1, 'GVCN xem được giờ ăn lớp mình', r.data);
  r = await cb.patch(`meal_sessions?id=eq.${ms.id}`, { closed: true });
  ok(r.ok && r.data[0].closed_by, 'Chốt bữa: closed_by tự điền', r.data);
  r = await cb.post('meal_logs', { meal_session_id: ms.id, ma_hs: s5a1[5], in_at: new Date().toISOString() });
  ok(!r.ok, 'Đã chốt bữa thì không quét thêm', r.status);
  r = await ht.rpc('school_meals', { p_date: today });
  ok(r.data?.find(x => x.class_id === classes['5A1'] && x.meal === 'trua')?.closed === true, 'Tổng hợp giờ ăn toàn trường', r.data?.length);

  /* ---- vi phạm ---- */
  r = await cb.post('violations', { ma_hs: s5a1[0], class_id: classes['5A1'], type_id: types[0].id, date: yesterday, note: 'test' });
  ok(r.ok && r.data[0].date === today && r.data[0].recorded_by, 'Cán bộ ghi vi phạm (ngày bị ép về hôm nay)', r.data);
  const v = r.data?.[0];
  r = await gv.post('violations', { ma_hs: s5a1[0], class_id: classes['5A1'], type_id: types[0].id, date: today, note: 'test' });
  ok(!r.ok, 'GVCN (quyền xem) không ghi vi phạm', r.status);
  r = await gv.get(`violations?select=id&id=eq.${v.id}`);
  ok(r.data?.length === 1, 'GVCN xem được vi phạm lớp mình', r.data);
  r = await cb.post('violations', { ma_hs: s6a1[0], class_id: classes['6A1'], type_id: types[0].id, date: today, note: 'test' });
  ok(!r.ok, 'Cán bộ không ghi vi phạm lớp không được giao', r.status);
  r = await gv.del(`violations?id=eq.${v.id}`);
  ok(r.ok && r.data.length === 0, 'GVCN không xoá được biên bản', r.data);
  r = await cb.del(`violations?id=eq.${v.id}`);
  ok(r.ok && r.data.length === 1, 'Người ghi xoá được biên bản trong ngày', r.data);

  /* ---- thẻ QR, phân công, nhật ký ---- */
  r = await gv.rpc('reissue_card', { p_ma: s5a1[0] });
  ok(r.ok && r.data === 2, 'GVCN cấp lại thẻ học sinh lớp mình', r.data);
  r = await gv.rpc('reissue_card', { p_ma: s6a1[0] });
  ok(!r.ok, 'GVCN không cấp lại thẻ lớp khác', r.status);
  r = await gv.post('assignments', { staff_id: '00000000-0000-0000-0000-000000000000', class_id: classes['6A1'], area_code: 'diem_danh', level: 'edit' });
  ok(!r.ok, 'GVCN không tự cấp quyền', r.status);
  r = await gv.get('assignments?select=area_code,level');
  ok(r.data?.length === 6, 'GVCN có 6 quyền ở lớp mình (3 sửa + 3 xem)', r.data);
  r = await gv.get('audit_log?select=id&limit=1');
  ok(r.ok && r.data.length === 0, 'GVCN không đọc nhật ký', r.data);
  r = await ht.get('audit_log?select=id&limit=1');
  ok(r.ok && r.data.length === 1, 'Hiệu trưởng đọc nhật ký', r.data);
  r = await gv.patch(`settings?key=eq.meal_max_minutes`, { value: 99 });
  ok(r.ok && r.data.length === 0, 'GVCN không sửa được cấu hình', r.data);
} finally {
  await cleanup({ classId: classes['5A1'], today, since: started, maReset: [s5a1[0]] });
  console.log('Đã dọn dữ liệu thử.');
}
t.done();

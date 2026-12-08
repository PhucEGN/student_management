// Test tài khoản LỚP TRƯỞNG (009) trên Supabase THẬT: `npm run test:monitors`
// - Lớp trưởng: điểm danh được lớp mình (quét, vắng, gửi, mở lại); KHÔNG làm được gì khác.
// - Ban giám hiệu: không giao được lĩnh vực khác / lớp khác cho lớp trưởng; đổi lớp trưởng; bật/tắt quyền.
// An toàn với dữ liệu thật: chỉ dùng lớp + buổi HÔM NAY chưa có điểm danh, và chỉ xoá đúng những gì test tạo.
import * as supabaseLib from '@supabase/supabase-js';
import { svc, http, SECRET, loginToken, vnToday, tally } from './_lib.mjs';

globalThis.supabase = supabaseLib;
const { session } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const st = await import('../js/services/students.js');
const att = await import('../js/services/attendance.js');
const leaves = await import('../js/services/leaves.js');
const mon = await import('../js/services/monitors.js');
const staffSvc = await import('../js/services/staff.js');
const { sb, rpc } = await import('../js/data/supabase.js');

async function loginAs(email) {
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

const t = tally(), ok = t.ok;
const today = vnToday(), started = new Date().toISOString();
const settings = Object.fromEntries((await svc.get('settings?select=key,value')).data.map(r => [r.key, r.value]));
const sessCodes = settings.attendance_sessions.map(s => s.code);
const mealCode = settings.meals[0].code;

// tìm 1 lớp có lớp trưởng + 1 buổi hôm nay chưa ai điểm danh
const monitors = (await svc.get('staff?select=id,email,ma_hs,full_name,user_id&staff_type=eq.lop_truong&active=eq.true&user_id=not.is.null')).data;
let pick = null;
for (const m of monitors) {
  const e = (await svc.get(`enrollments?select=class_id,classes(name),school_years!inner(is_current)&ma_hs=eq.${m.ma_hs}&school_years.is_current=eq.true`)).data[0];
  if (!e) continue;
  const used = (await svc.get(`attendance_sessions?select=session&class_id=eq.${e.class_id}&date=eq.${today}`)).data.map(s => s.session);
  const off = (await svc.get(`calendar_off?select=id&date=eq.${today}`)).data.length;
  const free = sessCodes.find(s => !used.includes(s));
  if (free && !off) { pick = { m, classId: e.class_id, className: e.classes.name, sess: free }; break; }
}
if (!pick) { console.log('Không có lớp nào còn buổi trống hôm nay (hoặc hôm nay nghỉ) → bỏ qua test.'); process.exit(0); }
const { m, classId, className, sess } = pick;
const other = (await svc.get(`classes?select=id,name,school_years!inner(is_current)&school_years.is_current=eq.true&id=neq.${classId}&limit=1`)).data[0];
const bgh = (await svc.get('staff?select=id,email&role=eq.principal&active=eq.true&user_id=not.is.null&limit=1')).data[0];
console.log('Lớp trưởng', m.full_name, '· lớp', className, '· buổi', sess);
let createdSession = false, swapped = null;

try {
  /* ================= Lớp trưởng ================= */
  await loginAs(m.email);
  ok(session.user.staff_type === 'lop_truong', 'Đăng nhập là lớp trưởng');
  ok(session.classes.length === 1 && session.classes[0].id === classId, 'Chỉ thấy đúng 1 lớp của mình', session.classes.map(c => c.name));
  ok(session.assignments.length === 1 && session.assignments[0].area_code === 'diem_danh', 'Chỉ có quyền điểm danh', session.assignments);

  const list = await st.listByClass(classId);
  ok(list.length > 2, 'Xem được danh sách lớp mình');
  const otherRows = (await sb.from('enrollments').select('ma_hs').eq('class_id', other.id)).data;
  ok(otherRows.length === 0, 'Không thấy học sinh lớp khác (RLS)', otherRows.length);

  const [a, b] = list;
  const r1 = await att.markPresent(classId, today, sess, a.ma_hs, 'qr');
  createdSession = true;
  ok(!!r1.time, 'Quét có mặt được');
  await att.setAbsence(classId, today, sess, b.ma_hs, 'unexcused');
  const day = await att.getDay(classId, today, sess);
  ok(day.rec[a.ma_hs]?.status === 'present' && day.rec[b.ma_hs]?.status === 'unexcused', 'Lưu đúng có mặt / vắng');

  await t.rejects(() => att.skip(classId, today, [sess], 'test lớp trưởng'), /Lớp trưởng/, 'Lớp trưởng KHÔNG báo được "không điểm danh"');
  await t.rejects(() => rpc('meal_day', { p_class: classId, p_date: today, p_meal: mealCode }), /quyền/, 'Không xem được giờ ăn');
  await t.rejects(() => leaves.create({ ma_hs: b.ma_hs, class_id: classId, from_date: today, to_date: today, reason: 'test lớp trưởng' }), null, 'Không lập được phiếu phép');
  await t.rejects(() => rpc('reissue_card', { p_ma: b.ma_hs }), /quyền/, 'Không cấp lại thẻ QR được');
  const types = (await sb.from('violation_types').select('id').limit(1)).data;
  const v = await sb.from('violations').insert({ ma_hs: b.ma_hs, class_id: classId, type_id: types[0].id, date: today, note: 'test lớp trưởng' });
  ok(!!v.error, 'Không ghi được vi phạm', v.error?.message);
  const sa = await sb.from('assignments').insert({ staff_id: session.user.id, class_id: classId, area_code: 'gio_an', level: 'edit' });
  ok(!!sa.error, 'Không tự cấp thêm quyền được', sa.error?.message);
  const att2 = await sb.from('attendance_sessions').insert({ class_id: other.id, date: today, session: sess, status: 'dang_lam' });
  ok(!!att2.error, 'Không điểm danh được lớp khác', att2.error?.message);

  // gửi báo cáo cần xác nhận hết → đánh dấu vắng có phép cho những em còn lại rồi gửi
  for (const s of list.slice(2)) await att.setAbsence(classId, today, sess, s.ma_hs, 'excused');
  await att.submit(classId, today, sess);
  ok((await att.getDay(classId, today, sess)).status === 'da_gui', 'Gửi báo cáo được');
  await att.reopen(classId, today, sess);
  ok((await att.getDay(classId, today, sess)).status === 'dang_lam', 'Mở lại được (trong ngày)');
  await auth.logout();

  /* ================= Ban giám hiệu ================= */
  await loginAs(bgh.email);
  await t.rejects(() => staffSvc.setAssignment(m.id, classId, 'gio_an', 'edit'), /chỉ được giao quyền điểm danh/, 'Không giao được giờ ăn cho lớp trưởng');
  await t.rejects(() => staffSvc.setAssignment(m.id, other.id, 'diem_danh', 'edit'), /lớp mình/, 'Không giao được lớp khác cho lớp trưởng');
  await t.rejects(() => sb.from('staff').update({ role: 'principal' }).eq('id', m.id).then(r => { if (r.error) throw r.error; }), null, 'Lớp trưởng không thể thành Hiệu trưởng');

  const rows = await mon.overview();
  ok(rows.length === session.classes.length, 'Trang Lớp trưởng: mỗi lớp 1 dòng');
  const row = rows.find(r => r.cls.id === classId);
  ok(row.monitor?.id === m.id && row.canAttend, 'Trang Lớp trưởng: đúng lớp trưởng + đang có quyền');

  // đổi sang em khác cùng lớp rồi đổi lại
  const alt = row.students.find(s => s.ma_hs !== m.ma_hs && !monitors.some(x => x.ma_hs === s.ma_hs));
  await mon.setMonitor(row, alt.ma_hs);
  swapped = alt.ma_hs;
  const row2 = (await mon.overview()).find(r => r.cls.id === classId);
  ok(row2.monitor?.ma_hs === alt.ma_hs && row2.monitor.full_name === alt.full_name && row2.canAttend, 'Đổi lớp trưởng: giữ tài khoản + quyền, đổi tên');
  await mon.setMonitor(row2, m.ma_hs);
  swapped = null;

  await mon.setAttendRight(m.id, classId, false);
  ok(!(await mon.overview()).find(r => r.cls.id === classId).canAttend, 'Tắt quyền điểm danh');
  await auth.logout();
  await loginAs(m.email);
  ok(session.classes.length === 0, 'Tắt quyền → lớp trưởng không còn thấy lớp');
  await auth.logout();
  await loginAs(bgh.email);
  await mon.setAttendRight(m.id, classId, true);
  ok((await mon.overview()).find(r => r.cls.id === classId).canAttend, 'Bật lại quyền điểm danh');
  await auth.logout();
} finally {
  // trả lớp trưởng + quyền về như trước test
  await svc.patch(`staff?id=eq.${m.id}`, { ma_hs: m.ma_hs, full_name: m.full_name });
  const asg = (await svc.get(`assignments?select=id&staff_id=eq.${m.id}&class_id=eq.${classId}&area_code=eq.diem_danh`)).data;
  if (!asg.length) await http('POST', '/rest/v1/assignments', { key: SECRET, body: { staff_id: m.id, class_id: classId, area_code: 'diem_danh', level: 'edit' } });
  // buổi điểm danh do test tạo (bản ghi học sinh xoá theo)
  if (createdSession) await svc.del(`attendance_sessions?class_id=eq.${classId}&date=eq.${today}&session=eq.${sess}`);
  // nhật ký: của 2 tài khoản thử + các dòng do khoá secret dọn dẹp (actor rỗng)
  await svc.del(`audit_log?at=gte.${encodeURIComponent(started)}&actor=in.(${m.id},${bgh.id})`);
  await svc.del(`audit_log?at=gte.${encodeURIComponent(started)}&actor=is.null`);
}
t.done();

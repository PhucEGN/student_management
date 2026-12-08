// Test VỀ NHÀ CUỐI TUẦN (010, 014: chỉ tính khi bảo vệ quét ra) trên Supabase THẬT: `npm run test:home`
// - Cán bộ quản lý (quyền sửa): tick / bỏ tick / chọn cả lớp, cuối tuần này + sau; không sửa cuối tuần đã qua.
// - GVCN (xem): đọc được, không sửa được. Lớp trưởng / cán bộ khác: không thấy gì.
// - Ban giám hiệu: xem toàn trường, sửa cả cuối tuần đã qua, xuất Excel (lớp / khối / toàn trường), nhật ký.
// An toàn với dữ liệu thật: chỉ dùng 1 lớp chưa có ai đăng ký ở các cuối tuần test, và chỉ xoá đúng những gì test tạo.
import * as supabaseLib from '@supabase/supabase-js';
import { svc, loginToken, vnToday, shiftDay, tally } from './_lib.mjs';

globalThis.supabase = supabaseLib;
const { session } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const st = await import('../js/services/students.js');
const hv = await import('../js/services/homeVisits.js');
const rp = await import('../js/services/reports.js');
const audit = await import('../js/services/audit.js');
const att = await import('../js/services/attendance.js');
const { sb, rpc } = await import('../js/data/supabase.js');

async function loginAs(email) {
  await sb.auth.signOut().catch(() => {});
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

const t = tally(), ok = t.ok;
const TEST_MARK = 'TEST về nhà 014';
const today = vnToday(), started = new Date().toISOString();
const cur = hv.weekendOf(today), next = shiftDay(cur, 7), past = shiftDay(cur, -7);
const WEEKS = [cur, next, past];

ok(hv.weekendOf('2026-12-07') === '2026-12-12' && hv.weekendOf('2026-12-12') === '2026-12-12' && hv.weekendOf('2026-12-13') === '2026-12-12', 'weekendOf: T2/T7/CN → thứ bảy');

// lớp có cán bộ quản lý (quyền sửa về nhà) + GVCN, chưa ai đăng ký ở 3 cuối tuần test
const asg = (await svc.get("assignments?select=class_id,staff:staff_id(id,email,staff_type,user_id,active)&area_code=eq.ve_nha&level=eq.edit")).data
  .filter(a => a.staff.staff_type === 'can_bo_quan_ly' && a.staff.user_id && a.staff.active);
let pick = null;
for (const a of asg) {
  const used = (await svc.get(`home_visits?select=id&class_id=eq.${a.class_id}&weekend=in.(${WEEKS})`)).data.length;
  const cls = (await svc.get(`classes?select=id,name,grade,homeroom:homeroom_staff_id(email,user_id)&id=eq.${a.class_id}`)).data[0];
  if (!used && cls.homeroom?.user_id) { pick = { cbql: a.staff, cls }; break; }
}
if (!pick) { console.log('Không tìm được lớp phù hợp → bỏ qua test.'); process.exit(0); }
const { cbql, cls } = pick;
const otherCbql = (await svc.get(`staff?select=email,id&staff_type=eq.can_bo_quan_ly&active=eq.true&user_id=not.is.null&id=neq.${cbql.id}`)).data
  .find(s => !asg.some(a => a.staff.id === s.id && a.class_id === cls.id));
const monitor = (await svc.get(`staff?select=email,ma_hs&staff_type=eq.lop_truong&active=eq.true&user_id=not.is.null&ma_hs=in.(${(await svc.get(`enrollments?select=ma_hs&class_id=eq.${cls.id}`)).data.map(e => e.ma_hs)})`)).data[0];
const bgh = (await svc.get('staff?select=email&role=eq.principal&active=eq.true&user_id=not.is.null&limit=1')).data[0];
const otherClass = (await svc.get(`assignments?select=class_id&area_code=eq.ve_nha&class_id=neq.${cls.id}&limit=1`)).data[0].class_id;
console.log('Lớp', cls.name, '· cuối tuần', cur, next, past);

try {
  /* ================= Cán bộ quản lý ================= */
  await loginAs(cbql.email);
  ok(session.assignments.some(a => a.class_id === cls.id && a.area_code === 've_nha' && a.level === 'edit'), 'CBQL có quyền sửa "Về nhà" ở lớp');
  const list = await st.listByClass(cls.id);
  const [a, b, c] = list;
  await hv.setHome(cls.id, cur, a.ma_hs, true);
  await hv.setHome(cls.id, cur, b.ma_hs, true);
  await hv.setHome(cls.id, cur, b.ma_hs, true); // tick lại không lỗi
  let g = await hv.listByClass(cls.id, cur);
  ok(Object.keys(g).length === 2 && g[a.ma_hs]?.confirmed_by === session.user.id, 'Tick 2 em, ghi đúng người xác nhận', g);
  await hv.setHome(cls.id, cur, b.ma_hs, false);
  g = await hv.listByClass(cls.id, cur);
  ok(Object.keys(g).length === 1 && g[a.ma_hs], 'Bỏ tick được');
  await hv.setMany(cls.id, next, list.map(s => s.ma_hs), true);
  ok(Object.keys(await hv.listByClass(cls.id, next)).length === list.length, 'Chọn cả lớp cuối tuần sau');
  await hv.setMany(cls.id, next, list.map(s => s.ma_hs), false);
  ok(Object.keys(await hv.listByClass(cls.id, next)).length === 0, 'Bỏ chọn hết');

  await t.rejects(() => hv.setHome(cls.id, past, c.ma_hs, true), /khoá/, 'Không sửa cuối tuần đã qua (giao diện)');
  let r = await sb.from('home_visits').insert({ weekend: past, ma_hs: c.ma_hs, class_id: cls.id });
  ok(!!r.error, 'Không sửa cuối tuần đã qua (database)', r.error?.message);
  r = await sb.from('home_visits').insert({ weekend: shiftDay(next, 7), ma_hs: c.ma_hs, class_id: cls.id });
  ok(!!r.error, 'Không đăng ký trước quá 2 cuối tuần', r.error?.message);
  r = await sb.from('home_visits').insert({ weekend: shiftDay(cur, -1), ma_hs: c.ma_hs, class_id: cls.id });
  ok(!!r.error, 'Ngày không phải thứ bảy bị từ chối', r.error?.message);
  r = await sb.from('home_visits').insert({ weekend: cur, ma_hs: c.ma_hs, class_id: otherClass });
  ok(!!r.error, 'Không đăng ký được cho lớp không phụ trách', r.error?.message);

  /* ================= GVCN (chỉ xem) ================= */
  await loginAs(cls.homeroom.email);
  ok(session.assignments.some(x => x.class_id === cls.id && x.area_code === 've_nha' && x.level === 'view'), 'GVCN có quyền xem "Về nhà"');
  ok(!!(await hv.listByClass(cls.id, cur))[a.ma_hs], 'GVCN xem được danh sách');
  await t.rejects(() => hv.setHome(cls.id, cur, c.ma_hs, true), /quyền/, 'GVCN không tick được (giao diện)');
  r = await sb.from('home_visits').insert({ weekend: cur, ma_hs: c.ma_hs, class_id: cls.id });
  ok(!!r.error, 'GVCN không tick được (database)', r.error?.message);
  r = await sb.from('home_visits').delete().eq('class_id', cls.id).eq('weekend', cur).select();
  ok(!r.data?.length, 'GVCN không xoá được', r.data);

  /* ================= chỉ tính về nhà khi BẢO VỆ QUÉT RA (014) ================= */
  const fri = shiftDay(cur, -1), sun = shiftDay(cur, 1), mon = shiftDay(cur, 2), wed = shiftDay(cur, -3);
  const away = async (fn, d, slot) => !!(await rpc(fn, { p_class: cls.id, p_date: d, [fn === 'att_day' ? 'p_session' : 'p_meal']: slot })).leaves[a.ma_hs];
  ok(!(await away('att_day', cur, 'sang')) && !(await away('meal_day', fri, 'toi')), 'Chỉ tick tên: CHƯA tính về nhà');
  ok(!(await att.getDay(cls.id, cur, 'sang')).leaves[a.ma_hs], 'getDay: chỉ tick tên chưa tính về nhà');
  // bảo vệ quét ra 15:00 thứ Sáu (ghi thẳng bằng svc, đánh dấu reason để dọn)
  const tripIns = await svc.post('gate_trips', { ma_hs: a.ma_hs, class_id: cls.id, basis: 'home', weekend: cur, reason: TEST_MARK,
    out_at: fri + 'T15:00:00+07:00' });
  ok(tripIns.ok, 'Ghi lượt ra cổng thử', tripIns.data);
  ok(!(await away('att_day', fri, 'sang')) && await away('att_day', fri, 'chieu') && await away('att_day', cur, 'sang') && await away('att_day', sun, 'toi') && !(await away('att_day', mon, 'sang')),
    'Điểm danh: có phép từ buổi lúc quét ra (chiều T6) tới hết CN');
  ok(!(await away('meal_day', fri, 'trua')) && await away('meal_day', fri, 'toi') && await away('meal_day', sun, 'toi') && !(await away('meal_day', mon, 'sang')),
    'Giờ ăn: cắt cơm từ bữa bắt đầu sau lúc quét ra (ăn trưa rồi mới về) tới hết CN');
  const lvA = (await att.getDay(cls.id, cur, 'sang')).leaves[a.ma_hs];
  ok(lvA?.home && (await att.getDay(cls.id, cur, 'sang')).stats.ex >= 1, 'getDay: đã quét ra → vắng có phép', lvA);
  const grid = await att.weekGrid(cls.id, [wed, fri, cur, sun, mon], 'chieu');
  ok(grid.cells[wed][a.ma_hs] === 'pending' && grid.cells[fri][a.ma_hs] === 'excused' && grid.cells[sun][a.ma_hs] === 'excused' && grid.cells[mon][a.ma_hs] === 'pending' && grid.cells[cur][b.ma_hs] === 'pending',
    'Bảng 7 ngày: đúng các buổi về nhà', [grid.cells[wed][a.ma_hs], grid.cells[fri][a.ma_hs], grid.cells[mon][a.ma_hs]]);
  // quét trở lại 15:00 thứ Bảy → từ buổi tối T7 là học sinh bình thường
  await svc.patch(`gate_trips?reason=eq.${encodeURIComponent(TEST_MARK)}`, { in_at: cur + 'T15:00:00+07:00' });
  ok(await away('att_day', cur, 'chieu') && !(await away('att_day', cur, 'toi')) && !(await away('att_day', sun, 'sang')), 'Quét trở lại: hết tính về nhà từ buổi sau');
  await svc.patch(`gate_trips?reason=eq.${encodeURIComponent(TEST_MARK)}`, { in_at: null });
  // ra sớm từ thứ Tư (quét được mọi ngày) → có phép từ chiều T4
  await svc.patch(`gate_trips?reason=eq.${encodeURIComponent(TEST_MARK)}`, { out_at: wed + 'T14:00:00+07:00' });
  ok(!(await away('att_day', wed, 'sang')) && await away('att_day', wed, 'chieu') && await away('att_day', shiftDay(wed, 1), 'sang'), 'Ra sớm giữa tuần: tính từ lúc quét ra');

  /* ================= Lớp trưởng (thấy để điểm danh) / cán bộ khác (không thấy) ================= */
  if (monitor) {
    const mclass = (await svc.get(`enrollments?select=class_id,school_years!inner(is_current)&ma_hs=eq.${monitor.ma_hs}&school_years.is_current=eq.true`)).data[0]?.class_id;
    if (mclass === cls.id) {
      await loginAs(monitor.email);
      ok(!!(await rpc('att_day', { p_class: cls.id, p_date: cur, p_session: 'sang' })).leaves[a.ma_hs], 'Lớp trưởng thấy em về nhà khi điểm danh');
    }
  }
  for (const [who, email] of [['Cán bộ quản lý khác', otherCbql?.email]]) {
    if (!email) continue;
    await loginAs(email);
    const rows = (await sb.from('home_visits').select('id').eq('class_id', cls.id)).data;
    ok(rows.length === 0, who + ' không thấy danh sách về nhà của lớp', rows.length);
  }

  /* ================= Ban giám hiệu ================= */
  await loginAs(bgh.email);
  await hv.setHome(cls.id, past, c.ma_hs, true);
  ok(!!(await hv.listByClass(cls.id, past))[c.ma_hs], 'BGH sửa được cuối tuần đã qua');
  const sa = (await rpc('school_attendance', { p_date: cur })).find(x => x.class_id === cls.id && x.session === 'sang');
  ok(sa?.excused >= 1 && sa.excused + sa.pending + sa.present + sa.unexcused === sa.total, 'Tổng quan BGH: về nhà tính vắng có phép', sa);
  const smr = (await rpc('school_meals', { p_date: cur })).find(x => x.class_id === cls.id && x.meal === 'trua');
  ok(smr?.skip >= 1, 'Tổng quan BGH: về nhà tính cắt cơm', smr);
  const school = await hv.schoolWeekend(cur);
  ok(school.some(x => x.ma_hs === a.ma_hs && x.full_name === a.full_name), 'BGH thấy toàn trường kèm tên');

  const one = await rp.homeVisitsReport({ weekend: cur, scope: cls.id });
  ok(one.sheets[0].rows.length === 1 && one.sheets[0].rows[0][2] === a.full_name, 'Excel 1 lớp: chi tiết tên học sinh', one.sheets[0].rows);
  ok(one.sheets[1].rows.length === list.length - 1, 'Excel 1 lớp: danh sách ở lại trường');
  const blk = await rp.homeVisitsReport({ weekend: cur, scope: 'g:' + cls.grade });
  const row = blk.sheets[0].rows.find(x => x[0] === cls.name);
  ok(row && row[3] >= 1 && blk.sheets[0].rows.every(x => x[0] !== cls.name || x[2] === list.length), 'Excel khối: lớp kèm số lượng', row);
  const tot = blk.sheets[0].rows.at(-1);
  ok(/^TỔNG KHỐI/.test(tot[0]) && tot[3] === blk.sheets[0].rows.slice(0, -1).reduce((s, x) => s + x[3], 0), 'Excel khối: dòng tổng đúng');
  const allR = await rp.homeVisitsReport({ weekend: cur, scope: '' });
  ok(allR.sheets[0].rows.length === session.classes.length + 1, 'Excel toàn trường: mọi lớp + dòng tổng');

  const feed = await audit.feed({ from: today, to: today, group: 'home' });
  ok(feed.some(x => /Xác nhận về nhà/.test(x.text)) && feed.some(x => /Bỏ xác nhận về nhà/.test(x.text)), 'Nhật ký ghi tick / bỏ tick', feed.slice(0, 3).map(x => x.text));
} finally {
  await svc.del(`gate_trips?reason=eq.${encodeURIComponent(TEST_MARK)}`);
  await svc.del(`audit_log?table_name=eq.gate_trips&at=gte.${encodeURIComponent(started)}`);
  await svc.del(`home_visits?class_id=eq.${cls.id}&weekend=in.(${WEEKS})`);
  await svc.del(`audit_log?table_name=eq.home_visits&at=gte.${encodeURIComponent(started)}`);
  await sb.auth.signOut().catch(() => {});
}
t.done();

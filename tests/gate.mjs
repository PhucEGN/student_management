// Test BẢO VỆ quét cổng (012) trên Supabase THẬT: `npm run test:gate`
// - Đăng nhập bằng TÊN, mật khẩu chỉ gồm số (như số điện thoại); chế độ Bảo vệ không thấy dữ liệu khác.
// - Quét lần 1 = ra cổng, lần 2 = trở lại; ngoài danh sách cần lý do; thẻ cũ; quét lại quá nhanh; huỷ quét nhầm.
// - Học sinh về nhà đã trở lại cổng → từ buổi / bữa sau đó không còn tính có phép.
// An toàn với dữ liệu thật: chỉ xoá đúng những gì test tạo; mật khẩu bảo vệ được trả lại như cũ.
import fs from 'node:fs';
import path from 'node:path';
import * as supabaseLib from '@supabase/supabase-js';
import { ROOT, svc, http, SECRET, loginToken, vnToday, shiftDay, tally } from './_lib.mjs';

globalThis.supabase = supabaseLib;
const { session, isGuard } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const gate = await import('../js/services/gate.js');
const hv = await import('../js/services/homeVisits.js');
const att = await import('../js/services/attendance.js');
const { sb, rpc } = await import('../js/data/supabase.js');

async function loginAs(email) {
  await sb.auth.signOut().catch(() => {});
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

const t = tally(), ok = t.ok;
const today = vnToday(), started = new Date().toISOString();
const guards = (await svc.get('staff?select=id,email,full_name,user_id,phone&staff_type=eq.bao_ve&active=eq.true&user_id=not.is.null&order=full_name')).data;
if (guards.length < 2) { console.log('Cần ít nhất 2 tài khoản bảo vệ → bỏ qua.'); process.exit(0); }
const [g1, g2] = guards;
const bgh = (await svc.get('staff?select=email&role=eq.principal&active=eq.true&user_id=not.is.null&limit=1')).data[0];
// 3 học sinh của 1 lớp đang không ở ngoài cổng, không có phép hôm nay
const cls = (await svc.get('classes?select=id,name&name=eq.6A1')).data[0];
const kids = (await svc.get(`enrollments?select=ma_hs,students!inner(full_name,card_version,status)&class_id=eq.${cls.id}&students.status=eq.dang_hoc&order=ma_hs`)).data;
const busy = new Set((await svc.get('gate_trips?select=ma_hs&in_at=is.null')).data.map(x => x.ma_hs)
  .concat((await svc.get(`leave_requests?select=ma_hs&status=eq.approved&from_date=lte.${today}&to_date=gte.${today}`)).data.map(x => x.ma_hs)));
const [A, B, C] = kids.filter(k => !busy.has(k.ma_hs)).map(k => ({ ma: k.ma_hs, name: k.students.full_name, v: k.students.card_version }));
const past = shiftDay(hv.weekendOf(today), -7);  // cuối tuần trước (thứ bảy)
console.log('Bảo vệ', g1.full_name, '+', g2.full_name, '· lớp', cls.name, '· cuối tuần trước', past);

// mật khẩu tạm hiện tại của g1 (để trả lại sau khi thử mật khẩu toàn số)
const csvDir = path.join(ROOT, 'scripts/output');
const csv = fs.readdirSync(csvDir).filter(f => f.startsWith('bao-ve-')).sort().pop();
const oldPw = csv && fs.readFileSync(path.join(csvDir, csv), 'utf8').split(/\r?\n/).map(l => l.split('","').map(x => x.replace(/^\W*"|"$/g, '')))
  .find(r => r[0] === g1.full_name)?.[2];
const created = { leave: null, home: null, trips: [] };

try {
  /* ================= đăng nhập bằng tên, mật khẩu toàn số ================= */
  const digits = '09' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const r0 = await http('PUT', '/auth/v1/admin/users/' + g1.user_id, { key: SECRET, body: { password: digits } });
  ok(r0.ok, 'Supabase chấp nhận mật khẩu chỉ gồm số', r0.data?.msg || r0.data?.message);
  if (r0.ok) {
    await auth.login(g1.full_name, digits);
    ok(isGuard() && session.user.id === g1.id, 'Đăng nhập bằng họ tên có dấu ("' + g1.full_name + '")');
    await auth.logout();
    await auth.login(g1.email.split('@')[0].toUpperCase(), digits);
    ok(session.user?.id === g1.id, 'Đăng nhập bằng tên viết liền, không phân biệt hoa thường');
    await auth.logout();
    await t.rejects(() => auth.login(g1.full_name, '0000000000'), /không đúng/, 'Sai mật khẩu: báo lỗi');
  }

  /* ================= chế độ bảo vệ: chỉ quét cổng ================= */
  await loginAs(g1.email);
  ok(isGuard() && !session.user.must_change_password, 'Tài khoản bảo vệ, không bắt đổi mật khẩu');
  ok(session.classes.length === 0 && session.assignments.length === 0, 'Bảo vệ không có lớp / phân công nào');
  for (const tb of ['students', 'enrollments', 'attendance_sessions', 'home_visits', 'leave_requests', 'violations', 'meal_sessions']) {
    const rows = (await sb.from(tb).select('*').limit(5)).data || [];
    ok(rows.length === 0, 'Bảo vệ không đọc được bảng ' + tb, rows.length);
  }
  let r = await sb.from('gate_trips').insert({ ma_hs: A.ma, class_id: cls.id, reason: 'test tự ghi' });
  ok(!!r.error, 'Bảo vệ không tự ghi thẳng vào bảng (chỉ qua quét)', r.error?.message);
  await t.rejects(() => rpc('att_day', { p_class: cls.id, p_date: today, p_session: 'sang' }), /quyền/, 'Bảo vệ không xem được điểm danh');

  /* ---------- ngoài danh sách ---------- */
  let s = await gate.scan(A.ma, A.v);
  ok(s.warn === 'not_listed' && s.student.full_name === A.name && s.student.class_name === cls.name, 'Không có trong danh sách: báo cho bảo vệ, chưa ghi gì', s);
  ok((await svc.get(`gate_trips?ma_hs=eq.${A.ma}&in_at=is.null`)).data.length === 0, 'Không cho ra = không ghi lượt nào');
  s = await gate.scan(A.ma, A.v, { reason: 'test Phụ huynh đón' });
  ok(s.dir === 'out' && !s.basis && s.reason === 'test Phụ huynh đón', 'Ghi lý do → cho ra cổng', s);
  created.trips.push(s.id);
  s = await gate.scan(A.ma, A.v);
  ok(s.warn === 'recent', 'Quét lại ngay: hỏi lại cho chắc');
  s = await gate.scan(A.ma, A.v, { force: true });
  ok(s.dir === 'in', 'Xác nhận → trở lại trường', s);

  /* ---------- thẻ cũ, nhập tay, mã sai ---------- */
  s = await gate.scan(B.ma, B.v + 5);
  ok(s.warn === 'old_card', 'Thẻ cũ bị khoá');
  ok(gate.readCode('HSNT|' + B.ma + '|v' + B.v)?.version === B.v && gate.readCode('xin chao') === null && gate.readCode(B.ma, true)?.version === null, 'Đọc mã QR / mã nhập tay');
  await t.rejects(() => gate.scan('khong-co-ma', null), /Không tìm thấy/, 'Mã HS không tồn tại');

  /* ---------- có phiếu phép hôm nay → ra luôn ---------- */
  const lv = (await http('POST', '/rest/v1/leave_requests', { key: SECRET, prefer: 'return=representation',
    body: { ma_hs: B.ma, class_id: cls.id, from_date: today, to_date: today, reason: 'test cổng', status: 'approved' } })).data[0];
  created.leave = lv.id;
  s = await gate.scan(B.ma, null);
  ok(s.dir === 'out' && s.basis === 'leave', 'Có phiếu phép hôm nay: ra cổng không cần lý do (nhập tay mã HS)', s);
  created.trips.push(s.id);

  const b = await gate.board();
  ok(b.out.some(x => x.ma_hs === B.ma) && b.back.some(x => x.ma_hs === A.ma), 'Bảng cổng: đang ở ngoài / đã trở lại');

  /* ---------- huỷ quét nhầm ---------- */
  await loginAs(g2.email);
  await t.rejects(() => gate.undo(created.trips[1]), /chính bạn/, 'Bảo vệ khác không huỷ được lượt của người khác');
  s = await gate.scan(C.ma, C.v, { reason: 'test quét nhầm' });
  created.trips.push(s.id);
  await gate.undo(s.id);
  ok((await svc.get(`gate_trips?id=eq.${s.id}`)).data.length === 0, 'Bảo vệ huỷ được lượt ra do mình vừa quét');

  /* ---------- GVCN thấy "đã ra cổng" khi điểm danh ---------- */
  const gv = (await svc.get(`classes?select=homeroom:homeroom_staff_id(email,user_id)&id=eq.${cls.id}`)).data[0].homeroom;
  if (gv?.user_id) {
    await loginAs(gv.email);
    const d = await att.getDay(cls.id, today, 'sang');
    ok(d.gate[B.ma]?.basis === 'leave' && !d.gate[A.ma], 'Điểm danh: biết em nào đang ở ngoài cổng', d.gate);
  }

  /* ================= về nhà + đã trở lại → hết "có phép" ================= */
  await loginAs(bgh.email);
  await t.rejects(() => gate.scan(C.ma, C.v, { reason: 'test BGH quét' }), /Chỉ bảo vệ/, 'Ban giám hiệu KHÔNG quét được cho học sinh ra cổng');
  ok((await gate.board()).out.some(x => x.ma_hs === B.ma), 'Ban giám hiệu vẫn xem được bảng cổng');
  await hv.setHome(cls.id, past, C.ma, true);
  created.home = true;
  const fri = shiftDay(past, -1), sun = shiftDay(past, 1);
  const ins = await http('POST', '/rest/v1/gate_trips', { key: SECRET, prefer: 'return=representation',
    body: { ma_hs: C.ma, class_id: cls.id, basis: 'home', weekend: past, out_at: fri + 'T14:00:00+07:00', in_at: past + 'T15:00:00+07:00' } });
  created.trips.push(ins.data[0].id);
  const away = async (fn, d, slot) => !!(await rpc(fn, { p_class: cls.id, p_date: d, [fn === 'att_day' ? 'p_session' : 'p_meal']: slot })).leaves[C.ma];
  ok(await away('att_day', fri, 'toi') && await away('att_day', past, 'sang') && await away('meal_day', past, 'trua'), 'Trước giờ trở lại (T7 15:00): vẫn có phép');
  ok(!(await away('att_day', past, 'toi')) && !(await away('att_day', sun, 'sang')) && !(await away('meal_day', past, 'toi')), 'Sau khi trở lại: học sinh bình thường (không còn có phép / cắt cơm)');
  const grid = await att.weekGrid(cls.id, [fri, past, sun], 'toi');
  ok(grid.cells[fri][C.ma] !== 'pending' && grid.cells[sun][C.ma] !== 'excused', 'Bảng 7 ngày tính giống database', [grid.cells[fri][C.ma], grid.cells[sun][C.ma]]);
  const rows = (await rpc('report_absences', { p_from: fri, p_to: sun })).filter(x => x.ma_hs === C.ma);
  ok(rows.every(x => x.status !== 'excused' || x.leave_reason !== 'Về nhà cuối tuần' || x.date < past || (x.date === past && x.session !== 'toi')), 'Báo cáo vắng: không tính về nhà sau khi đã trở lại', rows);

  const one = await (await import('../js/services/reports.js')).homeVisitsReport({ weekend: past, scope: cls.id });
  const rowC = one.sheets[0].rows.find(x => x[1] === C.ma);
  ok(rowC && rowC[6] && rowC[7], 'Excel lớp: có giờ ra cổng / trở lại', rowC);
  ok(one.sheets.every(sh => sh.rows.every(x => x.length === sh.head.length)), 'Excel: đủ cột');
  const all = await (await import('../js/services/reports.js')).homeVisitsReport({ weekend: past, scope: '' });
  ok(all.sheets[0].head.includes('Đã trở lại') && all.sheets.every(sh => sh.rows.every(x => x.length === sh.head.length)), 'Excel toàn trường: cột ra cổng / trở lại');

  /* ---------- quét về nhà cuối tuần LUÔN MỞ (014): ngày thường cũng ghi "về nhà" ---------- */
  const curW = hv.weekendOf(today);
  const hadA = (await svc.get(`home_visits?select=id&weekend=eq.${curW}&ma_hs=eq.${A.ma}`)).data.length > 0;
  if (!hadA) { await hv.setHome(cls.id, curW, A.ma, true); created.homeNow = true; }
  await loginAs(g1.email);
  ok((await gate.board()).waiting.some(x => x.ma_hs === A.ma), 'Đã tick, chưa quét: nằm trong "chờ ra cổng"');
  s = await gate.scan(A.ma, A.v);
  ok(s.dir === 'out' && s.basis === 'home' && s.weekend === curW, 'Có tên trong danh sách cuối tuần này: quét hôm nay (mọi ngày) ghi về nhà', s);
  created.trips.push(s.id);
  ok(!(await gate.board()).waiting.some(x => x.ma_hs === A.ma), 'Quét ra rồi: hết "chờ ra cổng"');
  s = await gate.scan(A.ma, A.v, { force: true });
  ok(s.dir === 'in', 'Quét lần 2: trở lại trường');
  await loginAs(bgh.email);

  /* ---------- không giao phân công cho bảo vệ ---------- */
  r = await sb.from('assignments').insert({ staff_id: g1.id, class_id: cls.id, area_code: 'diem_danh', level: 'edit' });
  ok(!!r.error && /Bảo vệ/.test(r.error.message), 'Không giao được phân công lớp cho bảo vệ', r.error?.message);
} finally {
  for (const id of created.trips) await svc.del(`gate_trips?id=eq.${id}`);
  await svc.del(`gate_trips?ma_hs=in.(${[A.ma, B.ma, C.ma]})&out_at=gte.${encodeURIComponent(started)}`);
  if (created.leave) await svc.del(`leave_requests?id=eq.${created.leave}`);
  if (created.home) await svc.del(`home_visits?weekend=eq.${past}&ma_hs=eq.${C.ma}`);
  if (created.homeNow) await svc.del(`home_visits?weekend=eq.${hv.weekendOf(today)}&ma_hs=eq.${A.ma}`);
  await svc.del(`audit_log?table_name=in.(gate_trips,home_visits,leave_requests)&at=gte.${encodeURIComponent(started)}`);
  if (oldPw) await http('PUT', '/auth/v1/admin/users/' + g1.user_id, { key: SECRET, body: { password: oldPw } });
  else console.log('  ! Không tìm thấy mật khẩu cũ của', g1.full_name, '— chạy lại scripts/tao_bao_ve.mjs để đặt mật khẩu.');
  await sb.auth.signOut().catch(() => {});
}
t.done();

// Chạy các service của web (js/services/*) trên Supabase THẬT bằng tài khoản thật: `npm test`
// Mô phỏng đúng những gì trang web làm: GVCN 5A1, Cán bộ quản lý 5A1, Hiệu trưởng.
// Dữ liệu thử được ghi vào HÔM NAY ở lớp 5A1 và tự dọn sạch khi kết thúc.
import * as supabaseLib from '@supabase/supabase-js';
import { svc, http, SECRET, loginToken, loadAccounts, findAccount, vnToday, shiftDay, tally, cleanup } from './_lib.mjs';

globalThis.supabase = supabaseLib; // trên web, thư viện được nạp bằng thẻ <script>

const { session } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const st = await import('../js/services/students.js');
const att = await import('../js/services/attendance.js');
const leaves = await import('../js/services/leaves.js');
const meals = await import('../js/services/meals.js');
const vio = await import('../js/services/violations.js');
const cards = await import('../js/services/cards.js');
const cls = await import('../js/services/classes.js');
const cal = await import('../js/services/calendar.js');
const staff = await import('../js/services/staff.js');
const { sb } = await import('../js/data/supabase.js');

/** Đăng nhập như trên web nhưng bằng mã dùng 1 lần (không cần biết mật khẩu người dùng đã đổi). */
async function loginAs(email) {
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

const accounts = loadAccounts();
const acc = re => findAccount(accounts, re);
const t = tally(), ok = t.ok;
const today = vnToday(), started = new Date().toISOString();
const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const TEST_MA = 'TEST-9999';

const classId = (await svc.get('classes?select=id&name=eq.5A1')).data[0].id;
let card0 = null, typeId = null, offId = null;

try {
  /* ================= GVCN ================= */
  await loginAs(acc(/^GVCN 5A1$/).email);
  ok(session.user && session.classes.length === 1 && session.classes[0].name === '5A1', 'GVCN đăng nhập, chỉ có lớp 5A1', session.classes.map(c => c.name));
  ok(session.settings.attendance_sessions?.length === 3 && session.year?.name, 'Nạp cấu hình và năm học', session.settings);
  ok(Object.keys(session.directory).length >= 47, 'Nạp danh bạ tên cán bộ', Object.keys(session.directory).length);

  const list = await st.listByClass(classId);
  ok(list.length > 10, 'Danh sách lớp', list.length);
  const [a, b, c, d] = list;
  card0 = a.ma_hs;

  let day = await att.getDay(classId, today, 'sang');
  ok(day.status === 'dang_lam' && day.stats.pend === list.length, 'Buổi sáng chưa điểm danh', day.stats);
  let r = await att.markPresent(classId, today, 'sang', a.ma_hs);
  ok(r.time, 'Quét thẻ có mặt', r);
  r = await att.markPresent(classId, today, 'sang', a.ma_hs);
  ok(r.already, 'Quét lại báo "đã điểm danh"', r);
  await att.setAbsence(classId, today, 'sang', b.ma_hs, 'unexcused');
  await leaves.create({ ma_hs: c.ma_hs, class_id: classId, from_date: today, to_date: today, reason: 'test ốm' });
  day = await att.getDay(classId, today, 'sang');
  ok(day.stats.p === 1 && day.stats.un === 1 && day.stats.ex === 1, 'Thống kê: 1 có mặt, 1 không lý do, 1 có phép', day.stats);
  await t.rejects(() => att.submit(classId, today, 'sang'), /chưa xác nhận/, 'Chưa xác nhận hết thì không gửi được');
  for (const s of list.slice(3)) await att.setAbsence(classId, today, 'sang', s.ma_hs, 'excused');
  await att.submit(classId, today, 'sang');
  day = await att.getDay(classId, today, 'sang');
  ok(day.status === 'da_gui' && day.session.submitted_by === session.user.id, 'Gửi báo cáo buổi sáng', day.session);
  await t.rejects(() => att.markPresent(classId, today, 'sang', d.ma_hs), /đã gửi/, 'Buổi đã gửi thì không quét được');
  await att.reopen(classId, today, 'sang');
  await att.unmark(classId, today, 'sang', a.ma_hs);
  day = await att.getDay(classId, today, 'sang');
  ok(day.status === 'dang_lam' && !day.rec[a.ma_hs], 'Mở lại và huỷ lượt quét', day.status);

  await t.rejects(() => att.skip(classId, today, ['chieu'], ''), /lý do/, 'Không điểm danh phải có lý do');
  ok(await att.skip(classId, today, ['chieu', 'toi'], 'test tham quan') === 2, 'Báo không điểm danh 2 buổi');
  day = await att.getDay(classId, today, 'chieu');
  ok(day.status === 'khong_diem_danh' && day.session.skip_reason === 'test tham quan', 'Buổi chiều: không điểm danh', day.session);
  await att.unskip(classId, today, 'toi');
  ok((await att.getDay(classId, today, 'toi')).status === 'dang_lam', 'Huỷ "không điểm danh" buổi tối');
  const dates = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6));
  const g = await att.weekGrid(classId, dates, 'chieu');
  ok(g.cells[today][a.ma_hs] === 'skip' && g.cells[dates[0]][a.ma_hs] === 'pending', 'Bảng tuần', g.cells[today][a.ma_hs]);
  await t.rejects(() => att.markPresent(classId, shiftDay(today, -1), 'sang', a.ma_hs), /khoá/, 'Không sửa được ngày hôm qua');

  const long = await leaves.create({ ma_hs: d.ma_hs, class_id: classId, from_date: today, to_date: shiftDay(today, 5), reason: 'test về quê' });
  ok(long.status === 'pending' && long.no, 'Phép 6 ngày: chờ Hiệu trưởng duyệt', long);
  await t.rejects(() => leaves.create({ ma_hs: d.ma_hs, class_id: classId, from_date: shiftDay(today, -1), to_date: today, reason: 'test' }), /hôm nay/, 'Không lập phép cho ngày đã qua');
  ok((await leaves.listByClass(classId)).length >= 2, 'Danh sách phép của lớp');

  ok(await cards.reissue(a.ma_hs, classId) === 2, 'Cấp lại thẻ: phiên bản 2');
  const fresh = await st.listByClass(classId);
  const pa = cards.parseCard('HSNT|' + a.ma_hs + '|v1', fresh, { className: '5A1' });
  ok(pa.err && /Thẻ cũ/.test(pa.err.title), 'Thẻ cũ bị từ chối', pa);

  ok(Array.isArray(await vio.listByClass(classId)), 'GVCN xem được vi phạm lớp mình');
  await t.rejects(() => vio.create({ ma_hs: a.ma_hs, class_id: classId, type_id: 'x' }), /quyền/, 'GVCN không ghi vi phạm');
  ok((await meals.getMeal(classId, today, 'trua')).students.length === list.length, 'GVCN xem được giờ ăn');
  await t.rejects(() => meals.scan(classId, today, 'trua', a.ma_hs), /quyền/, 'GVCN không quét giờ ăn');
  await t.rejects(() => att.schoolDay(today), /Hiệu trưởng/, 'GVCN không xem tổng hợp toàn trường');
  await auth.logout();
  ok(session.user === null, 'Đăng xuất');

  /* ================= Cán bộ quản lý ================= */
  const cbAcc = acc(/Quản lý 5A1, 5A4/);
  await loginAs(cbAcc.email);
  ok(session.classes.map(x => x.name).join() === '5A1,5A4', 'Cán bộ quản lý: lớp 5A1, 5A4', session.classes.map(x => x.name));
  r = await meals.scan(classId, today, 'trua', a.ma_hs);
  ok(r.dir === 'in', 'Quét vào phòng ăn', r);
  r = await meals.scan(classId, today, 'trua', a.ma_hs);
  ok(r.warn === 'recent', 'Quét lại ngay: cảnh báo vừa vào', r);
  r = await meals.scan(classId, today, 'trua', a.ma_hs, { ignoreRecent: true });
  ok(r.dir === 'out', 'Quét ra', r);
  r = await meals.scan(classId, today, 'trua', a.ma_hs);
  ok(r.warn === 'done', 'Đã ăn xong', r);
  await meals.scan(classId, today, 'trua', b.ma_hs);
  await meals.toggleSkip(classId, today, 'trua', d.ma_hs);
  let m = await meals.getMeal(classId, today, 'trua');
  ok(m.stats.done === 1 && m.stats.inside === 1 && m.stats.skip >= 2, 'Thống kê bữa trưa (phép tính là cắt cơm)', m.stats);
  await t.rejects(() => meals.close(classId, today, 'trua'), /chưa quét ra/, 'Còn học sinh trong phòng ăn thì chưa chốt');
  ok((await meals.markOut(classId, today, 'trua', b.ma_hs))?.time, 'Cho ra (quên thẻ)');
  await meals.close(classId, today, 'trua');
  m = await meals.getMeal(classId, today, 'trua');
  ok(m.closed && m.ms.closed_by === session.user.id, 'Chốt bữa', m.ms);
  await t.rejects(() => meals.scan(classId, today, 'trua', c.ma_hs), /đã chốt/, 'Bữa đã chốt không quét được');
  await meals.reopen(classId, today, 'trua');
  await meals.undoIn(classId, today, 'trua', b.ma_hs);
  ok(!(await meals.getMeal(classId, today, 'trua')).logs[b.ma_hs], 'Mở lại bữa, huỷ lượt vào');

  const types = await vio.listTypes();
  ok(types.length >= 11, 'Danh mục lỗi', types.length);
  const created = await vio.create({ ma_hs: a.ma_hs, class_id: classId, type_id: types[0].id, note: 'test có ảnh', photo: TINY_JPEG });
  await vio.create({ ma_hs: b.ma_hs, class_id: classId, type_id: types[1].id, note: 'test không ảnh' });
  let vl = await vio.listByClass(classId, { from: today, to: today });
  const withPhoto = vl.find(x => x.id === created.id);
  ok(vl.length === 2 && withPhoto?.type_name === types[0].name && withPhoto.recorder_name === session.user.full_name, 'Ghi 2 biên bản, có tên loại lỗi + người ghi', withPhoto);
  ok(withPhoto?.photo && (await fetch(withPhoto.photo)).ok, 'Ảnh bằng chứng tải được qua link tạm', withPhoto?.photo?.slice(0, 60));
  await vio.remove(created.id);
  vl = await vio.listByClass(classId, { from: today, to: today });
  const objs = await http('POST', '/storage/v1/object/list/violation-photos', { key: SECRET, body: { prefix: classId } });
  ok(vl.length === 1 && Array.isArray(objs.data) && !objs.data.some(o => o.name.startsWith(created.id)), 'Xoá biên bản (kèm ảnh)', objs.data);
  await t.rejects(() => att.getDay(classId, today, 'sang'), /quyền/, 'Cán bộ quản lý không xem điểm danh');
  await t.rejects(() => leaves.create({ ma_hs: a.ma_hs, class_id: classId, from_date: today, to_date: today, reason: 'test' }), /quyền/, 'Cán bộ quản lý không lập phép');
  await auth.logout();

  /* ================= Hiệu trưởng ================= */
  const htAcc = acc(/^Hiệu trưởng$/);
  await loginAs(htAcc.email);
  ok(session.user.role === 'principal' && session.classes.length === 32, 'Hiệu trưởng: 32 lớp', session.classes.length);

  const sd = await att.schoolDay(today);
  const row = sd.find(x => x.cls.id === classId);
  ok(sd.length === 32 && row.sessions.sang.stats.un === 1 && row.sessions.chieu.status === 'khong_diem_danh', 'Tổng hợp điểm danh toàn trường', row?.sessions);
  const sm = await meals.schoolMeals(today);
  ok(sm.find(x => x.cls.id === classId).meals.trua.started, 'Tổng hợp giờ ăn toàn trường');
  const skips = await att.listSkips({ from: today });
  ok(skips.some(s => s.class_name === '5A1' && s.by_name), 'Danh sách buổi không điểm danh (kèm tên lớp, người báo)', skips[0]);

  const pend = await leaves.listAll({ status: 'pending' });
  const mine = pend.find(l => l.id === long.id);
  ok(mine?.student_name && mine.class_name === '5A1', 'Phép chờ duyệt (kèm tên học sinh, lớp)', mine);
  await leaves.decide(long.id, true);
  await t.rejects(() => leaves.decide(long.id, false), /chờ duyệt/, 'Phiếu đã duyệt không duyệt lại được');
  day = await att.getDay(classId, today, 'sang');
  ok(day.leaves[d.ma_hs], 'Phép vừa duyệt được tính vào điểm danh');

  const rep = await vio.report({ from: today, to: today });
  ok(rep.some(v => v.class_name === '5A1' && v.student_name), 'Báo cáo vi phạm toàn trường', rep.length);
  const detailed = await cls.listClassesDetailed();
  ok(detailed.length === 32 && detailed.reduce((n, x) => n + x.size, 0) > 1000 && detailed.find(x => x.id === classId).homeroom_name,
    'Danh sách lớp kèm sĩ số và GVCN (đọc quá 1000 dòng)', detailed.reduce((n, x) => n + x.size, 0));

  const adm = await st.listByClass(classId, { includeInactive: true });
  ok(adm.length >= list.length, 'Hiệu trưởng xem cả học sinh đã nghỉ');
  const other = session.classes.find(x => x.name === '5A4').id;
  await st.addStudent({ ma_hs: TEST_MA, full_name: 'Học Sinh Thử', gender: 'Nam', ethnicity: 'Kinh', class_id: classId });
  await t.rejects(() => st.addStudent({ ma_hs: TEST_MA, full_name: 'X', class_id: classId }), /đã tồn tại/, 'Mã HS trùng bị từ chối');
  await st.moveClass(TEST_MA, other);
  ok((await st.listByClass(other)).some(s => s.ma_hs === TEST_MA), 'Thêm học sinh rồi chuyển lớp');
  await st.setStatus(TEST_MA, 'da_nghi');
  ok(!(await st.listByClass(other)).some(s => s.ma_hs === TEST_MA), 'Học sinh đã nghỉ không còn trong danh sách điểm danh');

  await vio.addType('Lỗi thử nghiệm');
  typeId = (await vio.listTypes({ all: true })).find(x => x.name === 'Lỗi thử nghiệm')?.id;
  await t.rejects(() => vio.addType('lỗi thử nghiệm'), /đã có/, 'Không thêm trùng loại lỗi');
  await vio.updateType(typeId, { active: false });
  ok(!(await vio.listTypes()).some(x => x.id === typeId), 'Ngừng dùng loại lỗi');
  const usage = await vio.listTypes({ all: true, withUsage: true });
  ok(usage.find(x => x.id === types[1].id)?.used >= 1 && usage.find(x => x.id === typeId)?.used === 0, 'Đếm số biên bản theo loại lỗi');
  await t.rejects(() => vio.removeType(types[1].id), /đã có biên bản/, 'Không xoá được loại lỗi đã có biên bản');
  await vio.removeType(typeId);
  ok(!(await vio.listTypes({ all: true })).some(x => x.id === typeId), 'Xoá loại lỗi chưa dùng');
  typeId = null;

  await cal.addOff({ date: shiftDay(today, 1), reason: 'test nghỉ lễ' });
  offId = (await cal.listOff({ from: today })).find(o => o.reason === 'test nghỉ lễ')?.id;
  ok((await cal.getOff(shiftDay(today, 1), 'sang', classId))?.reason === 'test nghỉ lễ', 'Lịch nghỉ toàn trường áp dụng cho lớp');
  await cal.removeOff(offId); offId = null;

  const all = await staff.listStaff();
  ok(all.length >= 47 && all.some(s => s.role === 'principal'), 'Danh sách cán bộ', all.length);
  const gvRow = all.find(s => s.id === session.classes.find(x => x.id === classId).homeroom_staff_id);
  const asg = await staff.listAssignments(gvRow.id);
  ok(asg.length === 6, 'Phân công của GVCN 5A1 (3 sửa + 3 xem)', asg.length);
  await staff.setAssignment(gvRow.id, other, 'vi_pham', 'view');
  ok((await staff.listAssignments(gvRow.id)).length === asg.length + 1, 'Cấp thêm quyền xem vi phạm lớp 5A4');
  await staff.setAssignment(gvRow.id, other, 'vi_pham', 'edit');
  ok((await staff.listAssignments(gvRow.id)).find(x => x.class_id === other)?.level === 'edit', 'Nâng lên quyền sửa');
  await staff.setAssignment(gvRow.id, other, 'vi_pham', '');
  ok((await staff.listAssignments(gvRow.id)).length === asg.length, 'Bỏ phân công');
  // KHÔNG BAO GIỜ đặt lại mật khẩu tài khoản thật: Edge Function đã cài thì lệnh này đổi mật khẩu thật.
  // Chỉ thử với người CHƯA có tài khoản: cài hay chưa cài đều phải báo lỗi dễ hiểu, không đổi gì.
  const noAcc = all.find(s => !s.user_id);
  if (noAcc) await t.rejects(() => staff.resetPassword(noAcc.id), /admin-users|Edge Function|tài khoản/i, 'Đặt lại mật khẩu người chưa có tài khoản: báo lỗi dễ hiểu');
  await t.rejects(() => staff.setActive(session.user.id, false), /tự khoá/, 'Không tự khoá tài khoản mình');
  await auth.logout();

  /* ================= đăng nhập sai ================= */
  await t.rejects(() => auth.login(htAcc.email, 'sai-mat-khau'), /không đúng/, 'Sai mật khẩu');
} finally {
  if (session.user) await auth.logout();
  await cleanup({ classId, today, since: started, maReset: card0 ? [card0] : [] });
  await svc.del(`enrollments?ma_hs=eq.${TEST_MA}`);
  await svc.del(`students?ma_hs=eq.${TEST_MA}`);
  if (typeId) await svc.del(`violation_types?id=eq.${typeId}`);
  if (offId) await svc.del(`calendar_off?id=eq.${offId}`);
  await svc.del(`calendar_off?reason=like.test*`);
  await svc.del(`audit_log?at=gte.${encodeURIComponent(started)}`);
  console.log('Đã dọn dữ liệu thử.');
}
t.done();

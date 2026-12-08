// Test nhật ký (006) và báo cáo / xuất Excel (007) trên Supabase THẬT: `npm run test:reports`
// GVCN 5A1 tạo dữ liệu thử hôm nay → kiểm tra nhật ký ghi đúng → Hiệu trưởng xem nhật ký, báo cáo, tạo file Excel.
// Tự dọn sạch khi kết thúc.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as supabaseLib from '@supabase/supabase-js';
import { ROOT, svc, loginToken, loadAccounts, findAccount, vnToday, tally, cleanup } from './_lib.mjs';

globalThis.supabase = supabaseLib;
const { session } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const st = await import('../js/services/students.js');
const att = await import('../js/services/attendance.js');
const leaves = await import('../js/services/leaves.js');
const vio = await import('../js/services/violations.js');
const audit = await import('../js/services/audit.js');
const rp = await import('../js/services/reports.js');
const { downloadXlsx } = await import('../js/lib/excel.js');
const { sb, rpc } = await import('../js/data/supabase.js');

async function loginAs(email) {
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

const accounts = loadAccounts();
const t = tally(), ok = t.ok;
const today = vnToday(), started = new Date().toISOString();
const classId = (await svc.get('classes?select=id&name=eq.5A1')).data[0].id;
const gvEmail = findAccount(accounts, /^GVCN 5A1$/).email;
const gvId = (await svc.get(`staff?select=id&email=eq.${encodeURIComponent(gvEmail)}`)).data[0].id;

try {
  /* ================= GVCN tạo dữ liệu ================= */
  await loginAs(gvEmail);
  const sess = session.settings.attendance_sessions[0].code;
  const list = await st.listByClass(classId);
  const [a, b, c, d] = list;
  await att.markPresent(classId, today, sess, a.ma_hs, 'qr');          // thêm mới: KHÔNG ghi nhật ký
  await att.setAbsence(classId, today, sess, b.ma_hs, 'unexcused');    // thêm mới: không ghi
  await att.setAbsence(classId, today, sess, b.ma_hs, 'excused');      // sửa trạng thái: GHI
  await att.markPresent(classId, today, sess, c.ma_hs, 'qr');
  await att.setAbsence(classId, today, sess, c.ma_hs, 'unexcused');    // có mặt → không phép: GHI
  const lv = await leaves.create({ ma_hs: d.ma_hs, class_id: classId, from_date: today, to_date: today, reason: 'test báo cáo' });
  await t.rejects(() => rpc('audit_feed', { p_from: today, p_to: today }), /Hiệu trưởng/, 'GVCN không xem được nhật ký');
  const own = await rp.absences({ from: today, to: today }).catch(e => e);
  ok(own instanceof Error, 'GVCN không gọi được báo cáo của Hiệu trưởng', own?.message);
  const raw = await rpc('report_absences', { p_from: today, p_to: today });
  ok(raw.every(r => r.class_name === '5A1'), 'Gọi thẳng hàm báo cáo: GVCN chỉ thấy lớp mình (RLS)', [...new Set(raw.map(r => r.class_name))]);
  await auth.logout();

  /* cán bộ quản lý 5A1 ghi biên bản vi phạm (GVCN chỉ có quyền xem vi phạm) */
  await loginAs(findAccount(accounts, /Quản lý 5A1, 5A4/).email);
  const types = await vio.listTypes();
  const v = await vio.create({ ma_hs: a.ma_hs, class_id: classId, type_id: types[0].id, note: 'test báo cáo' });
  await auth.logout();

  const logs = (await svc.get(`audit_log?select=table_name,action,actor,old_data,new_data&at=gte.${encodeURIComponent(started)}&order=id`)).data;
  const recLogs = logs.filter(l => l.table_name === 'attendance_records');
  ok(recLogs.length === 2 && recLogs.every(l => l.action === 'update' && l.actor === gvId),
    'Nhật ký: ghi đúng 2 lần GVCN SỬA điểm danh (không ghi lượt quét / đánh dấu mới)', recLogs.map(l => l.action));
  ok(recLogs.some(l => l.old_data.ma_hs === c.ma_hs && l.old_data.status === 'present' && l.new_data.status === 'unexcused'),
    'Nhật ký lưu trạng thái trước / sau (có mặt → không phép)');
  ok(!logs.some(l => l.table_name === 'violations'), 'Ghi biên bản mới: không ghi nhật ký (người ghi đã lưu trên biên bản)');
  ok(logs.some(l => l.table_name === 'leave_requests' && l.action === 'insert' && l.actor === gvId), 'Lập phiếu phép: có ghi nhật ký');
  ok(!logs.some(l => l.table_name === 'attendance_sessions'), 'Mở buổi điểm danh tự động: không ghi nhật ký');

  /* ================= Hiệu trưởng: nhật ký ================= */
  await loginAs(findAccount(accounts, /^Hiệu trưởng$/).email);
  await vio.remove(v.id);                                               // xoá: GHI

  const f = { from: today, to: today, actor: '', group: '', classId };
  const feed = await audit.feed(f);
  const find = re => feed.find(r => re.test(r.text));
  const chg = find(new RegExp('Đổi điểm danh ' + b.full_name));
  ok(chg && /Vắng không phép → Vắng có phép/.test(chg.text) && chg.actor_name === session.directory[gvId].full_name,
    'Nhật ký đọc được: "Đổi điểm danh <học sinh>: Vắng không phép → Vắng có phép", kèm tên GVCN', chg?.text);
  ok(chg?.details.some(x => x.field === 'Trạng thái' && x.before === 'Vắng không phép' && x.after === 'Vắng có phép'), 'Chi tiết: Trạng thái trước → sau', chg?.details);
  ok(chg && chg.class_name === '5A1' && chg.ctx_date === today, 'Nhật ký điểm danh kèm lớp và ngày (tra từ buổi)', chg && [chg.class_name, chg.ctx_date]);
  ok(find(new RegExp('Lập phiếu phép #' + lv.no + ' cho ' + d.full_name)), 'Nhật ký: lập phiếu phép', feed.map(r => r.text).slice(0, 6));
  const del = find(/Xoá biên bản vi phạm/);
  ok(del && del.text.includes(a.full_name) && del.text.includes(types[0].name) && del.action === 'delete', 'Nhật ký: Hiệu trưởng xoá biên bản (giữ lại nội dung đã xoá)', del?.text);

  const onlyGv = await audit.feed({ ...f, actor: gvId });
  ok(onlyGv.length >= 3 && onlyGv.every(r => r.actor === gvId), 'Lọc theo người làm', onlyGv.length);
  const onlyLeave = await audit.feed({ ...f, group: 'leave' });
  ok(onlyLeave.length >= 1 && onlyLeave.every(r => r.table_name === 'leave_requests'), 'Lọc theo loại dữ liệu', onlyLeave.map(r => r.table_name));
  const p1 = await audit.feed(f, { limit: 1 }), p2 = await audit.feed(f, { limit: 1, before: p1[0].id });
  ok(p1.length === 1 && p2.length === 1 && p2[0].id < p1[0].id, 'Phân trang "Tải thêm"');

  /* ================= Hiệu trưởng: báo cáo ================= */
  const abs = await rp.absences({ from: today, to: today, classId });
  const st_ = ma => abs.find(r => r.ma_hs === ma)?.status;
  ok(!st_(a.ma_hs) && st_(b.ma_hs) === 'excused' && st_(c.ma_hs) === 'unexcused', 'Báo cáo vắng: có mặt không tính, có phép / không phép đúng', [st_(a.ma_hs), st_(b.ma_hs), st_(c.ma_hs)]);
  const dRow = abs.find(r => r.ma_hs === d.ma_hs);
  ok(dRow?.status === 'excused' && dRow.leave_no === lv.no && dRow.leave_reason === 'test báo cáo', 'Học sinh có phiếu phép → vắng có phép, kèm số phiếu và lý do', dRow);
  ok(abs.length === list.length - 1 && abs.filter(r => r.status === 'pending').length === list.length - 4, 'Học sinh chưa quét → "chưa xác nhận"', abs.length);
  const sum = rp.absenceSummary(abs);
  ok(sum.find(s => s.ma_hs === c.ma_hs)?.unexcused === 1 && sum.find(s => s.ma_hs === c.ma_hs)?.days[0].includes('(KP)'), 'Tổng hợp theo học sinh', sum.find(s => s.ma_hs === c.ma_hs));

  const byClass = await rp.attendanceByClass({ from: today, to: today });
  const r5 = byClass.find(r => r.class_name === '5A1');
  ok(byClass.length === 32 && r5.present === 1 && r5.unexcused === 1 && r5.excused === 2 && r5.total === list.length && r5.open === 1,
    'Chuyên cần theo lớp: đủ 32 lớp, số lượt 5A1 đúng', r5);

  const reports = {
    absences: await rp.absencesReport({ from: today, to: today, classId }),
    attendance: await rp.attendanceReport({ from: today, to: today }),
    leaves: await rp.leavesReport({ from: today, to: today }),
    violations: await rp.violationsReport({ from: today, to: today }),
    meals: await rp.mealsReport({ from: today, to: today }),
    students: await rp.studentsReport(),
    staff: await rp.staffReport(),
  };
  const shapeOk = Object.values(reports).every(x => /\.xlsx$/.test(x.filename) && x.sheets.every(s => s.rows.every(r => r.length === s.head.length)));
  ok(shapeOk, 'Mọi báo cáo: mỗi dòng đủ số cột như tiêu đề');
  ok(reports.absences.sheets[0].rows.some(r => r[2] === c.ma_hs && r[5] === 1) && reports.absences.filename.includes('5A1'), 'Excel học sinh vắng: có dòng học sinh vắng không phép');
  ok(reports.attendance.sheets[0].rows.length === 33, 'Excel chuyên cần: 32 lớp + dòng toàn trường', reports.attendance.sheets[0].rows.length);
  ok(reports.leaves.sheets[0].rows.some(r => r[0] === '#' + lv.no && r[7] === 'test báo cáo'), 'Excel phiếu phép: có phiếu vừa lập');
  ok(reports.students.sheets[1].rows.length >= 1064 && reports.students.sheets[0].rows.length === 33, 'Excel danh sách học sinh: đủ toàn trường', reports.students.sheets[1].rows.length);
  const staffCount = (await svc.get('staff?select=id')).data.length;
  ok(reports.staff.sheets[0].rows.length === staffCount, 'Excel cán bộ: đủ mọi người (' + staffCount + ')', reports.staff.sheets[0].rows.length);

  const auditX = rp.auditSheets(feed, f, '');
  ok(auditX.sheets[0].rows.length === feed.length, 'Excel nhật ký: đủ số dòng');

  /* ---------- tạo file .xlsx thật bằng đúng thư viện web dùng (kiểm tra cả mã SRI) ---------- */
  const src = fs.readFileSync(path.join(ROOT, 'js/lib/excel.js'), 'utf8');
  const url = src.match(/const SRC = '([^']+)'/)[1], sri = src.match(/const SRI = '([^']+)'/)[1];
  const code = await (await fetch(url)).text();
  ok('sha384-' + crypto.createHash('sha384').update(code).digest('base64') === sri, 'Mã SRI khớp thư viện SheetJS trên CDN');
  const XLSX = new Function(code + ';return XLSX;')();
  let saved = null;
  XLSX.writeFile = (wb, name) => { saved = { name, buf: XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true }) }; };
  globalThis.XLSX = XLSX;
  await downloadXlsx(reports.absences.filename, reports.absences.sheets);
  const back = XLSX.read(saved.buf, { type: 'array' });
  const ws = back.Sheets[back.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1 });
  const headAt = aoa.findIndex(r => r[0] === 'STT');
  ok(saved.name === reports.absences.filename && back.SheetNames.join() === 'Tổng hợp theo học sinh,Chi tiết từng buổi', 'File .xlsx tạo được, đúng tên file và tên trang tính', back.SheetNames);
  ok(headAt > 0 && aoa.slice(headAt + 1).some(r => r[2] === c.ma_hs && r[5] === 1) && ws['!autofilter'], 'Đọc lại file: có tiêu đề, dữ liệu, bộ lọc cột', aoa.slice(0, headAt + 2));
  await downloadXlsx(reports.violations.filename, reports.violations.sheets);
  ok(XLSX.read(saved.buf, { type: 'array' }).SheetNames.length === 3, 'File vi phạm: 3 trang tính');
} finally {
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  await cleanup({ classId, today, since: started });
  console.log('Đã dọn dữ liệu thử.');
}
t.done();

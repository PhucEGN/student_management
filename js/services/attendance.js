/*
 * Điểm danh theo buổi: quét thẻ, đánh dấu vắng, gửi báo cáo, không điểm danh.
 * Database tự điền người ghi / người gửi / giờ gửi (trigger) và chặn sửa ngày cũ, buổi đã gửi (RLS).
 * Đọc 1 buổi và ghi 1 học sinh đều chỉ tốn 1 lần gọi (hàm att_day, att_set trong 004_rpc.sql).
 */
import { sb, q, rpc } from '../data/backend.js';
import { session, isPrincipal, guard, guardDay, guardPrincipal, staffName } from '../core/session.js';
import { todayVN, hm, byName, addDays } from '../core/utils.js';
import { listByClass } from './students.js';
import { approvedLeaves, leaveMapOn } from './leaves.js';
import { homeRows, homeMapOn } from './homeVisits.js';
import { tripsSince } from './gate.js';
import { offRows, matchOff } from './calendar.js';

export const SESSION_STATUS = {
  dang_lam:        ['Chưa gửi', 'm'],
  da_gui:          ['Đã gửi', 'ok'],
  khong_diem_danh: ['Không điểm danh', 'n'],
};

const SES = 'id,class_id,date,session,status,skip_reason,submitted_by,submitted_at';

const findSession = (classId, date, sess) =>
  q(sb.from('attendance_sessions').select(SES).eq('class_id', classId).eq('date', date).eq('session', sess).maybeSingle());

/** Ghi 1 học sinh (database tự tạo buổi nếu chưa có, tự kiểm tra quyền / khoá ngày / buổi đã gửi). */
function setRecord(classId, date, sess, ma, status, method = 'tay') {
  guard('diem_danh', classId, true);
  guardDay(date);
  return rpc('att_set', { p_class: classId, p_date: date, p_session: sess, p_ma: ma, p_status: status, p_method: method });
}

/** Trạng thái của 1 học sinh: present | excused | unexcused | pending. */
export function statusOf(ma, rec, leaves) {
  const r = rec[ma];
  if (r?.status === 'present') return 'present';
  if (leaves[ma] || r?.status === 'excused') return 'excused';
  if (r?.status === 'unexcused') return 'unexcused';
  return 'pending';
}

export function computeStats(students, rec, leaves) {
  const st = { p: 0, ex: 0, un: 0, pend: 0, total: students.length };
  for (const s of students) {
    const k = statusOf(s.ma_hs, rec, leaves);
    if (k === 'present') st.p++; else if (k === 'excused') st.ex++; else if (k === 'unexcused') st.un++; else st.pend++;
  }
  return st;
}

/** Toàn bộ dữ liệu 1 buổi điểm danh của 1 lớp. */
export async function getDay(classId, date, sess) {
  guard('diem_danh', classId, false);
  const d = await rpc('att_day', { p_class: classId, p_date: date, p_session: sess });
  const students = d.students.sort(byName);
  return {
    students, session: d.session, status: d.session?.status || 'dang_lam', rec: d.records, leaves: d.leaves, gate: d.gate || {}, off: d.off,
    stats: computeStats(students, d.records, d.leaves),
    locked: date !== todayVN() && !isPrincipal(),
  };
}

/** Ghi có mặt. Trả về { time } hoặc { already: giờ đã quét trước đó }. */
export async function markPresent(classId, date, sess, ma, method = 'qr') {
  const r = await setRecord(classId, date, sess, ma, 'present', method);
  return r.already ? { already: hm(r.already) } : { time: hm(r.time) };
}

/** Đánh dấu vắng: status = 'excused' | 'unexcused' | null (bỏ đánh dấu). */
export async function setAbsence(classId, date, sess, ma, status) {
  await setRecord(classId, date, sess, ma, status || null);
}

/** Huỷ lượt quét có mặt. */
export async function unmark(classId, date, sess, ma) {
  await setRecord(classId, date, sess, ma, null);
}

/** Gửi báo cáo buổi: lưu lên hệ thống để Ban Giám hiệu xem. */
export async function submit(classId, date, sess) {
  guard('diem_danh', classId, true);
  guardDay(date);
  const day = await getDay(classId, date, sess);
  if (day.status === 'da_gui') throw new Error('Buổi này đã gửi báo cáo rồi.');
  if (day.status === 'khong_diem_danh') throw new Error('Buổi này đã báo không điểm danh.');
  if (day.stats.pend) throw new Error('Còn ' + day.stats.pend + ' học sinh chưa xác nhận lý do vắng.');
  if (day.session) await q(sb.from('attendance_sessions').update({ status: 'da_gui' }).eq('id', day.session.id));
  else await q(sb.from('attendance_sessions').insert({ class_id: classId, date, session: sess, status: 'da_gui' })); // cả lớp có phép
}

export async function reopen(classId, date, sess) {
  guard('diem_danh', classId, true);
  guardDay(date);
  await q(sb.from('attendance_sessions').update({ status: 'dang_lam' })
    .eq('class_id', classId).eq('date', date).eq('session', sess).eq('status', 'da_gui'));
}

/** Báo không điểm danh cho 1 hoặc nhiều buổi (cả ngày). Buổi đã gửi báo cáo được giữ nguyên. */
export async function skip(classId, date, sessList, reason) {
  guard('diem_danh', classId, true);
  guardDay(date);
  reason = String(reason || '').trim();
  if (!reason) throw new Error('Hãy nhập lý do không điểm danh.');
  let n = 0;
  for (const sess of sessList) {
    const cur = await findSession(classId, date, sess);
    if (cur?.status === 'da_gui') {
      if (sessList.length === 1) throw new Error('Buổi này đã gửi báo cáo. Bấm “Mở lại” trước.');
      continue;
    }
    const row = { status: 'khong_diem_danh', skip_reason: reason };
    if (cur) await q(sb.from('attendance_sessions').update(row).eq('id', cur.id));
    else await q(sb.from('attendance_sessions').insert({ class_id: classId, date, session: sess, ...row }));
    n++;
  }
  return n;
}

export async function unskip(classId, date, sess) {
  guard('diem_danh', classId, true);
  guardDay(date);
  await q(sb.from('attendance_sessions').update({ status: 'dang_lam', submitted_by: null, submitted_at: null })
    .eq('class_id', classId).eq('date', date).eq('session', sess).eq('status', 'khong_diem_danh'));
}

/**
 * Bảng nhiều ngày của 1 buổi: cells[date][ma_hs] = present | excused | unexcused | pending | skip | off.
 */
export async function weekGrid(classId, dates, sess) {
  guard('diem_danh', classId, false);
  const students = await listByClass(classId);
  const maList = students.map(s => s.ma_hs);
  const sorted = [...dates].sort();
  const [sessions, offs, leaves, homes] = await Promise.all([
    q(sb.from('attendance_sessions').select(SES).eq('class_id', classId).eq('session', sess).in('date', dates)),
    offRows(dates),
    approvedLeaves(maList, sorted[0], sorted[sorted.length - 1]),
    homeRows(maList, dates),
  ]);
  const trips = homes.length ? await tripsSince([...new Set(homes.map(h => h.ma_hs))], new Date(addDays(sorted[0], -3) + 'T00:00:00+07:00').toISOString()) : [];
  const ids = sessions.filter(s => s.status !== 'khong_diem_danh').map(s => s.id);
  const recs = ids.length ? await q(sb.from('attendance_records').select('session_id,ma_hs,status').in('session_id', ids)) : [];

  const cells = {};
  for (const date of dates) {
    const s = sessions.find(x => x.date === date);
    const off = matchOff(offs, date, sess, classId);
    const row = cells[date] = {};
    if (off || s?.status === 'khong_diem_danh') { maList.forEach(m => { row[m] = off ? 'off' : 'skip'; }); continue; }
    const rec = s ? Object.fromEntries(recs.filter(r => r.session_id === s.id).map(r => [r.ma_hs, r])) : {};
    const lv = { ...homeMapOn(homes, date, 'diem_danh', sess, trips), ...leaveMapOn(leaves, date) };
    maList.forEach(m => { row[m] = statusOf(m, rec, lv); });
  }
  return { students, cells };
}

/** Tổng hợp toàn trường 1 ngày (Hiệu trưởng) — tính trong database bằng hàm school_attendance. */
export async function schoolDay(date) {
  guardPrincipal();
  const rows = await rpc('school_attendance', { p_date: date });
  return session.classes.map(cls => {
    const sessions = {};
    for (const { code } of session.settings.attendance_sessions) {
      const r = rows.find(x => x.class_id === cls.id && x.session === code) || {};
      sessions[code] = {
        status: r.status || 'dang_lam',
        stats: { p: r.present || 0, ex: r.excused || 0, un: r.unexcused || 0, pend: r.pending || 0, total: r.total || 0 },
        off: r.off_reason ? { reason: r.off_reason } : null,
        skip_reason: r.skip_reason || '',
        submitted_at: r.submitted_at || null,
      };
    }
    return { cls, sessions };
  });
}

/** Các buổi giáo viên báo không điểm danh (Hiệu trưởng xem lý do). */
export async function listSkips({ from } = {}) {
  guardPrincipal();
  let query = sb.from('attendance_sessions').select(SES + ',classes(name)').eq('status', 'khong_diem_danh')
    .order('date', { ascending: false }).limit(500);
  if (from) query = query.gte('date', from);
  return (await q(query)).map(({ classes, ...s }) => ({ ...s, class_name: classes?.name || '', by_name: staffName(s.submitted_by) }));
}

/* Lịch nghỉ toàn trường / theo lớp (Hiệu trưởng đặt). */
import { sb, q } from '../data/backend.js';
import { guardPrincipal } from '../core/session.js';

const COLS = 'id,date,session,class_id,reason,created_by,created_at';

/** Dòng lịch nghỉ áp dụng cho (ngày, buổi, lớp). Dòng có session = null là nghỉ cả ngày. */
export function matchOff(rows, date, sess, classId) {
  return rows.find(r =>
    r.date === date &&
    (r.session == null || r.session === sess) &&
    (r.class_id == null || r.class_id === classId)) || null;
}

/** Các dòng lịch nghỉ của 1 hoặc nhiều ngày. */
export async function offRows(dates) {
  return q(sb.from('calendar_off').select(COLS).in('date', [].concat(dates)));
}

export async function getOff(date, sess, classId) {
  return matchOff(await offRows(date), date, sess, classId);
}

/** Ngày nghỉ cả ngày (dùng cho giờ ăn). */
export async function getDayOff(date, classId) {
  return (await offRows(date)).find(r => r.session == null && (r.class_id == null || r.class_id === classId)) || null;
}

export async function listOff({ from } = {}) {
  let query = sb.from('calendar_off').select(COLS).order('date');
  if (from) query = query.gte('date', from);
  return q(query);
}

export async function addOff({ date, session: sess, class_id, reason }) {
  guardPrincipal();
  if (!date) throw new Error('Hãy chọn ngày.');
  if (!String(reason || '').trim()) throw new Error('Hãy nhập lý do nghỉ.');
  await q(sb.from('calendar_off').insert({ date, session: sess || null, class_id: class_id || null, reason: reason.trim() }));
}

export async function removeOff(id) {
  guardPrincipal();
  await q(sb.from('calendar_off').delete().eq('id', id));
}

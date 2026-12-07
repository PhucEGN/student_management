/*
 * Phiếu phép: GVCN lập, phép dài ngày chờ Hiệu trưởng duyệt.
 * Trạng thái phiếu (tự duyệt hay chờ duyệt) do DATABASE quyết định (trigger leave_rules),
 * web chỉ kiểm tra trước để báo lỗi dễ hiểu.
 */
import { sb, q } from '../data/backend.js';
import { isPrincipal, guard, guardPrincipal, canSeeClass } from '../core/session.js';
import { todayVN, dmy } from '../core/utils.js';

export const LEAVE_STATUS = {
  approved:  ['Đã duyệt', 'ok'],
  pending:   ['Chờ HT duyệt', 'w'],
  rejected:  ['Từ chối', 'b'],
  cancelled: ['Đã huỷ', 'm'],
};

const COLS = 'id,no,ma_hs,class_id,from_date,to_date,reason,status,created_by,created_at,approved_by,approved_at';

/** Phép đã duyệt của các học sinh, có hiệu lực trong khoảng [from, to]. */
export async function approvedLeaves(maList, from, to = from) {
  if (!maList.length) return [];
  return q(sb.from('leave_requests').select('id,ma_hs,from_date,to_date,reason')
    .eq('status', 'approved').in('ma_hs', maList).lte('from_date', to).gte('to_date', from));
}

/** Từ danh sách phép: { ma_hs: phiếu } còn hiệu lực vào ngày `date`. */
export function leaveMapOn(rows, date) {
  const map = {};
  for (const l of rows) if (l.from_date <= date && l.to_date >= date) map[l.ma_hs] = l;
  return map;
}

/** { ma_hs: phiếu } của các học sinh có phép đã duyệt vào ngày `date`. */
export async function approvedLeaveMap(maList, date) {
  return leaveMapOn(await approvedLeaves(maList, date), date);
}

export async function listByClass(classId) {
  if (!canSeeClass(classId)) throw new Error('Bạn không được phân công lớp này.');
  return q(sb.from('leave_requests').select(COLS).eq('class_id', classId).order('no', { ascending: false }).limit(500));
}

/** Danh sách cho Hiệu trưởng (kèm tên học sinh, tên lớp). */
export async function listAll({ status, classId, limit = 200 } = {}) {
  guardPrincipal();
  let query = sb.from('leave_requests').select(COLS + ',students(full_name),classes(name)').order('no', { ascending: false }).limit(limit);
  if (status) query = query.eq('status', status);
  if (classId) query = query.eq('class_id', classId);
  return (await q(query)).map(({ students, classes, ...l }) => ({
    ...l, student_name: students?.full_name || l.ma_hs, class_name: classes?.name || '',
  }));
}

export async function create({ ma_hs, class_id, from_date, to_date, reason }) {
  guard('phieu_phep', class_id, true);
  reason = String(reason || '').trim();
  if (!ma_hs) throw new Error('Hãy chọn học sinh.');
  if (!from_date || !to_date) throw new Error('Hãy chọn ngày bắt đầu và kết thúc.');
  if (to_date < from_date) throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
  if (!reason) throw new Error('Hãy nhập lý do.');
  if (!isPrincipal() && from_date < todayVN()) {
    throw new Error('Chỉ lập phép từ hôm nay (' + dmy(todayVN()) + ') trở đi. Phép cho ngày đã qua do Hiệu trưởng lập.');
  }
  return q(sb.from('leave_requests').insert({ ma_hs, class_id, from_date, to_date, reason }).select(COLS).single());
}

/** Huỷ phiếu (khi học sinh không nghỉ nữa). Chỉ huỷ được phiếu còn hiệu lực. */
export async function cancel(id) {
  const l = await q(sb.from('leave_requests').select(COLS).eq('id', id).maybeSingle());
  if (!l) throw new Error('Không tìm thấy phiếu phép.');
  guard('phieu_phep', l.class_id, true);
  if (!['approved', 'pending'].includes(l.status)) throw new Error('Phiếu này không còn hiệu lực.');
  if (!isPrincipal() && l.to_date < todayVN()) throw new Error('Phiếu đã hết hạn, không huỷ được.');
  await q(sb.from('leave_requests').update({ status: 'cancelled' }).eq('id', id));
}

/** Hiệu trưởng duyệt hoặc từ chối phiếu đang chờ. */
export async function decide(id, approve) {
  guardPrincipal();
  const rows = await q(sb.from('leave_requests').update({ status: approve ? 'approved' : 'rejected' })
    .eq('id', id).eq('status', 'pending').select('id'));
  if (!rows.length) throw new Error('Phiếu này không ở trạng thái chờ duyệt.');
}

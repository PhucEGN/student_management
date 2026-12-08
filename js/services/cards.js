/* Thẻ QR học sinh: nội dung mã, đọc mã khi quét, cấp lại thẻ khi mất. */
import { sb, rpc, all } from '../data/backend.js';
import { session, guard, guardPrincipal } from '../core/session.js';
import { byName } from '../core/utils.js';
import { CONFIG } from '../config.js';

export const QR_RE = new RegExp('^' + CONFIG.qrPrefix + '\\|([^|]+)\\|v(\\d+)$');

export const qrPayload = s => CONFIG.qrPrefix + '|' + s.ma_hs + '|v' + s.card_version;

/**
 * Đọc nội dung quét được (hoặc mã nhập tay) và tìm học sinh trong danh sách lớp.
 * Trả về { student } hoặc { err: { title, msg } }.
 */
export function parseCard(text, students, { manual = false, className = '' } = {}) {
  const raw = String(text || '').trim();
  const m = QR_RE.exec(raw);
  if (manual && !m) {
    const s = students.find(x => x.ma_hs === raw);
    return s ? { student: s } : { err: { title: 'Không tìm thấy mã ' + raw, msg: 'Mã HS này không có trong danh sách lớp ' + className + '.' } };
  }
  if (!m) return { err: { title: 'Mã QR không hợp lệ', msg: 'Đây không phải thẻ học sinh của trường.' } };
  const s = students.find(x => x.ma_hs === m[1]);
  if (!s) return { err: { title: 'Học sinh không thuộc lớp ' + className, msg: 'Mã HS ' + m[1] + ' không có trong danh sách lớp.' } };
  if (+m[2] !== s.card_version) {
    return { err: { title: 'Thẻ cũ đã bị khoá', msg: s.full_name + ' đã được cấp thẻ mới (v' + s.card_version + '). Thu lại thẻ này.' } };
  }
  return { student: s };
}

/** Dữ liệu 1 thẻ để vẽ / xuất PDF. */
export const cardData = (s, className) => ({
  full_name: s.full_name, class_name: className, ma_hs: s.ma_hs, card_version: s.card_version, payload: qrPayload(s),
});

/** Tên trường + năm học in trên thẻ. */
export const cardMeta = title => ({
  school: session.settings.school_name || 'TRƯỜNG', year: session.year.name.replace('-', '–'), title,
});

/**
 * Thẻ của học sinh đang học, toàn trường hoặc 1 cấp (tieu_hoc / thcs / thpt), xếp theo lớp rồi tên.
 * Chỉ Hiệu trưởng / Phó hiệu trưởng (dùng để in hàng loạt).
 */
export async function schoolCards(level = '') {
  guardPrincipal();
  const classes = session.classes.filter(c => !level || c.level === level);
  const order = new Map(classes.map((c, i) => [c.id, i]));
  const rows = await all(() => sb.from('enrollments')
    .select('class_id,students!inner(ma_hs,full_name,card_version,status)')
    .eq('school_year_id', session.year.id).eq('students.status', 'dang_hoc').order('id'));
  return rows.filter(e => order.has(e.class_id))
    .sort((a, b) => order.get(a.class_id) - order.get(b.class_id) || byName(a.students, b.students))
    .map(e => cardData(e.students, classes[order.get(e.class_id)].name));
}

/** Báo mất thẻ: tăng phiên bản, thẻ cũ quét sẽ bị từ chối. Trả về phiên bản mới. */
export async function reissue(ma_hs, classId) {
  guard('the_qr', classId, true);
  return rpc('reissue_card', { p_ma: ma_hs });
}

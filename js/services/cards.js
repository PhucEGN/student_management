/* Thẻ QR học sinh: nội dung mã, đọc mã khi quét, cấp lại thẻ khi mất. */
import { rpc } from '../data/backend.js';
import { guard } from '../core/session.js';
import { CONFIG } from '../config.js';

const QR_RE = new RegExp('^' + CONFIG.qrPrefix + '\\|([^|]+)\\|v(\\d+)$');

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

/** Báo mất thẻ: tăng phiên bản, thẻ cũ quét sẽ bị từ chối. Trả về phiên bản mới. */
export async function reissue(ma_hs, classId) {
  guard('the_qr', classId, true);
  return rpc('reissue_card', { p_ma: ma_hs });
}

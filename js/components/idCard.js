/* Thẻ học sinh trên màn hình + các thao tác chung (dùng ở trang Thẻ QR của giáo viên và của Hiệu trưởng). */
import { esc, matches } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { session } from '../core/session.js';
import { qrPayload, reissue, cardData, cardMeta, qlhsLine } from '../services/cards.js';
import { qrSvg } from '../lib/qr.js';
import { downloadCardsPdf, pdfName } from '../lib/cardPdf.js';
import { empty } from './ui.js';

export const filterStudents = (list, q) => list.filter(s => !q || matches(s.full_name, q) || s.ma_hs.includes(q.trim()));

/** mgr = QLHS của lớp { full_name, phone } (in ở chân thẻ), có thể null. */
export function idCard(s, className, editable, mgr = null) {
  const school = session.settings.school_name || 'TRƯỜNG';
  const name = s.full_name.toUpperCase();
  return '<article class="idc"><div class="face">' +
    '<img class="seal" src="css/img/logo-truong.png" alt="">' +
    '<div class="sch">' + esc(school) + '</div>' +
    '<div class="in"><span class="tt">THẺ HỌC SINH</span><span class="lb">HỌ VÀ TÊN</span>' +
      '<span class="nm' + (name.length > 18 ? ' long' : '') + '">' + esc(name) + '</span>' +
      '<span>LỚP: <b>' + esc(className) + '</b></span><span>MÃ HS: <b>' + esc(s.ma_hs) + '</b></span>' +
      '<span>NĂM HỌC: <b>' + esc(session.year.name.replace('-', '–')) + '</b></span></div>' +
    '<div class="qr" role="img" aria-label="Mã QR của ' + esc(s.full_name) + '">' + qrSvg(qrPayload(s)) + '</div>' +
    '<div class="ft"><span class="ql">' + esc(qlhsLine(cardData(s, className, mgr))) + '</span><span class="v">v' + s.card_version + '</span></div>' +
    '</div><footer>' +
      '<button class="pdf" data-act="card-pdf" data-ma="' + esc(s.ma_hs) + '" aria-label="Xuất PDF thẻ của ' + esc(s.full_name) + '">' + ic('print', 16) + 'PDF</button>' +
      (editable ? '<button data-act="reissue" data-ma="' + esc(s.ma_hs) + '">Báo mất &amp; cấp lại</button>' : '') +
    '</footer></article>';
}

export const idCardGrid = (list, className, editable, mgr = null) =>
  list.map(s => idCard(s, className, editable, mgr)).join('') || empty('Không tìm thấy học sinh.');

/** Xuất PDF danh sách học sinh của 1 lớp (cả lớp, hoặc những em đang lọc). */
export function exportClassPdf(list, className, filtered, mgr = null) {
  return downloadCardsPdf(pdfName('the-qr-lop', className, filtered && 'chon-loc'),
    list.map(s => cardData(s, className, mgr)), cardMeta('Thẻ học sinh lớp ' + className));
}

/** Xuất PDF thẻ của 1 học sinh (in lại khi mất thẻ). */
export function exportOnePdf(s, className, mgr = null) {
  return downloadCardsPdf(pdfName('the-qr', s.full_name, s.ma_hs), [cardData(s, className, mgr)], cardMeta('Thẻ học sinh ' + s.full_name));
}

/** Báo mất & cấp lại: khoá thẻ cũ, rồi hỏi có tải luôn PDF thẻ mới không. */
export async function reissueAndOffer(s, classId, className, ctx, mgr = null) {
  if (!confirm('Khoá thẻ hiện tại của ' + s.full_name + ' và cấp thẻ mới?')) return;
  const v = await reissue(s.ma_hs, classId);
  ctx.toast('Đã khoá thẻ cũ, cấp thẻ mới v' + v + ' cho ' + s.full_name);
  if (confirm('Tải luôn file PDF thẻ mới (v' + v + ') của ' + s.full_name + ' để in?')) {
    await exportOnePdf({ ...s, card_version: v }, className, mgr);
  }
  ctx.refresh();
}

export const pdfButton = (act, text, attrs = '') =>
  '<button class="btn ghost none" type="button" data-act="' + act + '" ' + attrs + '>' + ic('print') + esc(text) + '</button>';

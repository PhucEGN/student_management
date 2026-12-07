/* Thẻ QR của lớp: xem, tìm, in A4, báo mất & cấp lại (GVCN). */
import { esc, matches } from '../../core/utils.js';
import { ic } from '../../core/icons.js';
import { session, can } from '../../core/session.js';
import { currentClass } from '../../core/state.js';
import { listByClass } from '../../services/students.js';
import { qrPayload, reissue } from '../../services/cards.js';
import { qrSvg } from '../../lib/qr.js';
import { pageHead, empty } from '../../components/ui.js';

let q = '';
let cache = [];

function grid() {
  const c = currentClass();
  const editable = can('the_qr', c.id, true);
  const school = session.settings.school_name || 'TRƯỜNG';
  const list = cache.filter(s => !q || matches(s.full_name, q) || s.ma_hs.includes(q.trim()));
  return list.map(s =>
    '<article class="idc"><header>' + esc(school) + '<span>THẺ HỌC SINH</span></header>' +
    '<div class="bd"><div class="in"><b>' + esc(s.full_name.toUpperCase()) + '</b>' +
      '<span>Lớp ' + esc(c.name) + '</span><span>Mã HS: ' + esc(s.ma_hs) + '</span><span>Năm học ' + esc(session.year.name.replace('-', '–')) + '</span></div>' +
      '<div class="qr" role="img" aria-label="Mã QR của ' + esc(s.full_name) + '">' + qrSvg(qrPayload(s)) + '</div></div>' +
    '<footer><span>Phiên bản thẻ v' + s.card_version + '</span>' +
      (editable ? '<button data-act="reissue" data-ma="' + esc(s.ma_hs) + '">Báo mất &amp; cấp lại</button>' : '') + '</footer></article>'
  ).join('') || empty('Không tìm thấy học sinh.');
}

export default {
  id: 'the-qr', title: 'Thẻ QR', icon: 'card', area: 'the_qr',

  async render() {
    const c = currentClass();
    cache = await listByClass(c.id);
    return pageHead('Mỗi học sinh một thẻ cứng, mã QR chứa mã HS và phiên bản thẻ', 'Thẻ QR lớp ' + c.name, 'noprint') +
      '<div class="card noprint"><div class="row"><label class="f" style="flex:1 1 220px">Tìm học sinh' +
        '<input type="search" id="cq" data-input="card-q" value="' + esc(q) + '" placeholder="Tên hoặc mã HS"></label>' +
        '<button class="btn ghost none" style="align-self:flex-end" data-act="print">' + ic('print') + 'In thẻ (A4)</button></div>' +
      '<p class="sub">Khi báo mất thẻ, thẻ cũ bị khoá ngay: quét thẻ cũ sẽ báo lỗi. In thẻ mới để phát lại cho học sinh.</p></div>' +
      '<div class="cards" id="cardgrid">' + grid() + '</div>';
  },

  actions: {
    print() { window.print(); },
    async reissue(el, ctx) {
      const s = cache.find(x => x.ma_hs === el.dataset.ma);
      if (!confirm('Khoá thẻ hiện tại của ' + s.full_name + ' và cấp thẻ mới?')) return;
      const v = await reissue(s.ma_hs, currentClass().id);
      ctx.toast('Đã khoá thẻ cũ, cấp thẻ mới v' + v + ' cho ' + s.full_name);
      ctx.refresh();
    },
  },

  input: {
    'card-q'(el) { q = el.value; document.getElementById('cardgrid').innerHTML = grid(); },
  },
};

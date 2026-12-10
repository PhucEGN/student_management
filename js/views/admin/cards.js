/*
 * Thẻ QR (Hiệu trưởng / Phó hiệu trưởng): xem và cấp lại thẻ của mọi lớp,
 * xuất PDF từng em / từng lớp, và xuất PDF thẻ toàn trường (hoặc 1 cấp) để mang đi in số lượng.
 */
import { esc } from '../../core/utils.js';
import { session } from '../../core/session.js';
import { listByClass } from '../../services/students.js';
import { schoolCards, cardMeta, classManager } from '../../services/cards.js';
import { downloadCardsPdf, pdfName, PER_PAGE } from '../../lib/cardPdf.js';
import { pageHead, options } from '../../components/ui.js';
import { filterStudents, idCardGrid, exportClassPdf, exportOnePdf, reissueAndOffer, pdfButton } from '../../components/idCard.js';

const LEVELS = [
  { code: '', name: 'Toàn trường' },
  { code: 'tieu_hoc', name: 'Tiểu học' },
  { code: 'thcs', name: 'THCS' },
  { code: 'thpt', name: 'THPT' },
];

let cls = null, q = '', level = '', cache = [], mgr = null;   // mgr: QLHS của lớp đang xem

const curClass = () => session.classes.find(c => c.id === cls);
const grid = () => idCardGrid(filterStudents(cache, q), curClass().name, true, mgr);
const levelName = () => LEVELS.find(l => l.code === level)?.name || 'Toàn trường';
const schoolLabel = () => 'Xuất PDF thẻ: ' + levelName();
const pdfLabel = () => q.trim() ? 'Xuất PDF ' + filterStudents(cache, q).length + ' thẻ đang lọc' : 'Xuất PDF lớp này';

export default {
  id: 'the-qr', title: 'Thẻ QR', icon: 'card',

  async render() {
    if (!session.classes.some(c => c.id === cls)) cls = session.classes[0]?.id;
    if (!cls) return pageHead('Năm học ' + session.year.name, 'Thẻ QR') + '<div class="card"><p class="sub">Chưa có lớp nào.</p></div>';
    [cache, mgr] = await Promise.all([listByClass(cls), classManager(cls)]);
    const levels = LEVELS.filter(l => !l.code || session.classes.some(c => c.level === l.code));

    return pageHead('Xem, cấp lại và xuất PDF thẻ học sinh của mọi lớp', 'Thẻ QR') +
      '<section class="card"><h2>In thẻ hàng loạt</h2>' +
        '<p class="sub">Gộp thẻ của tất cả học sinh đang học vào 1 file PDF (A4, ' + PER_PAGE + ' thẻ/trang, xếp theo lớp rồi tên) để mang đi in. Thẻ cỡ 8,6 × 5,4 cm, in xong cắt theo viền.</p>' +
        '<div class="row"><label class="f" style="flex:0 1 220px">Phạm vi<select data-change="cq-level">' +
          options(levels, level, l => l.code, l => l.name) + '</select></label>' +
          pdfButton('school-pdf', schoolLabel(), 'id="spdf" style="align-self:flex-end"') +
        '</div></section>' +
      '<section class="card"><h2>Thẻ theo lớp</h2><div class="row">' +
        '<label class="f" style="flex:0 1 200px">Lớp<select data-search data-change="cq-class">' + options(session.classes, cls, c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<label class="f" style="flex:1 1 220px">Tìm học sinh<input type="search" data-input="cq-q" value="' + esc(q) + '" placeholder="Tên hoặc mã HS"></label>' +
        pdfButton('class-pdf', pdfLabel(), 'id="cpdf" style="align-self:flex-end"') + '</div>' +
        '<p class="sub">' + cache.length + ' học sinh đang học. Mất thẻ: bấm <b>Báo mất &amp; cấp lại</b> (thẻ cũ bị khoá ngay), rồi bấm <b>PDF</b> trên thẻ để in lại 1 thẻ.</p></section>' +
      '<div class="cards" id="cardgrid">' + grid() + '</div>';
  },

  actions: {
    async 'school-pdf'(el, ctx) {
      const name = levelName();
      ctx.toast('Đang tạo file PDF thẻ: ' + name + '…');
      const cards = await schoolCards(level);
      await downloadCardsPdf(pdfName('the-qr', name, session.year.name), cards, cardMeta('Thẻ học sinh ' + name));
      ctx.toast('Đã xuất ' + cards.length + ' thẻ (' + Math.ceil(cards.length / PER_PAGE) + ' trang A4)');
    },
    'class-pdf'() { return exportClassPdf(filterStudents(cache, q), curClass().name, !!q.trim(), mgr); },
    'card-pdf'(el) { return exportOnePdf(cache.find(x => x.ma_hs === el.dataset.ma), curClass().name, mgr); },
    reissue(el, ctx) {
      const c = curClass();
      return reissueAndOffer(cache.find(x => x.ma_hs === el.dataset.ma), c.id, c.name, ctx, mgr);
    },
  },

  change: {
    'cq-class'(el, ctx) { cls = el.value; q = ''; return ctx.refresh(); },
    'cq-level'(el) { level = el.value; document.getElementById('spdf').lastChild.textContent = schoolLabel(); },
  },

  input: {
    'cq-q'(el) {
      q = el.value;
      document.getElementById('cardgrid').innerHTML = grid();
      document.getElementById('cpdf').lastChild.textContent = pdfLabel();
    },
  },
};

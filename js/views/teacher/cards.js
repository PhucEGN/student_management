/* Thẻ QR của lớp: xem, tìm, xuất PDF (cả lớp hoặc từng em), báo mất & cấp lại (GVCN). */
import { esc } from '../../core/utils.js';
import { can } from '../../core/session.js';
import { currentClass } from '../../core/state.js';
import { listByClass } from '../../services/students.js';
import { pageHead } from '../../components/ui.js';
import { filterStudents, idCardGrid, exportClassPdf, exportOnePdf, reissueAndOffer, pdfButton } from '../../components/idCard.js';

let q = '';
let cache = [];

const grid = () => idCardGrid(filterStudents(cache, q), currentClass().name, can('the_qr', currentClass().id, true));
const pdfLabel = () => q.trim() ? 'Xuất PDF ' + filterStudents(cache, q).length + ' thẻ đang lọc' : 'Xuất PDF cả lớp';

export default {
  id: 'the-qr', title: 'Thẻ QR', icon: 'card', area: 'the_qr',

  async render() {
    const c = currentClass();
    cache = await listByClass(c.id);
    return pageHead('Mỗi học sinh một thẻ cứng, mã QR chứa mã HS và phiên bản thẻ', 'Thẻ QR lớp ' + c.name, 'noprint') +
      '<div class="card noprint"><div class="row"><label class="f" style="flex:1 1 220px">Tìm học sinh' +
        '<input type="search" id="cq" data-input="card-q" value="' + esc(q) + '" placeholder="Tên hoặc mã HS"></label>' +
        pdfButton('class-pdf', pdfLabel(), 'id="cpdf" style="align-self:flex-end"') + '</div>' +
      '<p class="sub">File PDF khổ A4, 10 thẻ/trang, thẻ cỡ chuẩn 85,6 × 54 mm: in xong cắt theo viền. Mất thẻ: bấm <b>PDF</b> trên thẻ của em đó để in lại 1 thẻ.</p>' +
      '<p class="sub">Khi báo mất thẻ, thẻ cũ bị khoá ngay: quét thẻ cũ sẽ báo lỗi. In thẻ mới để phát lại cho học sinh.</p></div>' +
      '<div class="cards" id="cardgrid">' + grid() + '</div>';
  },

  actions: {
    'class-pdf'() { return exportClassPdf(filterStudents(cache, q), currentClass().name, !!q.trim()); },
    'card-pdf'(el) { return exportOnePdf(cache.find(x => x.ma_hs === el.dataset.ma), currentClass().name); },
    reissue(el, ctx) {
      const c = currentClass();
      return reissueAndOffer(cache.find(x => x.ma_hs === el.dataset.ma), c.id, c.name, ctx);
    },
  },

  input: {
    'card-q'(el) {
      q = el.value;
      document.getElementById('cardgrid').innerHTML = grid();
      document.getElementById('cpdf').lastChild.textContent = pdfLabel();
    },
  },
};

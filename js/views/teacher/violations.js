/* Ghi nhận vi phạm (Cán bộ quản lý sửa; GVCN mặc định chỉ xem). Không tính điểm thi đua. */
import { todayVN, addDays, esc } from '../../core/utils.js';
import { ic } from '../../core/icons.js';
import { session, can, isPrincipal } from '../../core/session.js';
import { currentClass } from '../../core/state.js';
import * as vio from '../../services/violations.js';
import { listByClass } from '../../services/students.js';
import { parseCard } from '../../services/cards.js';
import { shrinkImage } from '../../lib/image.js';
import { openScanner, closeScanner } from '../../components/scanner.js';
import { pageHead, li, chip, empty, options } from '../../components/ui.js';
import { violationRow } from '../../components/violationRow.js';

/* trạng thái form, giữ lại khi trang vẽ lại */
let pickedMa = '', typeId = null, photo = '', note = '';

export default {
  id: 'vi-pham', title: 'Vi phạm', icon: 'vio', area: 'vi_pham',

  async render() {
    const c = currentClass(), t = todayVN();
    const editable = can('vi_pham', c.id, true);
    const [students, types, list] = await Promise.all([
      listByClass(c.id), vio.listTypes(), vio.listByClass(c.id, { from: addDays(t, -6), to: t }),
    ]);
    if (!types.some(x => x.id === typeId)) typeId = types[0]?.id || null;
    if (!students.some(s => s.ma_hs === pickedMa)) pickedMa = '';

    const form = editable
      ? '<form class="card" id="vioForm">' +
        '<div class="row"><label class="f" style="flex:1 1 220px">Học sinh<select id="vsid" data-search data-change="vio-student" required><option value="">Chọn học sinh…</option>' +
          options(students, pickedMa, s => s.ma_hs, s => s.full_name + ' (' + s.ma_hs + ')') + '</select></label>' +
          '<button type="button" class="btn ghost none" style="align-self:flex-end" data-act="vio-scan">' + ic('scan') + 'Quét thẻ</button></div>' +
        '<fieldset style="border:0;margin:0;padding:0"><legend class="strong" style="margin-bottom:8px">Loại lỗi</legend><div class="types">' +
          types.map(x => '<button type="button" data-act="vtype" data-id="' + esc(x.id) + '" aria-pressed="' + (x.id === typeId) + '" class="' + (x.id === typeId ? 'on' : '') + '"><span>' + esc(x.name) + '</span></button>').join('') +
        '</div></fieldset>' +
        '<div class="f">Ảnh bằng chứng<div class="row">' + (photo ? '<img class="thumb none" src="' + photo + '" alt="Ảnh đã chụp">' : '') +
          '<label class="btn ghost none" for="vph" style="cursor:pointer">' + ic('cam') + (photo ? 'Chụp lại' : 'Chụp ảnh') + '</label>' +
          '<input id="vph" type="file" accept="image/*" capture="environment" hidden data-change="vio-photo">' +
          (photo ? '<button type="button" class="btn ghost sm none" data-act="vio-unphoto">Bỏ ảnh</button>' : '') + '</div></div>' +
        '<label class="f">Ghi chú<input type="text" id="vnote" data-input="vio-note" value="' + esc(note) + '" placeholder="VD: Kiểm tra phòng buổi sáng"></label>' +
        '<button class="btn big" type="submit">Gửi biên bản vi phạm</button></form>'
      : '';

    const byType = {};
    list.forEach(v => { byType[v.type_name] = (byType[v.type_name] || 0) + 1; });
    const summary = Object.entries(byType).sort((a, b) => b[1] - a[1])
      .map(([name, n]) => li({ name, av: false, right: chip(n + ' lần', 'b') })).join('');
    const me = session.user.id;
    const rows = list.map(v => violationRow(v, { canDelete: editable && v.date === t && (v.recorded_by === me || isPrincipal()) })).join('');

    return pageHead('Quét thẻ hoặc chọn học sinh, chụp ảnh làm bằng chứng', 'Vi phạm lớp ' + c.name) +
      '<div class="grid">' + form +
      '<div class="stack">' +
        '<section class="card"><div class="head-row"><h2>Thống kê 7 ngày theo loại lỗi</h2>' + chip(list.length + ' biên bản', list.length ? 'b' : 'ok') + '</div><div class="list">' + (summary || empty('Không có vi phạm nào trong 7 ngày.')) + '</div></section>' +
        '<section class="card"><h2>Vi phạm 7 ngày qua</h2><div class="list">' + (rows || empty('Chưa có vi phạm.')) + '</div>' +
          (editable ? '<p class="tiny sub">Biên bản chỉ xoá được trong ngày, bởi người ghi.</p>' : '') + '</section>' +
      '</div></div>';
  },

  unmount() { photo = ''; note = ''; pickedMa = ''; },

  actions: {
    vtype(el) {
      typeId = el.dataset.id;
      el.closest('.types').querySelectorAll('button').forEach(b => {
        const on = b.dataset.id === typeId;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
      });
    },

    async 'vio-scan'(el, ctx) {
      const c = currentClass();
      const students = await listByClass(c.id);
      openScanner({
        title: 'Quét thẻ học sinh vi phạm · ' + c.name,
        onCode: async text => {
          const p = parseCard(text, students, { className: c.name });
          if (p.err) return { tone: 'b', ...p.err };
          pickedMa = p.student.ma_hs;
          closeScanner();
          ctx.toast('Đã chọn ' + p.student.full_name);
          ctx.refresh();
          return { tone: 'ok', student: p.student, msg: 'Đã chọn' };
        },
      });
    },

    'vio-unphoto'(el, ctx) { photo = ''; ctx.refresh(); },

    async 'del-vio'(el, ctx) {
      if (!confirm('Xoá biên bản vi phạm này?')) return;
      await vio.remove(el.dataset.id);
      ctx.toast('Đã xoá biên bản');
      ctx.refresh();
    },
  },

  change: {
    'vio-student'(el) { pickedMa = el.value; },
    async 'vio-photo'(el, ctx) {
      const f = el.files[0];
      el.value = '';
      if (!f) return;
      photo = await shrinkImage(f);
      ctx.refresh();
    },
  },

  input: {
    'vio-note'(el) { note = el.value; },
  },

  submit: {
    async vioForm(form, ctx) {
      await vio.create({ ma_hs: document.getElementById('vsid').value, class_id: currentClass().id, type_id: typeId, note: document.getElementById('vnote').value, photo });
      photo = ''; note = ''; pickedMa = '';
      ctx.toast('Đã gửi biên bản vi phạm');
      ctx.refresh();
    },
  },
};

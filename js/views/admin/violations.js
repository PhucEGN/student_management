/* Báo cáo vi phạm theo lớp, lọc theo ngày / lớp / loại lỗi (Hiệu trưởng). */
import { todayVN, addDays, dmy, esc } from '../../core/utils.js';
import { session } from '../../core/session.js';
import * as vio from '../../services/violations.js';
import { pageHead, empty, options, chip } from '../../components/ui.js';
import { violationRow } from '../../components/violationRow.js';

let f = null;
const MAX_ROWS = 200;

export default {
  id: 'vi-pham', title: 'Vi phạm', icon: 'vio',

  async render() {
    const t = todayVN();
    f = f || { from: addDays(t, -6), to: t, classId: '', typeId: '' };
    const [rows, types] = await Promise.all([vio.report(f), vio.listTypes({ all: true })]);
    const classes = session.classes.filter(c => !f.classId || c.id === f.classId);

    const table = '<section class="card full"><div class="head-row"><h2>Tổng hợp theo lớp</h2>' + chip(rows.length + ' biên bản', rows.length ? 'b' : 'ok') + '</div>' +
      '<div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>Số biên bản</th><th>Số học sinh</th><th>Lỗi nhiều nhất</th></tr></thead><tbody>' +
      classes.map(c => {
        const rs = rows.filter(v => v.class_id === c.id);
        const byType = {};
        rs.forEach(v => { byType[v.type_name] = (byType[v.type_name] || 0) + 1; });
        const top = Object.entries(byType).sort((a, b) => b[1] - a[1])[0];
        return '<tr><td><b>' + esc(c.name) + '</b></td><td>' + (rs.length ? chip(String(rs.length), 'b') : chip('0', 'ok')) + '</td>' +
          '<td>' + new Set(rs.map(v => v.ma_hs)).size + '</td><td>' + (top ? esc(top[0]) + ' (' + top[1] + ')' : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div></section>';

    return pageHead('Từ ' + dmy(f.from) + ' đến ' + dmy(f.to), 'Báo cáo vi phạm') +
      '<form class="card" id="vioFilter"><div class="row">' +
        '<label class="f" style="flex:1 1 140px">Từ ngày<input type="date" id="vf-from" value="' + f.from + '" max="' + t + '"></label>' +
        '<label class="f" style="flex:1 1 140px">Đến ngày<input type="date" id="vf-to" value="' + f.to + '" max="' + t + '"></label>' +
        '<label class="f" style="flex:1 1 140px">Lớp<select id="vf-class"><option value="">Tất cả lớp</option>' + options(session.classes, f.classId, c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<label class="f" style="flex:1 1 200px">Loại lỗi<select id="vf-type"><option value="">Tất cả loại lỗi</option>' + options(types, f.typeId) + '</select></label>' +
        '<button class="btn none" type="submit" style="align-self:flex-end">Xem</button>' +
      '</div></form>' +
      '<div class="grid">' + table +
        '<section class="card full"><h2>Chi tiết biên bản</h2><div class="list">' +
          (rows.slice(0, MAX_ROWS).map(v => violationRow(v, { showClass: true, canDelete: true })).join('') || empty('Không có vi phạm trong khoảng này.')) +
          '</div>' + (rows.length > MAX_ROWS ? '<p class="tiny sub">Đang hiện ' + MAX_ROWS + '/' + rows.length + ' biên bản. Thu hẹp bộ lọc để xem thêm.</p>' : '') +
        '</section></div>';
  },

  actions: {
    async 'del-vio'(el, ctx) {
      if (!confirm('Xoá biên bản vi phạm này?')) return;
      await vio.remove(el.dataset.id);
      ctx.toast('Đã xoá biên bản');
      ctx.refresh();
    },
  },

  submit: {
    vioFilter(form, ctx) {
      const from = document.getElementById('vf-from').value, to = document.getElementById('vf-to').value;
      if (!from || !to || to < from) throw new Error('Khoảng ngày không hợp lệ.');
      f = { from, to, classId: document.getElementById('vf-class').value, typeId: document.getElementById('vf-type').value };
      ctx.refresh();
    },
  },
};

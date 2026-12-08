/* Về nhà cuối tuần (Cán bộ quản lý tick xác nhận; GVCN mặc định chỉ xem). */
import { esc, hm, dateOf, ddmm } from '../../core/utils.js';
import { can, staffName } from '../../core/session.js';
import { currentClass } from '../../core/state.js';
import * as hv from '../../services/homeVisits.js';
import * as gate from '../../services/gate.js';
import { listByClass } from '../../services/students.js';
import { pageHead, seg, stat, li, chip, banner, empty } from '../../components/ui.js';

let sat = null;
let roster = { id: null, list: [] }; // danh sách lớp lần vẽ gần nhất (đỡ tải lại mỗi lần tick)
const studentsOf = async c => (roster.id === c.id ? roster.list : (roster = { id: c.id, list: await listByClass(c.id) }).list);

export default {
  id: 've-nha', title: 'Về nhà', icon: 'house', area: 've_nha',

  async render() {
    const c = currentClass();
    const cur = hv.weekendOf();
    sat = sat || cur;
    const [students, going] = await Promise.all([studentsOf(c), hv.listByClass(c.id, sat)]);
    const trips = gate.latestBy(await gate.weekendTrips(sat, students.map(s => s.ma_hs)));
    const editable = can('ve_nha', c.id, true) && hv.editableWeekend(sat);
    const n = students.filter(s => going[s.ma_hs]).length;

    const choices = hv.weekendChoices(1).map(w => ({ code: w.code, name: (w.code === cur ? 'Tuần này · ' : w.code > cur ? 'Tuần sau · ' : 'Tuần trước · ') + hv.weekendLabel(w.code) }));
    const head = pageHead('Học sinh liên hệ cán bộ quản lý, cán bộ tick tên để xác nhận về nhà. Đăng ký được mọi ngày trong tuần.', 'Về nhà cuối tuần · Lớp ' + c.name) +
      seg(choices, sat, 'hv-week', 'Chọn cuối tuần');

    const stats = '<div class="stats">' + stat('Về nhà', n, 'ok') + stat('Ở lại trường', students.length - n) + stat('Sĩ số', students.length) + '</div>';

    let note = '';
    if (!can('ve_nha', c.id, true)) note = banner('n', 'Bạn chỉ có quyền xem danh sách về nhà của lớp này.');
    else if (!editable) note = banner('n', 'Cuối tuần này đã qua, danh sách đã khoá.', 'Liên hệ Ban giám hiệu nếu cần sửa.');

    const rows = students.map(s => {
      const g = going[s.ma_hs];
      const tr = trips[s.ma_hs] ? ' · ' + gate.tripText(trips[s.ma_hs]) + (trips[s.ma_hs].basis ? '' : ' (ngoài DS: ' + (trips[s.ma_hs].reason || '') + ')') : '';
      const sub = (g ? 'Xác nhận: ' + (staffName(g.confirmed_by) || '—') + ' · ' + hm(g.confirmed_at) + ' ' + ddmm(dateOf(g.confirmed_at)) : 'Mã HS ' + s.ma_hs) + tr;
      const right = editable
        ? '<div class="pick"><button aria-pressed="' + !!g + '" class="' + (g ? 'onok' : '') + '" data-act="hv-toggle" data-ma="' + esc(s.ma_hs) + '" aria-label="' +
            esc((g ? 'Bỏ xác nhận về nhà: ' : 'Xác nhận về nhà: ') + s.full_name) + '">' + (g ? '✓ Về nhà' : 'Về nhà') + '</button></div>'
        : g ? chip('Về nhà', 'ok') : chip('Ở trường', 'm');
      return li({ name: s.full_name, sub, right });
    }).join('');

    const bulk = editable && students.length
      ? '<div class="row">' +
          (n < students.length ? '<button class="btn ghost none" data-act="hv-all">Chọn cả lớp</button>' : '') +
          (n ? '<button class="btn ghost none" data-act="hv-none">Bỏ chọn hết</button>' : '') + '</div>'
      : '';

    return head + stats + note +
      '<section class="card"><div class="head-row"><h2>Danh sách lớp · ' + esc(hv.weekendLabel(sat)) + '</h2>' + chip(n + ' về nhà', n ? 'ok' : 'm') + '</div>' +
        '<div class="list">' + (rows || empty('Lớp chưa có học sinh.')) + '</div>' + bulk +
        '<p class="tiny sub">Danh sách tự gửi về Ban giám hiệu, không cần bấm gửi. Tick tên là <b>cho phép</b> về; học sinh chỉ được tính <b>về nhà</b> (vắng có phép, tự động cắt cơm) từ lúc bảo vệ quét thẻ ra cổng tới lúc quét trở lại (chậm nhất hết Chủ nhật).</p></section>';
  },

  unmount() { roster = { id: null, list: [] }; },

  actions: {
    'hv-week'(el, ctx) { sat = el.dataset.k; ctx.refresh(); },

    async 'hv-toggle'(el, ctx) {
      const going = el.getAttribute('aria-pressed') !== 'true';
      await hv.setHome(currentClass().id, sat, el.dataset.ma, going);
      ctx.refresh();
    },

    async 'hv-all'(el, ctx) {
      const c = currentClass();
      if (!confirm('Xác nhận CẢ LỚP ' + c.name + ' về nhà cuối tuần ' + hv.weekendLabel(sat) + '?')) return;
      await hv.setMany(c.id, sat, (await studentsOf(c)).map(s => s.ma_hs), true);
      ctx.toast('Đã chọn cả lớp');
      ctx.refresh();
    },

    async 'hv-none'(el, ctx) {
      const c = currentClass();
      if (!confirm('Bỏ xác nhận về nhà của tất cả học sinh lớp ' + c.name + ' (' + hv.weekendLabel(sat) + ')?')) return;
      await hv.setMany(c.id, sat, (await studentsOf(c)).map(s => s.ma_hs), false);
      ctx.toast('Đã bỏ chọn hết');
      ctx.refresh();
    },
  },
};

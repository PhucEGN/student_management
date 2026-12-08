/* Về nhà cuối tuần toàn trường (Ban giám hiệu): số lượng theo lớp, danh sách từng lớp, sửa, xuất Excel. */
import { esc, hm, ddmm, dateOf } from '../../core/utils.js';
import { staffName } from '../../core/session.js';
import * as hv from '../../services/homeVisits.js';
import * as gate from '../../services/gate.js';
import { listClassesDetailed } from '../../services/classes.js';
import { listByClass } from '../../services/students.js';
import { homeVisitsReport, homeScopes } from '../../services/reports.js';
import { downloadXlsx } from '../../lib/excel.js';
import { pageHead, options, stat, chip, li, empty } from '../../components/ui.js';
import { ic } from '../../core/icons.js';

let sat = null, classId = null, scope = '';

export default {
  id: 've-nha', title: 'Về nhà cuối tuần', icon: 'house',

  async render() {
    sat = sat || hv.weekendOf();
    const [classes, rows, allTrips] = await Promise.all([listClassesDetailed(), hv.schoolWeekend(sat), gate.weekendTrips(sat)]);
    const trips = gate.latestBy(allTrips);
    const outN = rows.filter(r => trips[r.ma_hs]).length, backN = rows.filter(r => trips[r.ma_hs]?.in_at).length;
    const extra = allTrips.filter(t => !t.basis);
    if (!classes.some(c => c.id === classId)) classId = classes[0]?.id || null;
    const sum = hv.byClassSummary(classes, rows);
    const total = classes.reduce((s, c) => s + c.size, 0);
    const cls = classes.find(c => c.id === classId);
    const students = cls ? await listByClass(cls.id) : [];
    const going = Object.fromEntries(rows.filter(r => r.class_id === classId).map(r => [r.ma_hs, r]));
    const nCls = students.filter(s => going[s.ma_hs]).length;

    // 1 hàng công cụ: chọn cuối tuần · phạm vi Excel · nút tải
    const tools = '<section class="card"><div class="row" style="align-items:flex-end">' +
        '<label class="f" style="flex:1 1 240px">Cuối tuần<select data-change="hv-week">' + options(hv.weekendChoices(8), sat, w => w.code) + '</select></label>' +
        '<label class="f" style="flex:2 1 300px">Xuất Excel<select data-search data-change="hv-scope">' + options(homeScopes(), scope, o => o.code) + '</select></label>' +
        '<button class="btn none" data-act="hv-xl">' + ic('excel', 18) + 'Tải Excel</button></div></section>';
    // thứ tự theo diễn biến: về nhà → ra cổng → trở lại
    const stats = '<div class="stats">' + stat('Học sinh về nhà', rows.length, 'ok') + stat('Đã ra cổng', outN) + stat('Đã trở lại', backN, 'ok') +
      stat('Ra cổng ngoài danh sách', extra.length, extra.length ? 'w' : '') + stat('Ở lại trường', Math.max(0, total - rows.length)) +
      stat('Lớp có học sinh về', sum.filter(x => x.going.length).length + '/' + classes.length) + '</div>';

    const table = '<section class="card"><h2>Theo lớp</h2><div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>Sĩ số</th><th>Về nhà</th><th>Đã ra cổng</th><th>Đã trở lại</th><th></th></tr></thead><tbody>' +
      sum.map(x => '<tr><td><b>' + esc(x.cls.name) + '</b><span class="cell-sub">' + esc(x.cls.homeroom_name || '') + '</span></td><td>' + x.size + '</td>' +
        '<td>' + (x.going.length ? chip(String(x.going.length), 'ok') : '0') + '</td>' +
        '<td>' + x.going.filter(r => trips[r.ma_hs]).length + '</td><td>' + x.going.filter(r => trips[r.ma_hs]?.in_at).length + '</td>' +
        '<td><button class="btn ' + (x.cls.id === classId ? '' : 'ghost ') + 'sm none" data-act="hv-pick" data-id="' + esc(x.cls.id) + '"' + (x.cls.id === classId ? ' aria-current="true"' : '') + ' aria-label="Xem lớp ' + esc(x.cls.name) + '">Xem</button></td></tr>').join('') +
      '</tbody></table></div></section>';

    const list = cls ? students.map(s => {
      const g = going[s.ma_hs];
      return li({
        name: s.full_name,
        sub: (g ? 'Xác nhận: ' + (staffName(g.confirmed_by) || '—') + ' · ' + hm(g.confirmed_at) + ' ' + ddmm(dateOf(g.confirmed_at)) : 'Mã HS ' + s.ma_hs) +
          (trips[s.ma_hs] ? ' · ' + gate.tripText(trips[s.ma_hs]) : ''),
        right: '<div class="pick"><button aria-pressed="' + !!g + '" class="' + (g ? 'onok' : '') + '" data-act="hv-toggle" data-ma="' + esc(s.ma_hs) + '" aria-label="' +
          esc((g ? 'Bỏ xác nhận về nhà: ' : 'Xác nhận về nhà: ') + s.full_name) + '">' + (g ? '✓ Về nhà' : 'Về nhà') + '</button></div>',
      });
    }).join('') : '';

    const detail = '<section class="card"><div class="head-row"><h2>Lớp</h2>' +
        '<select class="sm" data-search data-change="hv-class" aria-label="Chọn lớp">' + options(classes, classId, c => c.id, c => 'Lớp ' + c.name) + '</select>' +
        chip(nCls + '/' + students.length + ' về nhà', nCls ? 'ok' : 'm') + '</div>' +
      '<div class="list">' + (list || empty('Lớp chưa có học sinh.')) + '</div>' +
      '<p class="tiny sub">Ban giám hiệu sửa được mọi cuối tuần, kể cả cuối tuần đã qua.</p></section>';

    const names = Object.fromEntries(classes.map(c => [c.id, c.name]));
    const extraCard = '<section class="card full"><div class="head-row"><h2>Ra cổng ngoài danh sách</h2>' + chip(String(extra.length), extra.length ? 'w' : 'ok') + '</div>' +
      '<p class="sub">Học sinh không có trong danh sách về nhà / phiếu phép nhưng bảo vệ đã cho ra cổng, kèm lý do.</p><div class="list">' +
      (extra.map(t => li({ name: (t.full_name || t.ma_hs) + ' · Lớp ' + (names[t.class_id] || ''), sub: gate.tripText(t) + ' · Lý do: ' + (t.reason || '') + ' · Bảo vệ: ' + (staffName(t.out_by) || '—') })).join('') || empty('Không có.')) +
      '</div></section>';

    return pageHead('Cán bộ quản lý tick học sinh được về nhà · ' + hv.weekendLong(sat), 'Về nhà cuối tuần') +
      '<div class="stack">' + tools + stats + '<div class="cols2">' + table + detail + '</div>' + extraCard + '</div>';
  },

  actions: {
    'hv-pick'(el, ctx) { classId = el.dataset.id; ctx.refresh(); },
    async 'hv-toggle'(el, ctx) {
      await hv.setHome(classId, sat, el.dataset.ma, el.getAttribute('aria-pressed') !== 'true');
      ctx.refresh();
    },
    async 'hv-xl'(el, ctx) {
      const { filename, sheets } = await homeVisitsReport({ weekend: sat, scope });
      await downloadXlsx(filename, sheets);
      ctx.toast('Đã tải ' + filename);
    },
  },

  change: {
    'hv-week'(el, ctx) { sat = el.value; ctx.refresh(); },
    'hv-class'(el, ctx) { classId = el.value; ctx.refresh(); },
    'hv-scope'(el) { scope = el.value; },
  },
};

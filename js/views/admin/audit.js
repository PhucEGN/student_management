/* Nhật ký thay đổi dữ liệu (Hiệu trưởng): ai làm gì, lúc nào, dữ liệu trước / sau. Chỉ xem, không sửa được. */
import { todayVN, addDays, dmy, hm, dateOf, esc, byName } from '../../core/utils.js';
import { session } from '../../core/session.js';
import * as audit from '../../services/audit.js';
import { auditSheets } from '../../services/reports.js';
import { downloadXlsx } from '../../lib/excel.js';
import { pageHead, options, chip, empty } from '../../components/ui.js';
import { ic } from '../../core/icons.js';

let f = null;                          // bộ lọc đang dùng
let rows = [], more = false, keep = false;
const EXPORT_MAX = 5000;

const TONE = { leave: 'n', violation: 'b', attendance: 'ok', meal: 'w', student: 'm', staff: 'm', config: 'm' };
const ACTION = { insert: 'Thêm', update: 'Sửa', delete: 'Xoá' };

function item(r) {
  const g = audit.AUDIT_GROUPS[r.group];
  const details = r.details.length
    ? '<details class="aud-d"><summary>Chi tiết</summary><table class="data"><thead><tr><th>Mục</th><th>Trước</th><th>Sau</th></tr></thead><tbody>' +
      r.details.map(d => '<tr><td>' + esc(d.field) + '</td><td>' + esc(d.before || '—') + '</td><td><b>' + esc(d.after || '—') + '</b></td></tr>').join('') +
      '</tbody></table></details>'
    : '';
  return '<div class="aud' + (r.action === 'delete' ? ' del' : '') + '">' +
    '<div class="aud-t"><b>' + hm(r.at) + '</b><span>' + dmy(dateOf(r.at)) + '</span></div>' +
    '<div class="aud-b"><div>' + esc(r.text) + '</div>' +
      '<div class="aud-m">' + chip(g?.name || r.table_name, TONE[r.group] || 'm') + ' ' + chip(ACTION[r.action] || r.action, r.action === 'delete' ? 'b' : 'm') +
      ' <span>' + esc(r.actor_name || 'Hệ thống (ngoài web)') + '</span></div>' + details + '</div></div>';
}

export default {
  id: 'nhat-ky', title: 'Nhật ký', icon: 'history',

  async render() {
    const t = todayVN();
    f = f || { from: addDays(t, -6), to: t, actor: '', group: '', classId: '' };
    if (!keep) {
      rows = await audit.feed(f);
      more = rows.length === audit.PAGE;
    }
    keep = false;
    const people = Object.values(session.directory).sort(byName);
    const groups = Object.entries(audit.AUDIT_GROUPS).map(([code, g]) => ({ code, name: g.name }));

    return pageHead('Mọi thay đổi dữ liệu do database tự ghi lại, không ai sửa hay xoá được', 'Nhật ký') +
      '<form class="card" id="audFilter"><div class="row">' +
        '<label class="f" style="flex:1 1 140px">Từ ngày<input type="date" id="af-from" value="' + f.from + '" max="' + t + '"></label>' +
        '<label class="f" style="flex:1 1 140px">Đến ngày<input type="date" id="af-to" value="' + f.to + '" max="' + t + '"></label>' +
        '<label class="f" style="flex:1 1 180px">Loại dữ liệu<select id="af-group"><option value="">Tất cả</option>' + options(groups, f.group, g => g.code) + '</select></label>' +
      '</div><div class="row">' +
        '<label class="f" style="flex:1 1 240px">Người làm<select id="af-actor" data-search><option value="">Tất cả mọi người</option>' + options(people, f.actor, s => s.id, s => s.full_name) + '</select></label>' +
        '<label class="f" style="flex:1 1 180px">Lớp<select id="af-class" data-search><option value="">Tất cả lớp</option>' + options(session.classes, f.classId, c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<button class="btn none" type="submit" style="align-self:flex-end">Xem</button>' +
      '</div></form>' +
      '<section class="card"><div class="head-row"><h2>' + (rows.length ? rows.length + (more ? '+' : '') + ' thay đổi' : 'Không có thay đổi') + '</h2>' +
        (rows.length ? '<button class="btn ghost sm" type="button" data-act="aud-xl">' + ic('excel', 16) + 'Xuất Excel</button>' : '') + '</div>' +
        '<p class="tiny sub">Ghi lại: mọi thao tác với phiếu phép, học sinh, tài khoản, phân công, danh mục; mọi lần xoá; mọi lần sửa điểm danh, giờ ăn, biên bản vi phạm. ' +
          'Lượt quét thẻ và ghi mới hằng ngày của giáo viên không ghi ở đây (đã lưu người ghi, giờ ghi ngay trên từng bản ghi).</p>' +
        '<div class="aud-list">' + (rows.map(item).join('') || empty('Không có thay đổi nào khớp bộ lọc.')) + '</div>' +
        (more ? '<div class="row"><button class="btn ghost" type="button" data-act="aud-more">Tải thêm</button></div>' : '') +
      '</section>';
  },

  actions: {
    async 'aud-more'(el, ctx) {
      const next = await audit.feed(f, { before: rows[rows.length - 1].id });
      rows = rows.concat(next);
      more = next.length === audit.PAGE;
      keep = true;
      await ctx.refresh();
    },
    async 'aud-xl'(el, ctx) {
      const all = await audit.feed(f, { limit: EXPORT_MAX });
      const { filename, sheets } = auditSheets(all, f, f.group ? audit.AUDIT_GROUPS[f.group].name : '');
      await downloadXlsx(filename, sheets);
      ctx.toast(all.length >= EXPORT_MAX ? 'Đã xuất ' + EXPORT_MAX + ' dòng mới nhất. Thu hẹp khoảng ngày để xuất phần còn lại.' : 'Đã tải ' + filename);
    },
  },

  submit: {
    audFilter(form, ctx) {
      const v = id => document.getElementById(id).value;
      if (!v('af-from') || !v('af-to') || v('af-to') < v('af-from')) throw new Error('Khoảng ngày không hợp lệ.');
      f = { from: v('af-from'), to: v('af-to'), actor: v('af-actor'), group: v('af-group'), classId: v('af-class') };
      ctx.refresh();
    },
  },
};

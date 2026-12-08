/* Báo cáo & xuất Excel (Hiệu trưởng): học sinh vắng, chuyên cần, phiếu phép, vi phạm, suất ăn, về nhà, danh sách. */
import { todayVN, addDays, dmy, esc } from '../../core/utils.js';
import { session } from '../../core/session.js';
import * as rp from '../../services/reports.js';
import { downloadXlsx } from '../../lib/excel.js';
import { pageHead, options, chip, seg, empty, stat } from '../../components/ui.js';
import { ic } from '../../core/icons.js';
import { weekendOf, weekendChoices } from '../../services/homeVisits.js';

let f = null;       // { from, to, preset, classId }
let hvf = null;     // về nhà: { weekend, scope }
const PREVIEW = 15;

const monthStart = d => d.slice(0, 8) + '01';
const monthEnd = d => addDays(monthStart(addDays(monthStart(d), 32)), -1);
const PRESETS = [
  { code: 'month', name: 'Tháng này' },
  { code: 'prev', name: 'Tháng trước' },
  { code: 'week', name: '7 ngày qua' },
  { code: 'today', name: 'Hôm nay' },
];
function presetRange(code) {
  const t = todayVN();
  if (code === 'month') return { from: monthStart(t), to: t };
  if (code === 'prev') { const p = addDays(monthStart(t), -1); return { from: monthStart(p), to: monthEnd(p) }; }
  if (code === 'week') return { from: addDays(t, -6), to: t };
  return { from: t, to: t };
}

const REPORTS = {
  absences:   { build: () => rp.absencesReport(f) },
  attendance: { build: () => rp.attendanceReport(f) },
  leaves:     { build: () => rp.leavesReport(f) },
  violations: { build: () => rp.violationsReport(f) },
  meals:      { build: () => rp.mealsReport(f) },
  home:       { build: () => rp.homeVisitsReport(hvf) },
  students:   { build: () => rp.studentsReport() },
  staff:      { build: () => rp.staffReport() },
};

const xlBtn = (key, text = 'Tải Excel') =>
  '<button class="btn" type="button" data-act="xl" data-r="' + key + '">' + ic('excel', 18) + esc(text) + '</button>';

const card = (title, desc, key, extra = '') =>
  '<section class="card"><h2>' + esc(title) + '</h2><p class="sub">' + esc(desc) + '</p>' + extra +
  '<div class="row">' + xlBtn(key) + '</div></section>';

export default {
  id: 'bao-cao', title: 'Báo cáo & Excel', icon: 'excel',

  async render() {
    const t = todayVN();
    f = f || { ...presetRange('month'), preset: 'month', classId: '' };
    hvf = hvf || { weekend: weekendOf(), scope: '' };
    const rows = await rp.absences(f);
    const sum = rp.absenceSummary(rows);
    const top = [...sum].sort((a, b) => b.unexcused - a.unexcused || b.total - a.total).slice(0, PREVIEW);
    const count = k => rows.filter(r => r.status === k).length;

    const absCard = '<section class="card full"><div class="head-row"><h2>Học sinh vắng</h2>' + chip(sum.length + ' học sinh', sum.length ? 'w' : 'ok') + '</div>' +
      '<p class="sub">Mỗi học sinh vắng bao nhiêu buổi (có phép / không phép / chưa xác nhận), kèm danh sách từng buổi. Học sinh có phiếu phép được tính là vắng có phép.</p>' +
      '<div class="row"><label class="f" style="flex:0 1 240px">Lớp<select data-search data-change="rp-class"><option value="">Tất cả lớp</option>' +
        options(session.classes, f.classId, c => c.id, c => 'Lớp ' + c.name) + '</select></label></div>' +
      '<div class="stats">' + stat('Lượt vắng có phép', count('excused'), 'ok') + stat('Lượt vắng không phép', count('unexcused'), 'b') +
        stat('Chưa xác nhận lý do', count('pending'), count('pending') ? 'w' : '') + '</div>' +
      (top.length
        ? '<div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>Họ tên</th><th>Có phép</th><th>Không phép</th><th>Chưa xác nhận</th><th>Tổng buổi</th></tr></thead><tbody>' +
          top.map(s => '<tr><td><b>' + esc(s.class_name) + '</b></td><td>' + esc(s.full_name) + ' <span class="cell-sub">' + esc(s.ma_hs) + '</span></td><td>' + s.excused + '</td>' +
            '<td>' + (s.unexcused ? chip(String(s.unexcused), 'b') : '0') + '</td><td>' + (s.pending ? chip(String(s.pending), 'w') : '0') + '</td><td><b>' + s.total + '</b></td></tr>').join('') +
          '</tbody></table></div>' + (sum.length > PREVIEW ? '<p class="tiny sub">Đang hiện ' + PREVIEW + '/' + sum.length + ' học sinh vắng nhiều nhất. Danh sách đủ có trong file Excel.</p>' : '')
        : empty('Không có học sinh vắng trong khoảng này (hoặc chưa có buổi điểm danh nào).')) +
      '<div class="row">' + xlBtn('absences') + '</div></section>';

    return pageHead('Tải file Excel để lưu trữ, in hoặc gửi cấp trên', 'Báo cáo & Excel') +
      '<section class="card"><h2>Khoảng thời gian</h2>' + seg(PRESETS, f.preset, 'rp-preset', 'Chọn nhanh khoảng thời gian') +
        '<form class="row" id="rpRange">' +
          '<label class="f" style="flex:1 1 150px">Từ ngày<input type="date" id="rp-from" value="' + f.from + '" max="' + t + '"></label>' +
          '<label class="f" style="flex:1 1 150px">Đến ngày<input type="date" id="rp-to" value="' + f.to + '" max="' + t + '"></label>' +
          '<button class="btn ghost none" type="submit" style="align-self:flex-end">Áp dụng</button>' +
        '</form><p class="tiny sub">Đang xem: ' + (f.from === f.to ? 'ngày ' + dmy(f.from) : 'từ ' + dmy(f.from) + ' đến ' + dmy(f.to)) + '. Áp dụng cho mọi báo cáo theo ngày bên dưới.</p></section>' +
      '<div class="cols3 even">' + absCard +
        card('Chuyên cần theo lớp', 'Mỗi lớp: số buổi đã gửi / chưa gửi / không điểm danh, số lượt có mặt và vắng, tỉ lệ chuyên cần. Kèm danh sách buổi báo không điểm danh và lý do.', 'attendance') +
        card('Phiếu phép', 'Tất cả phiếu phép có hiệu lực trong khoảng ngày: học sinh, lý do, số ngày, trạng thái, người lập, người duyệt.', 'leaves') +
        card('Vi phạm', 'Tổng hợp theo lớp × loại lỗi, theo từng học sinh, và chi tiết từng biên bản (giờ, ghi chú, người ghi).', 'violations') +
        card('Suất ăn', 'Số học sinh đã ăn / cắt cơm / không đến theo từng ngày và bữa, theo lớp. Dùng để đối chiếu với nhà bếp.', 'meals') +
        card('Danh sách học sinh', 'Toàn trường năm học ' + session.year.name + ': sĩ số theo lớp (nam/nữ) và danh sách học sinh kèm GVCN, trạng thái. Không phụ thuộc khoảng ngày.', 'students') +
        card('Cán bộ & phân công', 'Danh sách cán bộ có tài khoản, email, trạng thái, lớp chủ nhiệm và bảng phân công người × lớp × lĩnh vực.', 'staff') +
        // Về nhà: có ô chọn riêng nên trải hết chiều ngang, các ô + nút trên 1 hàng
        '<section class="card full"><h2>Về nhà cuối tuần</h2><p class="sub">Chọn 1 lớp: danh sách tên học sinh về nhà (kèm người xác nhận, giờ ra cổng / trở lại) và học sinh ở lại. Chọn toàn trường hoặc 1 khối: từng lớp kèm số lượng. Không phụ thuộc khoảng ngày ở trên.</p>' +
          '<div class="row" style="align-items:flex-end"><label class="f" style="flex:1 1 240px">Cuối tuần<select data-change="hv-week">' + options(weekendChoices(8), hvf.weekend, w => w.code) + '</select></label>' +
          '<label class="f" style="flex:2 1 300px">Phạm vi<select data-search data-change="hv-scope">' + options(rp.homeScopes(), hvf.scope, o => o.code) + '</select></label>' +
          xlBtn('home').replace('class="btn"', 'class="btn none"') + '</div></section>' +
      '</div>';
  },

  actions: {
    'rp-preset'(el, ctx) {
      f = { ...f, ...presetRange(el.dataset.k), preset: el.dataset.k };
      ctx.refresh();
    },
    async xl(el, ctx) {
      const { filename, sheets } = await REPORTS[el.dataset.r].build();
      await downloadXlsx(filename, sheets);
      ctx.toast('Đã tải ' + filename);
    },
  },

  change: {
    'rp-class'(el, ctx) { f = { ...f, classId: el.value }; ctx.refresh(); },
    'hv-week'(el) { hvf = { ...hvf, weekend: el.value }; },
    'hv-scope'(el) { hvf = { ...hvf, scope: el.value }; },
  },

  submit: {
    rpRange(form, ctx) {
      const from = document.getElementById('rp-from').value, to = document.getElementById('rp-to').value;
      if (!from || !to || to < from) throw new Error('Khoảng ngày không hợp lệ.');
      f = { ...f, from, to, preset: PRESETS.find(p => { const r = presetRange(p.code); return r.from === from && r.to === to; })?.code || '' };
      ctx.refresh();
    },
  },
};

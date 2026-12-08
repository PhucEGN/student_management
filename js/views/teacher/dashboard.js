/* Tổng quan của lớp đang chọn. Mỗi khối chỉ hiện khi người dùng có quyền lĩnh vực tương ứng. */
import { todayVN, vnDate, addDays, ddmm, SDOW, dowOf, esc } from '../../core/utils.js';
import { ic } from '../../core/icons.js';
import { session, can, sessionName, mealName } from '../../core/session.js';
import { currentClass, defaultSession, defaultMeal } from '../../core/state.js';
import { listByClass } from '../../services/students.js';
import * as att from '../../services/attendance.js';
import * as leaves from '../../services/leaves.js';
import * as vio from '../../services/violations.js';
import * as meals from '../../services/meals.js';
import * as hv from '../../services/homeVisits.js';
import { pageHead, seg, stat, li, chip, statusChip, empty, banner } from '../../components/ui.js';
import { violationRow } from '../../components/violationRow.js';

let sess = null;

const MARK = {
  present:   ['o', '✓', 'Có mặt'],
  excused:   ['p', 'P', 'Có phép'],
  unexcused: ['k', 'K', 'Không lý do'],
  pending:   ['n', '–', 'Chưa điểm danh'],
  skip:      ['n', 'N', 'Không điểm danh'],
  off:       ['n', 'N', 'Nghỉ theo lịch'],
};

async function attendanceBlock(c, t, students) {
  const sn = sessionName(sess).toLowerCase();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
  const [day, g] = await Promise.all([att.getDay(c.id, t, sess), att.weekGrid(c.id, dates, sess)]);
  const st = day.stats;
  const label = day.off ? 'Buổi này nghỉ theo lịch'
    : day.status === 'da_gui' ? 'Xem lại điểm danh buổi ' + sn
    : day.status === 'khong_diem_danh' ? 'Buổi này không điểm danh'
    : 'Bắt đầu điểm danh buổi ' + sn;
  const top = seg(session.settings.attendance_sessions.map(s => ({ code: s.code, name: 'Buổi ' + s.name.toLowerCase() })), sess, 'sess', 'Chọn buổi') +
    '<div class="stats">' + stat('Có mặt', st.p, 'ok') + stat('Vắng có phép', st.ex, 'w') + stat('Vắng không lý do', st.un, 'b') + stat('Chưa điểm danh', st.pend, 'p') + '</div>' +
    (day.off ? banner('n', 'Nghỉ theo lịch nhà trường', day.off.reason) : '') +
    '<div class="row"><a class="btn big" href="#diem-danh">' + ic('scan', 22) + esc(label) + '</a></div>';
  const head = '<tr><th>Học sinh</th>' + dates.map(d => '<th>' + SDOW[dowOf(d)] + '<br><small>' + ddmm(d) + '</small></th>').join('') + '</tr>';
  const rows = students.map(s => '<tr><td>' + esc(s.full_name) + '</td>' + dates.map(d => {
    const m = MARK[g.cells[d][s.ma_hs]] || MARK.pending;
    return '<td><span class="mk ' + m[0] + '" title="' + m[2] + '">' + m[1] + '</span></td>';
  }).join('') + '</tr>').join('');
  const grid = '<section class="card full"><div class="head-row"><h2>Bảng điểm danh 7 ngày (buổi ' + sn + ')</h2>' +
    '<span class="sub">✓ có mặt · P có phép · K không lý do · N không điểm danh</span></div>' +
    '<div class="scroll"><table><thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div></section>';
  return { top, grid };
}

async function mealCard(c, t) {
  const meal = defaultMeal();
  const d = await meals.getMeal(c.id, t, meal);
  const st = d.stats, max = meals.maxMinutes();
  const row = (label, n, tone) => li({ name: label, av: false, right: chip(String(n), tone) });
  return '<section class="card"><div class="head-row"><h2>Giờ ăn · ' + esc(mealName(meal)) + '</h2>' + (d.closed ? chip('Đã chốt', 'ok') : '') + '</div>' +
    (d.off ? empty('Hôm nay nghỉ theo lịch.') : '<div class="list">' +
      row('Đang trong phòng ăn', st.inside, 'm') + row('Đã ăn xong', st.done, 'ok') + row('Cắt cơm / có phép', st.skip, 'w') +
      row(d.closed ? 'Không đến ăn' : 'Chưa đến', st.pend, st.pend && d.closed ? 'b' : 'm') +
      (st.over ? row('Ở quá ' + max + ' phút', st.over, 'w') : '') + '</div>') +
    '<a href="#gio-an" class="strong">Mở trang giờ ăn →</a></section>';
}

export default {
  id: 'tong-quan', title: 'Tổng quan', icon: 'home', area: null,

  async render() {
    const c = currentClass(), t = todayVN();
    sess = sess || defaultSession();
    const students = await listByClass(c.id);
    const names = Object.fromEntries(students.map(s => [s.ma_hs, s.full_name]));

    // Các khối độc lập nhau → tải song song cho nhanh
    const [a, vioList, leaveList, meal, home] = await Promise.all([
      can('diem_danh', c.id) ? attendanceBlock(c, t, students) : null,
      can('vi_pham', c.id) ? vio.listByClass(c.id, { from: addDays(t, -6), to: t }) : null,
      can('phieu_phep', c.id) ? leaves.listByClass(c.id) : null,
      can('gio_an', c.id) ? mealCard(c, t) : null,
      can('ve_nha', c.id) ? hv.listByClass(c.id, hv.weekendOf(t)) : null,
    ]);

    const cards = [];
    if (a) cards.push(a.grid);
    if (vioList) {
      cards.push('<section class="card"><div class="head-row"><h2>Vi phạm trong 7 ngày</h2>' + chip(String(vioList.length), vioList.length ? 'b' : 'ok') + '</div><div class="list">' +
        (vioList.slice(0, 6).map(v => violationRow(v)).join('') || empty('Chưa có vi phạm nào trong tuần.')) + '</div>' +
        '<a href="#vi-pham" class="strong">' + (can('vi_pham', c.id, true) ? 'Ghi nhận vi phạm →' : 'Xem chi tiết →') + '</a></section>');
    }
    if (leaveList) {
      const live = leaveList.filter(l => ['approved', 'pending'].includes(l.status) && l.to_date >= t);
      cards.push('<section class="card"><h2>Phiếu phép đang hiệu lực</h2><div class="list">' +
        (live.map(l => li({ name: names[l.ma_hs] || l.ma_hs, sub: ddmm(l.from_date) + ' → ' + ddmm(l.to_date) + ' · ' + l.reason, right: statusChip(leaves.LEAVE_STATUS[l.status]) })).join('') || empty('Không có phiếu phép nào.')) +
        '</div><a href="#phieu-phep" class="strong">Lập phiếu phép →</a></section>');
    }
    if (meal) cards.push(meal);
    if (home) {
      const going = students.filter(s => home[s.ma_hs]);
      cards.push('<section class="card"><div class="head-row"><h2>Về nhà cuối tuần · ' + esc(hv.weekendLabel(hv.weekendOf(t))) + '</h2>' + chip(going.length + '/' + students.length, going.length ? 'ok' : 'm') + '</div>' +
        '<div class="list">' + (going.slice(0, 6).map(s => li({ name: s.full_name, sub: 'Mã HS ' + s.ma_hs, right: chip('Về nhà', 'ok') })).join('') || empty('Chưa có học sinh nào đăng ký về nhà.')) +
        (going.length > 6 ? '<p class="tiny sub">… và ' + (going.length - 6) + ' học sinh khác</p>' : '') + '</div>' +
        '<a href="#ve-nha" class="strong">' + (can('ve_nha', c.id, true) ? 'Xác nhận học sinh về nhà →' : 'Xem danh sách →') + '</a></section>');
    }

    return pageHead(vnDate(t), 'Lớp ' + c.name + ' · ' + students.length + ' học sinh') + (a ? a.top : '') +
      '<div class="grid">' + cards.join('') + '</div>';
  },

  actions: {
    sess(el, ctx) { sess = el.dataset.k; ctx.refresh(); },
  },
};

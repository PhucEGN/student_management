/* Tổng quan toàn trường theo ngày (Hiệu trưởng). */
import { todayVN, vnDate, hm, ddmm, esc, daysBetween } from '../../core/utils.js';
import { session, sessionName } from '../../core/session.js';
import { defaultSession } from '../../core/state.js';
import { schoolDay } from '../../services/attendance.js';
import { schoolMeals } from '../../services/meals.js';
import { listAll } from '../../services/leaves.js';
import { report } from '../../services/violations.js';
import { listClassesDetailed } from '../../services/classes.js';
import { pageHead, seg, stat, li, chip, empty } from '../../components/ui.js';

let date = null, sess = null;

function attCell(s) {
  if (s.off) return chip('Nghỉ', 'n') + '<span class="cell-sub">' + esc(s.off.reason) + '</span>';
  if (s.status === 'khong_diem_danh') return chip('Không điểm danh', 'n') + '<span class="cell-sub">' + esc(s.skip_reason) + '</span>';
  const st = s.stats, nums = st.p + '/' + st.total + ' · P' + st.ex + ' · K' + st.un;
  if (s.status === 'da_gui') return chip('Đã gửi ' + hm(s.submitted_at), 'ok') + '<span class="cell-sub">' + nums + '</span>';
  return (st.p || st.ex || st.un ? chip('Đang điểm danh', 'w') : chip('Chưa điểm danh', 'm')) + '<span class="cell-sub">' + nums + '</span>';
}

function mealCell(m) {
  const st = m.stats;
  if (m.off) return chip('Nghỉ', 'n');
  if (m.closed) return chip('Đã chốt', 'ok') + '<span class="cell-sub">' + st.done + ' ăn · ' + st.skip + ' cắt · ' + st.pend + ' không đến</span>';
  if (m.started) return chip('Đang mở', 'w') + '<span class="cell-sub">' + (st.inside + st.done) + ' đã vào · ' + st.skip + ' cắt</span>';
  return chip('Chưa bắt đầu', 'm');
}

export default {
  id: 'tong-quan', title: 'Tổng quan', icon: 'home',

  async render() {
    const t = todayVN();
    date = date || t;
    sess = sess || defaultSession();
    const S = session.settings;
    const [att, ml, pending, vios, classes] = await Promise.all([
      schoolDay(date), schoolMeals(date), listAll({ status: 'pending' }), report({ from: date, to: date }), listClassesDetailed(),
    ]);
    const gvcn = Object.fromEntries(classes.map(c => [c.id, c.homeroom_name]));

    /* thống kê buổi đang chọn */
    let need = 0, sent = 0, p = 0, ex = 0, un = 0, pend = 0;
    for (const r of att) {
      const s = r.sessions[sess];
      if (s.off || s.status === 'khong_diem_danh') continue;
      need++;
      if (s.status === 'da_gui') sent++;
      p += s.stats.p; ex += s.stats.ex; un += s.stats.un; pend += s.stats.pend;
    }

    const attTable = '<section class="card full"><h2>Điểm danh theo lớp</h2><div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>GVCN</th>' +
      S.attendance_sessions.map(s => '<th>Buổi ' + esc(s.name.toLowerCase()) + '</th>').join('') + '</tr></thead><tbody>' +
      att.map(r => '<tr><td><b>' + esc(r.cls.name) + '</b></td><td>' + esc(gvcn[r.cls.id] || '—') + '</td>' +
        S.attendance_sessions.map(s => '<td>' + attCell(r.sessions[s.code]) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div><p class="tiny sub">P = vắng có phép, K = vắng không lý do.</p></section>';

    const mealTable = '<section class="card full"><h2>Giờ ăn theo lớp</h2><div class="scroll"><table class="data"><thead><tr><th>Lớp</th>' +
      S.meals.map(m => '<th>' + esc(m.name) + '</th>').join('') + '</tr></thead><tbody>' +
      ml.map(r => '<tr><td><b>' + esc(r.cls.name) + '</b></td>' + S.meals.map(m => '<td>' + mealCell(r.meals[m.code]) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div></section>';

    const leaveCard = '<section class="card"><div class="head-row"><h2>Phiếu phép chờ duyệt</h2>' + chip(String(pending.length), pending.length ? 'w' : 'ok') + '</div><div class="list">' +
      (pending.slice(0, 5).map(l => li({ name: l.student_name + ' · ' + l.class_name, sub: ddmm(l.from_date) + ' → ' + ddmm(l.to_date) + ' (' + (daysBetween(l.from_date, l.to_date) + 1) + ' ngày) · ' + l.reason })).join('') || empty('Không có phiếu nào chờ duyệt.')) +
      '</div><a href="#duyet-phep" class="strong">Mở trang duyệt phép →</a></section>';

    const byClass = {};
    vios.forEach(v => { byClass[v.class_name] = (byClass[v.class_name] || 0) + 1; });
    const vioCard = '<section class="card"><div class="head-row"><h2>Vi phạm trong ngày</h2>' + chip(String(vios.length), vios.length ? 'b' : 'ok') + '</div><div class="list">' +
      (Object.entries(byClass).sort((a, b) => b[1] - a[1]).map(([name, n]) => li({ name: 'Lớp ' + name, av: false, right: chip(n + ' biên bản', 'b') })).join('') || empty('Không có vi phạm.')) +
      '</div><a href="#vi-pham" class="strong">Xem báo cáo vi phạm →</a></section>';

    return pageHead(vnDate(date) + (date === t ? ' · Hôm nay' : ''), 'Toàn trường · ' + att.length + ' lớp') +
      '<div class="row"><label class="f none">Xem ngày<input type="date" data-change="ht-date" value="' + date + '" max="' + t + '"></label></div>' +
      seg(S.attendance_sessions.map(s => ({ code: s.code, name: 'Buổi ' + s.name.toLowerCase() })), sess, 'sess', 'Chọn buổi') +
      '<div class="stats">' +
        stat('Lớp đã gửi báo cáo', sent + ' / ' + need, sent === need ? 'ok' : '') +
        stat('Có mặt', p, 'ok') + stat('Vắng có phép', ex, 'w') + stat('Vắng không lý do', un, 'b') + stat('Chưa điểm danh', pend, 'p') +
      '</div>' +
      '<div class="grid">' + attTable + leaveCard + vioCard + mealTable + '</div>' +
      '<p class="sub">Buổi đang chọn: ' + esc(sessionName(sess)) + '. Số liệu cập nhật mỗi khi giáo viên quét thẻ hoặc gửi báo cáo.</p>';
  },

  actions: {
    sess(el, ctx) { sess = el.dataset.k; ctx.refresh(); },
  },

  change: {
    'ht-date'(el, ctx) { date = el.value || todayVN(); ctx.refresh(); },
  },
};

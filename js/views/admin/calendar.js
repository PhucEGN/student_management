/* Lịch nghỉ toàn trường/lớp + lý do các lớp báo không điểm danh (Hiệu trưởng). */
import { todayVN, addDays, dmy, ddmm, esc } from '../../core/utils.js';
import { session, sessionName } from '../../core/session.js';
import * as cal from '../../services/calendar.js';
import { listSkips } from '../../services/attendance.js';
import { pageHead, li, empty, options, chip } from '../../components/ui.js';

export default {
  id: 'lich-nghi', title: 'Lịch nghỉ', icon: 'cal',

  async render() {
    const t = todayVN(), from = addDays(t, -30);
    const [offs, skips] = await Promise.all([cal.listOff({ from }), listSkips({ from })]);
    const cls = Object.fromEntries(session.classes.map(c => [c.id, c.name]));
    const sessOpts = [{ code: '', name: 'Cả ngày' }, ...session.settings.attendance_sessions.map(s => ({ code: s.code, name: 'Buổi ' + s.name.toLowerCase() }))];

    const offHtml = offs.map(o => li({
      name: dmy(o.date) + ' · ' + (o.session ? 'Buổi ' + sessionName(o.session).toLowerCase() : 'Cả ngày'),
      sub: (o.class_id ? 'Lớp ' + (cls[o.class_id] || '?') : 'Toàn trường') + ' · ' + o.reason,
      av: false,
      right: (o.date < t ? chip('Đã qua', 'm') : '') + '<button class="x" data-act="del-off" data-id="' + esc(o.id) + '" aria-label="Xoá ngày nghỉ">✕</button>',
    })).join('');

    const skipHtml = skips.map(s => li({
      name: ddmm(s.date) + ' · Lớp ' + s.class_name + ' · Buổi ' + sessionName(s.session).toLowerCase(),
      sub: s.skip_reason + (s.by_name ? ' · ' + s.by_name : ''), av: false,
    })).join('');

    return pageHead('Ngày nghỉ không cần điểm danh và quản lý giờ ăn', 'Lịch nghỉ') +
      '<div class="grid">' +
      '<form class="card" id="offForm"><h2>Thêm ngày nghỉ</h2>' +
        '<div class="row"><label class="f" style="flex:1 1 140px">Ngày<input type="date" id="off-date" value="' + t + '" required></label>' +
        '<label class="f" style="flex:1 1 140px">Buổi<select id="off-sess">' + options(sessOpts, '', o => o.code) + '</select></label></div>' +
        '<label class="f">Phạm vi<select id="off-class"><option value="">Toàn trường</option>' + options(session.classes, '', c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<label class="f">Lý do<input type="text" id="off-reason" required placeholder="VD: Nghỉ lễ Quốc khánh"></label>' +
        '<button class="btn" type="submit">Thêm ngày nghỉ</button>' +
        '<p class="tiny sub">Nghỉ cả ngày thì giờ ăn của ngày đó cũng được bỏ qua.</p></form>' +
      '<section class="card"><h2>Ngày nghỉ (từ ' + ddmm(from) + ')</h2><div class="list">' + (offHtml || empty('Chưa có ngày nghỉ.')) + '</div></section>' +
      '<section class="card full"><h2>Lớp báo không điểm danh (30 ngày)</h2><div class="list">' + (skipHtml || empty('Không có buổi nào.')) + '</div></section>' +
      '</div>';
  },

  actions: {
    async 'del-off'(el, ctx) {
      if (!confirm('Xoá ngày nghỉ này?')) return;
      await cal.removeOff(el.dataset.id);
      ctx.refresh();
    },
  },

  submit: {
    async offForm(form, ctx) {
      await cal.addOff({
        date: document.getElementById('off-date').value, session: document.getElementById('off-sess').value,
        class_id: document.getElementById('off-class').value, reason: document.getElementById('off-reason').value,
      });
      ctx.toast('Đã thêm ngày nghỉ');
      ctx.refresh();
    },
  },
};

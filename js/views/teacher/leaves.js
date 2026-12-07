/* Phiếu phép (GVCN lập thay học sinh). */
import { todayVN, ddmm, esc, daysBetween } from '../../core/utils.js';
import { session, can } from '../../core/session.js';
import { currentClass } from '../../core/state.js';
import * as leaves from '../../services/leaves.js';
import { listByClass } from '../../services/students.js';
import { pageHead, li, statusChip, empty, options } from '../../components/ui.js';

export default {
  id: 'phieu-phep', title: 'Phiếu phép', icon: 'leave', area: 'phieu_phep',

  async render() {
    const c = currentClass(), t = todayVN();
    const editable = can('phieu_phep', c.id, true);
    const [students, list] = await Promise.all([listByClass(c.id), leaves.listByClass(c.id)]);
    const names = Object.fromEntries(students.map(s => [s.ma_hs, s.full_name]));
    const limit = session.settings.leave_auto_approve_days ?? 3;

    const form = editable
      ? '<form class="card" id="leaveForm"><h2>Tạo phiếu phép</h2>' +
        '<label class="f">Học sinh<select id="lsid" data-search required><option value="">Chọn học sinh…</option>' +
          options(students, '', s => s.ma_hs, s => s.full_name + ' (' + s.ma_hs + ')') + '</select></label>' +
        '<div class="row"><label class="f" style="flex:1 1 140px">Từ ngày<input type="date" id="lfrom" value="' + t + '" min="' + t + '" required></label>' +
        '<label class="f" style="flex:1 1 140px">Đến ngày<input type="date" id="lto" value="' + t + '" min="' + t + '" required></label></div>' +
        '<label class="f">Lý do<input type="text" id="lreason" placeholder="VD: Phụ huynh đón đi khám bệnh" required></label>' +
        '<button class="btn big" type="submit">Lưu phiếu phép</button>' +
        '<p class="sub">Phép quá ' + limit + ' ngày cần Hiệu trưởng duyệt. Chỉ lập phép từ hôm nay trở đi.</p></form>'
      : '';

    const rows = list.map(l => {
      const live = ['approved', 'pending'].includes(l.status) && l.to_date >= t;
      const days = daysBetween(l.from_date, l.to_date) + 1;
      return li({
        name: '#' + l.no + ' · ' + (names[l.ma_hs] || l.ma_hs),
        sub: ddmm(l.from_date) + ' → ' + ddmm(l.to_date) + ' (' + days + ' ngày) · ' + l.reason,
        right: statusChip(leaves.LEAVE_STATUS[l.status]) +
          (editable && live ? '<button class="btn ghost sm none" data-act="cancel-leave" data-id="' + esc(l.id) + '">Huỷ</button>' : ''),
      });
    }).join('');

    return pageHead('Học sinh không dùng điện thoại, GVCN lập phiếu thay', 'Phiếu phép lớp ' + c.name) +
      '<div class="grid">' + form +
      '<section class="card"><h2>Danh sách phiếu phép</h2><div class="list">' + (rows || empty('Chưa có phiếu phép.')) + '</div></section></div>';
  },

  actions: {
    async 'cancel-leave'(el, ctx) {
      if (!confirm('Huỷ phiếu phép này? Học sinh sẽ không còn được tính “có phép”.')) return;
      await leaves.cancel(el.dataset.id);
      ctx.toast('Đã huỷ phiếu phép');
      ctx.refresh();
    },
  },

  submit: {
    async leaveForm(form, ctx) {
      const l = await leaves.create({
        ma_hs: document.getElementById('lsid').value,
        class_id: currentClass().id,
        from_date: document.getElementById('lfrom').value,
        to_date: document.getElementById('lto').value,
        reason: document.getElementById('lreason').value,
      });
      ctx.toast(l.status === 'pending' ? 'Đã gửi phiếu, chờ Hiệu trưởng duyệt' : 'Đã lưu phiếu phép');
      ctx.refresh();
    },
  },
};

/* Duyệt phiếu phép + lập phép (kể cả cho ngày đã qua) — Hiệu trưởng. */
import { todayVN, ddmm, esc, daysBetween } from '../../core/utils.js';
import { session } from '../../core/session.js';
import * as leaves from '../../services/leaves.js';
import { listByClass } from '../../services/students.js';
import { pageHead, li, statusChip, empty, options, chip } from '../../components/ui.js';

let formClass = null, filterClass = '';

const days = l => daysBetween(l.from_date, l.to_date) + 1;

export default {
  id: 'duyet-phep', title: 'Phiếu phép', icon: 'leave',

  async render() {
    const t = todayVN();
    const classes = session.classes;
    formClass = formClass || classes[0]?.id;
    const [students, pending, all] = await Promise.all([
      listByClass(formClass), leaves.listAll({ status: 'pending' }), leaves.listAll({ classId: filterClass, limit: 100 }),
    ]);

    const pendHtml = pending.map(l => li({
      name: l.student_name + ' · Lớp ' + l.class_name,
      sub: '#' + l.no + ' · ' + ddmm(l.from_date) + ' → ' + ddmm(l.to_date) + ' (' + days(l) + ' ngày) · ' + l.reason,
      right: '<div class="pick"><button class="onok" data-act="approve" data-id="' + esc(l.id) + '">Duyệt</button>' +
        '<button data-act="reject" data-id="' + esc(l.id) + '">Từ chối</button></div>',
    })).join('');

    const allHtml = all.map(l => li({
      name: '#' + l.no + ' · ' + l.student_name + ' · ' + l.class_name,
      sub: ddmm(l.from_date) + ' → ' + ddmm(l.to_date) + ' (' + days(l) + ' ngày) · ' + l.reason,
      right: statusChip(leaves.LEAVE_STATUS[l.status]) +
        (['approved', 'pending'].includes(l.status) ? '<button class="btn ghost sm none" data-act="cancel-leave" data-id="' + esc(l.id) + '">Huỷ</button>' : ''),
    })).join('');

    return pageHead('Phép quá ' + (session.settings.leave_auto_approve_days ?? 3) + ' ngày cần Hiệu trưởng duyệt', 'Phiếu phép toàn trường') +
      '<div class="grid">' +
      '<section class="card"><div class="head-row"><h2>Chờ duyệt</h2>' + chip(String(pending.length), pending.length ? 'w' : 'ok') + '</div><div class="list">' + (pendHtml || empty('Không có phiếu nào chờ duyệt.')) + '</div></section>' +
      '<form class="card" id="htLeaveForm"><h2>Lập phiếu phép</h2>' +
        '<p class="sub">Hiệu trưởng lập được phép cho cả ngày đã qua. Phiếu được duyệt ngay.</p>' +
        '<label class="f">Lớp<select data-change="lv-class">' + options(classes, formClass, c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<label class="f">Học sinh<select id="hlsid" data-search required><option value="">Chọn học sinh…</option>' + options(students, '', s => s.ma_hs, s => s.full_name + ' (' + s.ma_hs + ')') + '</select></label>' +
        '<div class="row"><label class="f" style="flex:1 1 140px">Từ ngày<input type="date" id="hlfrom" value="' + t + '" required></label>' +
        '<label class="f" style="flex:1 1 140px">Đến ngày<input type="date" id="hlto" value="' + t + '" required></label></div>' +
        '<label class="f">Lý do<input type="text" id="hlreason" required></label>' +
        '<button class="btn big" type="submit">Lưu phiếu phép</button></form>' +
      '<section class="card full"><div class="head-row"><h2>Tất cả phiếu phép</h2>' +
        '<select class="sm" data-change="lv-filter" aria-label="Lọc theo lớp"><option value="">Tất cả lớp</option>' + options(classes, filterClass, c => c.id, c => 'Lớp ' + c.name) + '</select></div>' +
        '<div class="list">' + (allHtml || empty('Chưa có phiếu phép.')) + '</div></section>' +
      '</div>';
  },

  actions: {
    async approve(el, ctx) { await leaves.decide(el.dataset.id, true); ctx.toast('Đã duyệt phiếu phép'); ctx.refresh(); },
    async reject(el, ctx) {
      if (!confirm('Từ chối phiếu phép này?')) return;
      await leaves.decide(el.dataset.id, false);
      ctx.toast('Đã từ chối phiếu phép');
      ctx.refresh();
    },
    async 'cancel-leave'(el, ctx) {
      if (!confirm('Huỷ phiếu phép này?')) return;
      await leaves.cancel(el.dataset.id);
      ctx.toast('Đã huỷ phiếu phép');
      ctx.refresh();
    },
  },

  change: {
    'lv-class'(el, ctx) { formClass = el.value; ctx.refresh(); },
    'lv-filter'(el, ctx) { filterClass = el.value; ctx.refresh(); },
  },

  submit: {
    async htLeaveForm(form, ctx) {
      await leaves.create({
        ma_hs: document.getElementById('hlsid').value, class_id: formClass,
        from_date: document.getElementById('hlfrom').value, to_date: document.getElementById('hlto').value,
        reason: document.getElementById('hlreason').value,
      });
      ctx.toast('Đã lưu phiếu phép');
      ctx.refresh();
    },
  },
};

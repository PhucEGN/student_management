/*
 * Lớp trưởng (Hiệu trưởng / Phó hiệu trưởng): mỗi lớp chọn 1 học sinh làm lớp trưởng, cấp tài khoản
 * và quyền điểm danh lớp mình (chỉ điểm danh: không xem / sửa giờ ăn, phép, vi phạm, thẻ QR).
 */
import { esc } from '../../core/utils.js';
import * as mon from '../../services/monitors.js';
import * as staff from '../../services/staff.js';
import { pageHead, options, chip, banner } from '../../components/ui.js';

let rows = [];
let shown = null;   // { name, email, password } — mật khẩu vừa tạo, chỉ hiện 1 lần

function statusOf(m) {
  if (!m.user_id) return chip('Chưa có tài khoản', 'm');
  if (!m.active) return chip('Đã khoá', 'b');
  if (m.must_change_password) return chip('Chưa đổi mật khẩu', 'w');
  return chip('Hoạt động', 'ok');
}

function rowHtml(r) {
  const m = r.monitor, id = esc(r.cls.id);
  const pick = '<select class="sm" data-search data-change="mon-pick" data-class="' + id + '" aria-label="Lớp trưởng lớp ' + esc(r.cls.name) + '">' +
    (m ? '' : '<option value="">— Chọn học sinh —</option>') +
    options(r.students, m?.ma_hs || '', s => s.ma_hs, s => s.full_name + ' · ' + s.ma_hs) + '</select>';
  if (!m) return '<tr><td><b>' + esc(r.cls.name) + '</b></td><td>' + pick + '</td><td colspan="4"><span class="sub">Chưa có lớp trưởng</span></td></tr>';
  const b = (act, label, cls = 'ghost') => '<button class="btn ' + cls + ' sm" data-act="' + act + '" data-class="' + id + '">' + label + '</button>';
  return '<tr><td><b>' + esc(r.cls.name) + '</b></td><td>' + pick + '</td>' +
    '<td>' + esc(m.email) + '</td><td>' + statusOf(m) + '</td>' +
    '<td><label class="check" style="white-space:nowrap"><input type="checkbox" data-change="mon-right" data-class="' + id + '"' + (r.canAttend ? ' checked' : '') + '> Điểm danh</label></td>' +
    '<td><div class="row" style="gap:6px;flex-wrap:nowrap">' +
      (m.user_id ? b('mon-email', 'Sửa email') + b('mon-reset', 'Đặt lại mật khẩu') + (m.active ? b('mon-lock', 'Khoá', 'danger') : b('mon-lock', 'Mở khoá'))
        : b('mon-create', 'Tạo tài khoản', '')) +
    '</div></td></tr>';
}

const rowOf = el => rows.find(r => r.cls.id === el.dataset.class);

export default {
  id: 'lop-truong', title: 'Lớp trưởng', icon: 'userCheck',

  async render() {
    rows = await mon.overview();
    const n = rows.filter(r => r.monitor).length, on = rows.filter(r => r.canAttend).length;
    const pw = shown
      ? '<div class="res ok"><div style="flex:1"><b>Tài khoản lớp trưởng ' + esc(shown.name) + ':</b> ' + esc(shown.email) + ' · mật khẩu <span class="pw">' + esc(shown.password) + '</span>' +
        '<div class="small">Ghi lại và đưa riêng cho em. Mật khẩu chỉ hiện một lần; lần đăng nhập đầu em sẽ phải đổi mật khẩu.</div></div>' +
        '<button class="btn ghost none" data-act="mon-hide">Đã ghi lại</button></div>'
      : '';
    return pageHead('Học sinh được cấp tài khoản chỉ để điểm danh lớp mình', 'Lớp trưởng') + pw +
      banner('n', 'Lớp trưởng chỉ điểm danh được lớp mình, trong ngày hôm nay',
        'Quét thẻ QR, đánh dấu vắng có phép / không lý do, gửi báo cáo. Không xem được giờ ăn, phiếu phép, vi phạm, thẻ QR; không báo được “không điểm danh” (việc này của GVCN). GVCN vẫn giữ quyền điểm danh như cũ.') +
      '<section class="card"><div class="head-row"><h2>Danh sách lớp trưởng</h2>' + chip(n + '/' + rows.length + ' lớp có lớp trưởng · ' + on + ' được điểm danh', on ? 'ok' : 'm') + '</div>' +
      '<p class="sub">Đổi lớp trưởng: chọn học sinh khác trong ô. Tài khoản giữ nguyên email; hãy <b>Đặt lại mật khẩu</b> rồi đưa mật khẩu mới cho em mới (em cũ không đăng nhập được nữa). Email dạng <code>…@demo.local</code> là email tạm, bấm <b>Sửa email</b> khi có email thật.</p>' +
      '<div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>Lớp trưởng</th><th>Email đăng nhập</th><th>Tài khoản</th><th>Quyền</th><th>Thao tác</th></tr></thead><tbody>' +
      rows.map(rowHtml).join('') + '</tbody></table></div></section>';
  },

  unmount() { shown = null; },

  change: {
    async 'mon-pick'(el, ctx) {
      const r = rowOf(el);
      if (!el.value) return;
      const st = r.students.find(s => s.ma_hs === el.value);
      if (r.monitor) {
        if (!confirm('Đổi lớp trưởng lớp ' + r.cls.name + ' từ ' + r.monitor.full_name + ' sang ' + st.full_name + '?\nTài khoản giữ nguyên email ' + r.monitor.email + '.')) {
          el.value = r.monitor.ma_hs; return ctx.refresh();
        }
        await mon.setMonitor(r, st.ma_hs);
        ctx.toast('Đã đổi lớp trưởng lớp ' + r.cls.name + ' sang ' + st.full_name);
        if (r.monitor.user_id && confirm('Đặt lại mật khẩu để giao tài khoản cho ' + st.full_name + '? (Nên làm: ' + r.monitor.full_name + ' sẽ không đăng nhập được nữa.)')) {
          shown = { name: st.full_name, email: r.monitor.email, password: await staff.resetPassword(r.monitor.id) };
        }
      } else {
        const res = await mon.setMonitor(r, st.ma_hs);
        if (res.password) shown = { name: st.full_name, email: mon.demoEmail(r.cls.name), password: res.password };
        ctx.toast(res.warn || 'Đã chọn ' + st.full_name + ' làm lớp trưởng lớp ' + r.cls.name);
      }
      return ctx.refresh();
    },
    async 'mon-right'(el, ctx) {
      const r = rowOf(el);
      await mon.setAttendRight(r.monitor.id, r.cls.id, el.checked);
      ctx.toast((el.checked ? 'Đã cho ' : 'Đã bỏ quyền điểm danh của ') + r.monitor.full_name + (el.checked ? ' điểm danh lớp ' + r.cls.name : ''));
      return ctx.refresh();
    },
  },

  actions: {
    'mon-hide'(el, ctx) { shown = null; return ctx.refresh(); },
    async 'mon-create'(el, ctx) {
      const m = rowOf(el).monitor;
      shown = { name: m.full_name, email: m.email, password: await staff.createAccount(m.id) };
      return ctx.refresh();
    },
    async 'mon-email'(el, ctx) {
      const m = rowOf(el).monitor;
      const email = prompt('Email đăng nhập mới cho lớp trưởng ' + m.full_name + ':', m.email);
      if (email == null || email.trim().toLowerCase() === m.email) return;
      await staff.updateEmail(m.id, email);
      ctx.toast('Đã cập nhật email');
      return ctx.refresh();
    },
    async 'mon-reset'(el, ctx) {
      const m = rowOf(el).monitor;
      if (!confirm('Đặt lại mật khẩu cho lớp trưởng ' + m.full_name + '? Mật khẩu cũ sẽ không dùng được nữa.')) return;
      shown = { name: m.full_name, email: m.email, password: await staff.resetPassword(m.id) };
      return ctx.refresh();
    },
    async 'mon-lock'(el, ctx) {
      const m = rowOf(el).monitor;
      if (m.active && !confirm('Khoá tài khoản lớp trưởng ' + m.full_name + '? Em sẽ không đăng nhập được.')) return;
      await staff.setActive(m.id, !m.active);
      ctx.toast(m.active ? 'Đã khoá tài khoản' : 'Đã mở khoá tài khoản');
      return ctx.refresh();
    },
  },
};

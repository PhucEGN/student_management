/* Tài khoản: tạo, đổi email / SĐT, đặt lại mật khẩu, khoá/mở (Hiệu trưởng). */
import { esc } from '../../core/utils.js';
import { session, principalTitle, STAFF_TYPE_NAME } from '../../core/session.js';
import * as staff from '../../services/staff.js';
import { pageHead, options, chip } from '../../components/ui.js';

let shown = null; // { name, password } — mật khẩu vừa tạo, chỉ hiện 1 lần

const TYPES = Object.entries(staff.STAFF_TYPE).map(([code, name]) => ({ code, name }));

function statusOf(s) {
  if (!s.user_id) return chip('Chưa có tài khoản', 'm');
  if (!s.active) return chip('Đã khoá', 'b');
  if (s.must_change_password) return chip('Chưa đổi mật khẩu', 'w');
  return chip('Hoạt động', 'ok');
}

function actionsOf(s) {
  if (s.id === session.user.id) return '<span class="sub">Tài khoản của bạn</span>';
  const b = (act, label, cls = 'ghost') => '<button class="btn ' + cls + ' sm" data-act="' + act + '" data-id="' + esc(s.id) + '">' + label + '</button>';
  if (!s.user_id) return b('create-account', 'Tạo tài khoản', '');
  return '<div class="row" style="gap:6px">' + b('edit-email', 'Sửa email') + b('reset-pw', 'Đặt lại mật khẩu') +
    (s.active ? b('toggle-active', 'Khoá', 'danger') : b('toggle-active', 'Mở khoá')) + '</div>';
}

// SĐT: cán bộ quản lý có SĐT thì được in trên thẻ học sinh các lớp mình quản lý (dòng QLHS)
const phoneCell = s => '<div class="row" style="gap:6px;flex-wrap:nowrap">' + (s.phone ? esc(s.phone) : '<span class="sub">Chưa có</span>') +
  '<button class="btn ghost sm" data-act="edit-phone" data-id="' + esc(s.id) + '">Sửa</button></div>';

export default {
  id: 'tai-khoan', title: 'Tài khoản', icon: 'key',

  async render() {
    const list = (await staff.listStaff()).filter(s => s.staff_type !== 'lop_truong'); // lớp trưởng: trang Lớp trưởng
    const pw = shown
      ? '<div class="res ok"><div style="flex:1"><b>Mật khẩu mặc định của ' + esc(shown.name) + ':</b> <span class="pw">' + esc(shown.password) + '</span>' +
        '<div class="small">Ghi lại và gửi riêng cho người dùng. Mật khẩu chỉ hiện một lần; họ sẽ phải đổi ở lần đăng nhập đầu.</div></div>' +
        '<button class="btn ghost none" data-act="hide-pw">Đã ghi lại</button></div>'
      : '';
    return pageHead('Chỉ người được phân công mới cần tài khoản', 'Tài khoản') + pw +
      '<section class="card"><div class="scroll"><table class="data"><thead><tr><th>Họ tên</th><th>Email</th><th>SĐT</th><th>Loại</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>' +
      list.map(s => '<tr><td><b>' + esc(s.full_name) + '</b>' + (s.role === 'principal' ? ' ' + chip(principalTitle(s), 'n') : '') + '</td>' +
        '<td>' + (s.staff_type === 'bao_ve' ? 'Tên đăng nhập: <b>' + esc(s.email.split('@')[0]) + '</b>' : esc(s.email)) + '</td><td>' + phoneCell(s) + '</td><td>' + esc(STAFF_TYPE_NAME[s.staff_type] || '') + '</td><td>' + statusOf(s) + '</td><td>' + actionsOf(s) + '</td></tr>').join('') +
      '</tbody></table></div></section>' +
      '<form class="card" id="addStaff"><h2>Thêm cán bộ / giáo viên</h2><div class="row">' +
        '<label class="f" style="flex:2 1 220px">Họ tên<input type="text" id="st-name" required></label>' +
        '<label class="f" style="flex:2 1 220px">Email<input type="email" id="st-email" required placeholder="ten@demo.local nếu chưa có email thật"></label>' +
        '<label class="f" style="flex:1 1 160px">Loại<select id="st-type">' + options(TYPES, 'giao_vien', o => o.code) + '</select></label>' +
      '</div><button class="btn" type="submit">Thêm và tạo tài khoản</button>' +
      '<p class="tiny sub">Sau khi thêm, vào trang Phân công để giao lớp và lĩnh vực. Tài khoản lớp trưởng quản lý ở trang Lớp trưởng.</p></form>';
  },

  unmount() { shown = null; },

  actions: {
    'hide-pw'(el, ctx) { shown = null; ctx.refresh(); },

    async 'create-account'(el, ctx) {
      const s = (await staff.listStaff()).find(x => x.id === el.dataset.id);
      shown = { name: s.full_name, password: await staff.createAccount(s.id) };
      ctx.refresh();
    },

    async 'edit-email'(el, ctx) {
      const s = (await staff.listStaff()).find(x => x.id === el.dataset.id);
      const email = prompt('Email mới cho ' + s.full_name + ':', s.email);
      if (email == null || email.trim() === s.email) return;
      await staff.updateEmail(s.id, email);
      ctx.toast('Đã cập nhật email');
      ctx.refresh();
    },

    async 'edit-phone'(el, ctx) {
      const s = (await staff.listStaff()).find(x => x.id === el.dataset.id);
      const note = s.staff_type === 'can_bo_quan_ly' ? '\n(Số này được in trên thẻ học sinh các lớp người này quản lý.)' : '';
      const phone = prompt('Số điện thoại của ' + s.full_name + ':' + note, s.phone || '');
      if (phone == null || phone.trim() === (s.phone || '')) return;
      await staff.updatePhone(s.id, phone);
      ctx.toast('Đã cập nhật số điện thoại');
      ctx.refresh();
    },

    async 'reset-pw'(el, ctx) {
      const s = (await staff.listStaff()).find(x => x.id === el.dataset.id);
      if (!confirm('Đặt lại mật khẩu cho ' + s.full_name + '? Mật khẩu cũ sẽ không dùng được nữa.')) return;
      shown = { name: s.full_name, password: await staff.resetPassword(s.id) };
      ctx.refresh();
    },

    async 'toggle-active'(el, ctx) {
      const s = (await staff.listStaff()).find(x => x.id === el.dataset.id);
      if (s.active && !confirm('Khoá tài khoản của ' + s.full_name + '? Người này sẽ không đăng nhập được.')) return;
      await staff.setActive(s.id, !s.active);
      ctx.toast(s.active ? 'Đã khoá tài khoản' : 'Đã mở khoá tài khoản');
      ctx.refresh();
    },
  },

  submit: {
    async addStaff(form, ctx) {
      const r = await staff.createStaff({
        full_name: document.getElementById('st-name').value, email: document.getElementById('st-email').value,
        staff_type: document.getElementById('st-type').value,
      });
      shown = { name: r.staff.full_name, password: r.password };
      ctx.refresh();
    },
  },
};

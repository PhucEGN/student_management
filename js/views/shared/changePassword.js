/* Đổi mật khẩu. Bắt buộc ở lần đăng nhập đầu tiên (must_change_password). */
import { esc } from '../../core/utils.js';
import { ic } from '../../core/icons.js';
import { CONFIG } from '../../config.js';
import { session } from '../../core/session.js';
import * as auth from '../../services/auth.js';
import { pageHead, pwInput } from '../../components/ui.js';

const forced = () => !!session.user?.must_change_password;

function fields() {
  const min = CONFIG.minPasswordLength;
  const fresh = 'autocomplete="new-password" minlength="' + min + '" required';
  return (forced() ? '' : '<label class="f">Mật khẩu hiện tại' + pwInput('pwOld', 'autocomplete="current-password" required') + '</label>') +
    '<label class="f">Mật khẩu mới (ít nhất ' + min + ' ký tự)' + pwInput('pwNew', fresh) + '</label>' +
    '<label class="f">Nhập lại mật khẩu mới' + pwInput('pwNew2', fresh) + '</label>' +
    '<button class="btn big" type="submit">Lưu mật khẩu mới</button>';
}

export default {
  id: 'doi-mat-khau',
  title: 'Đổi mật khẩu',
  icon: 'key',

  async render() {
    if (forced()) {
      return '<div class="login"><form id="pwForm">' +
        '<div class="logo"><i>' + ic('key', 22) + '</i><div><b style="font-size:18px">Đặt mật khẩu mới</b><small>' + esc(session.user.full_name) + '</small></div></div>' +
        '<p class="sub">Đây là lần đầu bạn đăng nhập (hoặc mật khẩu vừa được đặt lại). Hãy đặt mật khẩu riêng của bạn để tiếp tục.</p>' +
        fields() +
        '<button class="linkbtn" style="color:var(--brand)" type="button" data-act="logout">Đăng xuất</button>' +
        '</form></div>';
    }
    return pageHead('Tài khoản ' + session.user.email, 'Đổi mật khẩu') +
      '<div class="grid"><form class="card" id="pwForm">' + fields() + '</form></div>';
  },

  submit: {
    async pwForm(form, ctx) {
      const next = document.getElementById('pwNew').value;
      if (next !== document.getElementById('pwNew2').value) throw new Error('Hai lần nhập mật khẩu mới không khớp.');
      const wasForced = forced();
      await auth.changePassword(wasForced ? null : document.getElementById('pwOld').value, next);
      ctx.toast('Đã đổi mật khẩu');
      if (!wasForced) location.hash = 'tong-quan';
      await ctx.refresh();
    },
  },
};

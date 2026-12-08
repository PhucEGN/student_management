/* Trang đăng nhập (email hoặc tên đăng nhập + mật khẩu). Sau đăng nhập web tự vào chế độ Giáo viên hoặc Hiệu trưởng. */
import { esc } from '../../core/utils.js';
import { ic } from '../../core/icons.js';
import { CONFIG } from '../../config.js';
import * as auth from '../../services/auth.js';
import { pwInput } from '../../components/ui.js';

export default {
  id: 'login',
  standalone: true,

  async render() {
    return '<div class="login"><form id="loginForm" autocomplete="on">' +
      '<div class="logo"><i>' + ic('card', 22) + '</i><div><b style="font-size:18px">' + esc(CONFIG.appName) + '</b><small>' + esc(CONFIG.appSub) + '</small></div></div>' +
      '<h1 style="font-size:24px">Đăng nhập</h1>' +
      '<label class="f">Email hoặc tên đăng nhập<input type="text" id="em" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>' +
      '<label class="f">Mật khẩu' + pwInput('pw', 'autocomplete="current-password" required') + '</label>' +
      '<button class="btn big" type="submit">Đăng nhập</button>' +
      '<p class="demo">Tài khoản do Hiệu trưởng cấp. Quên mật khẩu: liên hệ Hiệu trưởng để đặt lại.</p>' +
      '</form></div>';
  },

  submit: {
    async loginForm(form, ctx) {
      await auth.login(document.getElementById('em').value, document.getElementById('pw').value);
      history.replaceState(null, '', location.pathname + location.search);
      await ctx.refresh();
    },
  },
};

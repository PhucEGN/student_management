/* Khung trang sau khi đăng nhập: thanh bên (PC), thanh trên + thanh tab dưới (điện thoại). */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { avatar, options } from './ui.js';
import { CONFIG } from '../config.js';

const logo = sub =>
  '<div class="logo"><i>' + ic('card', 22) + '</i><div><b>' + esc(CONFIG.appName) + '</b><small>' + esc(sub) + '</small></div></div>';

const link = (n, current, size) =>
  '<a href="#' + n.id + '" class="' + (n.id === current ? 'on' : '') + '"' + (n.id === current ? ' aria-current="page"' : '') + '>' +
  ic(n.icon, size) + '<span>' + esc(n.title) + '</span></a>';

const links = (nav, current, size) => nav.map(n => link(n, current, size)).join('');

/** Menu có nhóm (trang có thuộc tính `group`): chèn tiêu đề nhỏ mỗi khi sang nhóm mới. */
function groupedLinks(nav, current, size) {
  let last = null, html = '';
  for (const n of nav) {
    if (n.group && n.group !== last) html += '<div class="nav-group">' + esc(n.group) + '</div>';
    last = n.group;
    html += link(n, current, size);
  }
  return html;
}

const TABS = 4; // điện thoại: số trang hiện thẳng trên thanh tab, còn lại vào nút "Thêm"

function tabbar(nav, current) {
  // ít trang (đa số giáo viên): hiện đủ, không cần "Thêm"
  if (nav.length <= 5) return '<nav class="tabbar" aria-label="Điều hướng">' + links(nav, current, 22) + '</nav>';
  const main = nav.slice(0, TABS), inMore = !main.some(n => n.id === current);
  return '<nav class="tabbar" aria-label="Điều hướng">' + links(main, current, 22) +
      '<button type="button" class="' + (inMore ? 'on' : '') + '" data-act="more" aria-expanded="false" aria-controls="more-sheet">' + ic('more', 22) + '<span>Thêm</span></button>' +
    '</nav>' +
    '<div class="sheet-back" id="more-sheet" hidden>' +
      '<button type="button" class="sheet-close" data-act="more-close" aria-label="Đóng"></button>' +
      '<div class="sheet" role="dialog" aria-label="Các trang khác">' +
      '<div class="nav">' + groupedLinks(nav.slice(TABS), current, 20) + '</div>' +
    '</div></div>';
}

const picker = (classes, classId, cls = '') => classes.length > 1
  ? '<select class="' + cls + '" data-change="pick-class" aria-label="Chọn lớp">' + options(classes, classId, c => c.id, c => 'Lớp ' + c.name) + '</select>'
  : '';

/**
 * opts: { modeLabel, nav, current, user, roleLabel, topTitle, classes, classId, body }
 */
export function renderShell(o) {
  const pick = picker(o.classes || [], o.classId);
  return '<div class="shell">' +
    '<nav class="side" aria-label="Điều hướng chính">' + logo(o.modeLabel) +
      (pick ? '<label class="picker"><span>Lớp đang làm việc</span>' + pick + '</label>' : '') +
      '<div class="nav">' + groupedLinks(o.nav, o.current, 18) + '</div>' +
      '<div class="me">' + avatar(o.user.full_name) + '<div style="flex:1">' + esc(o.user.full_name) + '<small>' + esc(o.roleLabel) + '</small></div></div>' +
      '<div class="side-links">' +
        '<a class="linkbtn" href="#doi-mat-khau">Đổi mật khẩu</a>' +
        '<button class="linkbtn" data-act="logout">Đăng xuất</button>' +
      '</div>' +
    '</nav>' +
    '<main id="main">' +
      '<div class="top"><div><b>' + esc(o.topTitle) + '</b><small>' + esc(o.user.full_name) + '</small></div>' +
        '<div class="top-actions">' + picker(o.classes || [], o.classId) +
        '<a class="tbtn" href="#doi-mat-khau" aria-label="Đổi mật khẩu">' + ic('key', 18) + '</a>' +
        '<button data-act="logout">Thoát</button></div></div>' +
      o.body +
    '</main>' +
    tabbar(o.nav, o.current) +
  '</div>';
}

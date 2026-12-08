/**
 * Điểm khởi động của web.
 *
 * - Sau đăng nhập: role 'principal' → chế độ Hiệu trưởng (ADMIN_VIEWS),
 *   còn lại → chế độ Giáo viên (TEACHER_VIEWS, lọc theo phân công).
 * - Điều hướng bằng #hash (hợp với GitHub Pages).
 * - Sự kiện được gom ở đây rồi chuyển cho trang đang mở:
 *     click  [data-act="x"]     → view.actions.x(el, ctx, event)
 *     submit <form id="x">      → view.submit.x(form, ctx, event)
 *     change [data-change="x"]  → view.change.x(el, ctx, event)
 *     input  [data-input="x"]   → view.input.x(el, ctx, event)
 *   Lỗi ném ra từ các hàm trên được hiện thành thông báo.
 */
import { session, isPrincipal, isMonitor, isGuard, principalTitle, can } from './core/session.js';
import { state, ensureClass, setClassId, currentClass } from './core/state.js';
import { toast } from './core/toast.js';
import { esc } from './core/utils.js';
import { ic } from './core/icons.js';
import * as auth from './services/auth.js';
import { renderShell } from './components/layout.js';
import { closeScanner } from './components/scanner.js';
import { enhanceSelects } from './components/combo.js';
import { pageHead, banner } from './components/ui.js';
import login from './views/shared/login.js';
import changePassword from './views/shared/changePassword.js';
import { TEACHER_VIEWS } from './views/teacher/index.js';
import { ADMIN_VIEWS } from './views/admin/index.js';
import { GUARD_VIEWS } from './views/guard/index.js';

const app = document.getElementById('app');
let current = null; // trang đang hiển thị
let token = 0;      // chống vẽ chồng khi nhiều lần refresh liên tiếp
let painting = null; // lần vẽ lại đang chạy (để nút bấm chờ trang vẽ xong mới hết "đang xử lý")

const ctx = { refresh: () => (painting = render()), toast, go: id => { location.hash = id; } };

/* ---------- menu & nhãn ---------- */
function navFor() {
  if (isPrincipal()) return ADMIN_VIEWS;
  if (isGuard()) return GUARD_VIEWS;
  if (isMonitor()) return TEACHER_VIEWS.filter(v => v.area === 'diem_danh' && can(v.area, state.classId, false));
  return TEACHER_VIEWS.filter(v => !v.area || can(v.area, state.classId, false));
}

function roleLabel() {
  const u = session.user;
  if (isPrincipal()) return principalTitle() + ' · toàn trường';
  if (isGuard()) return 'Bảo vệ · cổng trường';
  if (isMonitor()) return 'Lớp trưởng ' + session.classes.map(c => c.name).join(', ');
  const home = session.classes.filter(c => c.homeroom_staff_id === u.id).map(c => c.name);
  if (home.length) return 'GVCN ' + home.join(', ');
  return (u.staff_type === 'can_bo_quan_ly' ? 'Cán bộ quản lý · ' : 'Giáo viên · ') + session.classes.map(c => c.name).join(', ');
}

const noAssignment = () => pageHead('Xin chào ' + session.user.full_name, 'Chưa được phân công') +
  banner('w', 'Tài khoản của bạn chưa được giao lớp hoặc lĩnh vực nào.', 'Liên hệ Hiệu trưởng để được phân công.');

const errorPage = err => '<div class="login"><div class="panel"><h1 style="font-size:22px">Có lỗi xảy ra</h1>' +
  '<p class="sub">' + esc(err?.message || err) + '</p>' +
  '<button class="btn" data-act="reload">Tải lại trang</button>' +
  (session.user ? '<button class="btn ghost" data-act="logout">Đăng xuất</button>' : '') + '</div></div>';

/* ---------- vẽ trang ---------- */
function paint(my, view, html) {
  if (my !== token) return;
  if (current && current !== view) { current.unmount?.(); closeScanner(); }
  current = view;
  app.innerHTML = html;
  enhanceSelects(app); // <select data-search> → ô chọn gõ để tìm
  view.mount?.(ctx);
  if (state.refocus) { document.getElementById(state.refocus)?.focus(); state.refocus = null; }
}

async function render() {
  const my = ++token;
  try {
    if (!session.user) return paint(my, login, await login.render(ctx));
    if (session.user.must_change_password) return paint(my, changePassword, await changePassword.render(ctx));

    const admin = isPrincipal(), guardMode = isGuard();
    if (!admin && !guardMode) ensureClass();
    const nav = navFor();
    const id = location.hash.slice(1);
    const view = id === changePassword.id ? changePassword : nav.find(v => v.id === id) || nav[0];
    const body = !admin && !guardMode && !session.classes.length ? noAssignment() : await view.render(ctx);
    if (my !== token || !session.user) return; // đã đăng xuất / có lần vẽ mới trong lúc chờ máy chủ
    const cls = currentClass();

    paint(my, view, renderShell({
      modeLabel: admin ? 'Chế độ ' + principalTitle() : guardMode ? 'Chế độ Bảo vệ' : isMonitor() ? 'Chế độ Lớp trưởng' : 'Chế độ Giáo viên',
      nav, current: view.id, user: session.user, roleLabel: roleLabel(),
      topTitle: admin ? principalTitle() : guardMode ? 'Cổng trường' : cls ? 'Lớp ' + cls.name : 'Giáo viên',
      classes: admin || guardMode ? [] : session.classes, classId: state.classId,
      body,
    }));
  } catch (err) {
    console.error(err);
    if (my === token) { current?.unmount?.(); current = null; closeScanner(); app.innerHTML = errorPage(err); }
  }
}

/* ---------- sự kiện ---------- */
/**
 * Chạy 1 thao tác. `busy` là nút/ô vừa bấm: chặn bấm lặp trong lúc chờ máy chủ,
 * và nếu chờ quá 150 ms thì hiện vòng xoay "đang xử lý" trên nút.
 */
async function run(fn, busy, ...args) {
  if (busy?.dataset.running) return;
  if (busy) busy.dataset.running = '1';
  const wasDisabled = busy?.disabled;
  const timer = busy && setTimeout(() => { busy.setAttribute('aria-busy', 'true'); busy.disabled = true; }, 150);
  try {
    painting = null;
    await fn(...args);
    if (painting) await painting; // chờ trang vẽ lại xong
  } catch (e) {
    console.error(e);
    toast(e?.message || 'Có lỗi xảy ra');
  } finally {
    clearTimeout(timer);
    if (busy) { delete busy.dataset.running; busy.removeAttribute('aria-busy'); busy.disabled = wasDisabled; }
  }
}

const GLOBAL_ACTIONS = {
  /** Nút con mắt ở ô mật khẩu: hiện / ẩn mật khẩu. */
  'toggle-pw'(el) {
    const input = el.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.setAttribute('aria-pressed', String(show));
    el.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    el.innerHTML = ic(show ? 'eyeOff' : 'eye', 20);
  },
  async logout() {
    closeScanner();
    await auth.logout();
    history.replaceState(null, '', location.pathname + location.search);
    await render();
  },
  reload() { location.reload(); },
  /** Điện thoại: nút "Thêm" trên thanh tab mở / đóng danh sách các trang còn lại. */
  more(el) {
    const sheet = document.getElementById('more-sheet');
    sheet.hidden = !sheet.hidden;
    el.setAttribute('aria-expanded', String(!sheet.hidden));
  },
  'more-close'() {
    document.getElementById('more-sheet').hidden = true;
    document.querySelector('[data-act="more"]')?.setAttribute('aria-expanded', 'false');
  },
};

const GLOBAL_CHANGE = {
  'pick-class'(el) { setClassId(el.value); return ctx.refresh(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !app.contains(el)) return;
  const act = el.dataset.act;
  const fn = GLOBAL_ACTIONS[act] || current?.actions?.[act];
  if (!fn) return;
  e.preventDefault();
  run(fn, el, el, ctx, e);
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const fn = current?.submit?.[e.target.id];
  if (fn) run(fn, e.submitter || e.target.querySelector('[type=submit]'), e.target, ctx, e);
});

document.addEventListener('change', e => {
  const key = e.target.dataset?.change;
  if (!key) return;
  const fn = GLOBAL_CHANGE[key] || current?.change?.[key];
  if (fn) run(fn, e.target, e.target, ctx, e);
});

document.addEventListener('input', e => {
  const key = e.target.dataset?.input;
  const fn = key && current?.input?.[key];
  if (fn) run(fn, null, e.target, ctx, e); // ô đang gõ: không khoá
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

/* ---------- khởi động ---------- */
// Phiên mất ngoài ý muốn (hết hạn, bị khoá, đăng xuất ở tab khác) → về trang đăng nhập
auth.onSignedOut(() => {
  closeScanner();
  render();
  toast('Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại.');
});

(async () => {
  try { await auth.restore(); } catch (e) { console.error(e); toast(e?.message || 'Không khôi phục được phiên đăng nhập'); }
  render();
})();

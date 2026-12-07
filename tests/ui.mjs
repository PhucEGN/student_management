// Test giao diện: mở web trong trình duyệt giả lập (jsdom), đăng nhập và BẤM NÚT thật như người dùng.
// Bắt các lỗi ở tầng giao diện mà test service không thấy (gom sự kiện trong main.js, tham số nút bấm...).
//   npm run test:ui
// Ghi dữ liệu thử vào hôm nay ở lớp 5A1 và tự dọn sạch khi kết thúc.
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import * as supabaseLib from '@supabase/supabase-js';
import { ROOT, svc, loginToken, loadAccounts, findAccount, vnToday, tally, cleanup } from './_lib.mjs';

/* ---------- dựng trình duyệt giả ---------- */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:8000/', pretendToBeVisual: true });
const { window } = dom;
window.confirm = () => true;
window.scrollTo = () => {};
for (const k of ['window', 'document', 'location', 'history', 'localStorage', 'HTMLElement', 'Event', 'confirm']) {
  globalThis[k] = k === 'window' ? window : window[k];
}
globalThis.supabase = supabaseLib;

const t = tally(), ok = t.ok;
const accounts = loadAccounts();
const today = vnToday(), started = new Date().toISOString();
const classId = (await svc.get('classes?select=id&name=eq.5A1')).data[0].id;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const toastText = () => $('#toast')?.textContent || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(pred, msg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (pred()) return true; await sleep(50); }
  ok(false, 'Hết thời gian chờ: ' + msg, toastText());
  return false;
}
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const change = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('change', { bubbles: true })); };
const submit = form => form.dispatchEvent(new window.SubmitEvent('submit', { bubbles: true, cancelable: true }));
const go = async hash => { location.hash = hash; await sleep(30); };

const { sb } = await import('../js/data/supabase.js');
const auth = await import('../js/services/auth.js');
const restoreFlags = []; // tài khoản chưa đổi mật khẩu lần đầu: tạm tắt cờ để vào thẳng trang chính, xong trả lại
async function loginAs(email) {
  const st = (await svc.get(`staff?select=id,must_change_password&email=eq.${encodeURIComponent(email)}`)).data[0];
  if (st?.must_change_password) {
    await svc.patch(`staff?id=eq.${st.id}`, { must_change_password: false });
    restoreFlags.push(st.id);
  }
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

try {
  /* ---------- khách: trang đăng nhập ---------- */
  await import('../js/main.js');
  await waitFor(() => $('#loginForm'), 'trang đăng nhập');
  click($('#loginForm .eye'));
  ok($('#pw').type === 'text' && $('#loginForm .eye').getAttribute('aria-pressed') === 'true', 'Nút con mắt hiện mật khẩu');
  await sleep(20);
  click($('#loginForm .eye'));
  await sleep(20);
  ok($('#pw').type === 'password', 'Bấm lần nữa thì ẩn mật khẩu');
  $('#em').value = 'khong-ton-tai@demo.local';
  $('#pw').value = 'sai-mat-khau';
  submit($('#loginForm'));
  await waitFor(() => /không đúng/.test(toastText()), 'báo sai mật khẩu');
  ok(/không đúng/.test(toastText()), 'Gửi form đăng nhập sai: báo lỗi tiếng Việt', toastText());

  /* ---------- Cán bộ quản lý: giờ ăn ---------- */
  await loginAs(findAccount(accounts, /Quản lý 5A1, 5A4/).email);
  await go('#gio-an');
  await waitFor(() => $$('[data-act="mskip"]').length, 'nút Báo cắt cơm');
  const ma = $('[data-act="mskip"]').dataset.ma;
  click($('[data-act="mskip"]'));
  await waitFor(() => $(`[data-act="mskip"][data-ma="${ma}"]`)?.getAttribute('aria-pressed') === 'true', 'đánh dấu cắt cơm');
  ok($(`[data-act="mskip"][data-ma="${ma}"]`)?.getAttribute('aria-pressed') === 'true', 'Bấm "Báo cắt cơm": học sinh được đánh dấu', toastText());
  click($(`[data-act="mskip"][data-ma="${ma}"]`));
  await waitFor(() => $(`[data-act="mskip"][data-ma="${ma}"]`)?.getAttribute('aria-pressed') === 'false', 'bỏ cắt cơm');
  ok($(`[data-act="mskip"][data-ma="${ma}"]`)?.getAttribute('aria-pressed') === 'false', 'Bấm lần nữa: bỏ đánh dấu');

  const pick = $('select[data-change="pick-class"]');
  const other = [...pick.options].find(o => o.textContent.includes('5A4'));
  change(pick, other.value);
  await waitFor(() => /Lớp 5A4/.test($('.top b')?.textContent || ''), 'đổi lớp');
  ok(/Lớp 5A4/.test($('.top b')?.textContent || ''), 'Đổi lớp bằng ô chọn lớp');
  change($('select[data-change="pick-class"]'), classId);
  await waitFor(() => /Lớp 5A1/.test($('.top b')?.textContent || ''), 'đổi lại lớp 5A1');

  await go('#doi-mat-khau');
  await waitFor(() => $('#pwOld'), 'trang đổi mật khẩu');
  ok($$('#pwForm .eye').length === 3, 'Trang đổi mật khẩu có 3 nút con mắt');
  click($('[data-act="logout"]'));
  await waitFor(() => $('#loginForm'), 'đăng xuất');
  ok(!!$('#loginForm'), 'Nút Đăng xuất');

  /* ---------- Hiệu trưởng: danh mục lỗi ---------- */
  await loginAs(findAccount(accounts, /^Hiệu trưởng$/).email);
  await go('#danh-muc-loi');
  await waitFor(() => $('#addType'), 'trang danh mục lỗi');
  $('#vt-new').value = 'Lỗi thử giao diện';
  submit($('#addType'));
  const findRow = () => $$('.li.edit').find(r => r.querySelector('input').value === 'Lỗi thử giao diện');
  await waitFor(() => findRow(), 'thêm loại lỗi');
  const row = findRow();
  ok(row && row.querySelector('[data-act="del-type"]'), 'Thêm loại lỗi bằng form, loại mới có nút Xoá');
  ok(!$$('.li.edit').filter(r => /[1-9]\d* biên bản/.test(r.textContent)).some(r => r.querySelector('[data-act="del-type"]')), 'Loại lỗi đã có biên bản không có nút Xoá');
  click(row.querySelector('[data-act="del-type"]'));
  await waitFor(() => !findRow(), 'xoá loại lỗi');
  ok(!findRow() && /Đã xoá/.test(toastText()), 'Bấm Xoá: loại lỗi biến mất', toastText());

  /* ---------- Hiệu trưởng: trang Báo cáo & Excel, trang Nhật ký ---------- */
  await go('#bao-cao');
  await waitFor(() => $$('[data-act="xl"]').length === 7, 'trang Báo cáo & Excel');
  ok($$('[data-act="xl"]').length === 7 && /Học sinh vắng/.test($('#app').textContent), 'Trang Báo cáo & Excel: 7 nút tải Excel, có xem trước học sinh vắng');
  click($('[data-act="rp-preset"][data-k="prev"]'));
  await waitFor(() => $('[data-act="rp-preset"][data-k="prev"]')?.classList.contains('on'), 'chọn tháng trước');
  ok($('#rp-from').value.endsWith('-01') && $('#rp-from').value < $('#rp-to').value, 'Bấm "Tháng trước": đổi khoảng ngày', [$('#rp-from').value, $('#rp-to').value]);
  await go('#nhat-ky');
  await waitFor(() => $('#audFilter'), 'trang Nhật ký');
  ok($('#audFilter') && $('#af-actor').closest('.combo'), 'Trang Nhật ký: có bộ lọc, ô chọn người làm gõ để tìm');

  /* ---------- Hiệu trưởng: ô chọn gõ để tìm (trang Phân công, chỉ xem, không ghi gì) ---------- */
  await go('#phan-cong');
  const staffSel = () => $('select[data-change="pick-staff"]');
  await waitFor(() => staffSel()?.closest('.combo'), 'ô chọn cán bộ có tìm kiếm');
  const box = staffSel().closest('.combo').querySelector('input.combo-in');
  ok(box && staffSel().hidden && $$('select[data-change="set-gvcn"]').every(s => s.closest('.combo')),
    'Phân công: ô chọn cán bộ và các ô GVCN đều thành ô gõ để tìm');
  box.dispatchEvent(new window.Event('focus'));
  const total = box.parentElement.querySelectorAll('li[data-i]').length;
  box.value = 'huong';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  const hits = [...box.parentElement.querySelectorAll('li[data-i]')].map(li => li.textContent);
  ok(hits.length >= 1 && hits.length < total && hits.every(h => /hương/i.test(h)),
    'Gõ "huong" (không dấu) lọc ra người tên Hương', hits);
  const want = hits[0];
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await waitFor(() => staffSel()?.selectedOptions[0]?.textContent === want, 'chọn người bằng Enter');
  const box2 = staffSel().closest('.combo').querySelector('input.combo-in');
  ok(staffSel().selectedOptions[0].textContent === want && box2.value === want, 'Enter chọn người, trang vẽ lại theo người đó', box2.value);
  box2.dispatchEvent(new window.Event('focus'));
  box2.value = 'zzzz';
  box2.dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(/Không tìm thấy/.test(box2.parentElement.querySelector('.combo-list').textContent), 'Gõ tên không có: báo "Không tìm thấy"');
  box2.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  ok(box2.value === want && box2.parentElement.querySelector('.combo-list').hidden, 'Esc: đóng danh sách, giữ người đang chọn');
} finally {
  if (sb) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  for (const id of restoreFlags) await svc.patch(`staff?id=eq.${id}`, { must_change_password: true });
  await cleanup({ classId, today, since: started });
  await svc.del(`violation_types?name=eq.${encodeURIComponent('Lỗi thử giao diện')}`);
  console.log('Đã dọn dữ liệu thử.');
}
t.done();

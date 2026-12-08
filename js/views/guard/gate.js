/*
 * Ra vào cổng. BẢO VỆ quét thẻ: lần 1 = học sinh ra cổng, lần 2 = học sinh đã trở lại trường.
 * Học sinh không có trong danh sách về nhà / phiếu phép: báo cho bảo vệ, chọn lý do để cho ra, hoặc không cho ra.
 * Camera mở liên tục như trang giờ ăn; khi cần chọn lý do thì chọn ngay trong khung camera.
 * Ban giám hiệu dùng chung trang này nhưng CHỈ XEM (không quét cho phép về), được huỷ lượt quét nhầm.
 */
import { esc, hm, ddmm, dateOf, SDOW, dowOf, matches } from '../../core/utils.js';
import { session, isPrincipal } from '../../core/session.js';
import { state } from '../../core/state.js';
import * as gate from '../../services/gate.js';
import { weekendLabel } from '../../services/homeVisits.js';
import { decodeQrFromFile } from '../../lib/image.js';
import { openScanner } from '../../components/scanner.js';
import { scanControls } from '../../components/scanControls.js';
import { pageHead, stat, li, chip, banner, scanResult, empty } from '../../components/ui.js';

const QUICK = ['Phụ huynh đón', 'Đi khám bệnh', 'Việc gia đình', 'Ra ngoài có giáo viên đi cùng'];
const UNDO_MIN = 10;

let last = null;     // kết quả lần quét gần nhất (hiện trên trang)
let pending = null;  // quét bằng ô nhập / ảnh: học sinh ngoài danh sách chờ quyết định { student, ma, version }
let recent = null;   // quét bằng ô nhập / ảnh: vừa ra cổng < 2 phút mà quét lại
let filter = '';

const when = iso => hm(iso) + ' ' + SDOW[dowOf(dateOf(iso))] + ' ' + ddmm(dateOf(iso));
const who = s => s.full_name + ' · Lớp ' + s.class_name;
const mine = (by, at) => isPrincipal() || (by === session.user?.id && Date.now() - Date.parse(at) < UNDO_MIN * 6e4);
const denied = s => ({ tone: 'm', title: 'Không cho ra: ' + s.full_name, msg: 'Yêu cầu học sinh quay lại khu nội trú. Không ghi lượt ra cổng.' });

/** Kết quả gate_scan → khung kết quả hiển thị. */
function show(r) {
  const s = r.student;
  if (r.dir === 'out') {
    return { tone: r.basis ? 'n' : 'w', student: { full_name: s.full_name }, msg: 'Lớp ' + s.class_name + ' · ra lúc ' + hm(r.at),
      note: gate.basisText(r), badge: '→ RA CỔNG' };
  }
  if (r.dir === 'in') {
    return { tone: 'ok', student: { full_name: s.full_name }, msg: 'Lớp ' + s.class_name + ' · trở lại lúc ' + hm(r.at),
      note: 'Đã ra cổng ' + when(r.out_at) + '. Từ giờ là học sinh bình thường.', badge: '← TRỞ LẠI' };
  }
  if (r.warn === 'old_card') return { tone: 'b', title: 'Thẻ cũ đã bị khoá', msg: who(s) + ' đã được cấp thẻ mới. Thu lại thẻ này.' };
  if (r.warn === 'not_listed') return { tone: 'w', title: s.full_name + ' chưa có trong danh sách được phép về', msg: 'Lớp ' + s.class_name + ' · Mã HS ' + s.ma_hs + '. Chọn lý do để cho ra, hoặc không cho ra.' };
  if (r.warn === 'recent') return { tone: 'w', title: s.full_name + ' vừa ra cổng lúc ' + hm(r.out_at), msg: 'Nếu em đã trở lại trường thật, bấm “Xác nhận trở lại”.' };
  return { tone: 'b', title: 'Không rõ kết quả' };
}

/** Quét / nhập 1 mã → gọi máy chủ. Trả về { r (kết quả gate_scan), code } hoặc { err }. */
async function scanCode(text, manual) {
  const code = gate.readCode(text, manual);
  if (!code) return { err: { tone: 'b', title: 'Mã QR không hợp lệ', msg: 'Đây không phải thẻ học sinh của trường.' } };
  try { return { r: await gate.scan(code.ma, code.version), code }; }
  catch (e) { return { err: { tone: 'b', title: e.message } }; }
}

/** Camera: cần quyết định thì trả về kèm `prompt` để chọn ngay trong khung camera (camera không tắt). */
async function cameraCode(text, ctx) {
  const { r, code, err } = await scanCode(text, false);
  if (err) return err;
  const done = async promise => { const x = show(await promise); last = x; ctx.refresh(); return x; };
  if (r.warn === 'not_listed') {
    return { ...show(r), prompt: {
      quick: QUICK, inputLabel: 'Lý do cho ra cổng', placeholder: 'Bấm 1 lý do ở trên hoặc tự ghi',
      actions: [
        { label: 'Cho ra cổng', needsValue: true, run: v => done(gate.scan(code.ma, code.version, { reason: v })) },
        { label: 'Không cho ra', ghost: true, run: async () => { last = denied(r.student); ctx.refresh(); return last; } },
      ],
    } };
  }
  if (r.warn === 'recent') {
    return { ...show(r), prompt: { actions: [
      { label: 'Xác nhận trở lại', run: () => done(gate.scan(code.ma, code.version, { force: true })) },
      { label: 'Bỏ qua', ghost: true, run: async () => ({ tone: 'm', title: 'Đã bỏ qua' }) },
    ] } };
  }
  last = show(r);
  ctx.refresh();
  return last;
}

/** Ô nhập mã / ảnh chụp: quyết định hiện thành thẻ trên trang. */
async function pageCode(text, manual) {
  const { r, code, err } = await scanCode(text, manual);
  pending = recent = null;
  if (err) return err;
  if (r.warn === 'not_listed') pending = { student: r.student, ...code };
  if (r.warn === 'recent') recent = { student: r.student, ...code };
  return show(r);
}

function decisionHtml() {
  if (pending) {
    return '<form id="gate-reason" class="stack" style="gap:12px">' +
      '<div class="pick" role="group" aria-label="Lý do thường gặp">' +
        QUICK.map(q => '<button type="button" data-act="gate-quick" data-r="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>' +
      '<label class="f">Lý do cho ra cổng<input type="text" id="gate-why" required maxlength="200" placeholder="Bấm 1 lý do ở trên hoặc tự ghi"></label>' +
      '<div class="row"><button class="btn" type="submit">Cho ra cổng</button>' +
        '<button class="btn ghost" type="button" data-act="gate-deny">Không cho ra</button></div></form>';
  }
  if (recent) {
    return '<div class="row"><button class="btn" data-act="gate-force">Xác nhận trở lại</button>' +
      '<button class="btn ghost" data-act="gate-cancel">Bỏ qua</button></div>';
  }
  return '';
}

export default {
  id: 'cong', title: 'Ra vào cổng', icon: 'gate',

  async render() {
    const b = await gate.board();
    const out = b.out, back = b.back, wait = b.waiting;
    const extraOut = out.filter(t => !t.basis).length;
    const viewOnly = isPrincipal();

    // thứ tự theo diễn biến: đăng ký về → ra cổng → trở lại
    const head = pageHead(viewOnly ? 'Bảo vệ quét thẻ ở cổng · Ban giám hiệu theo dõi' : 'Quét lần 1: học sinh ra cổng · Quét lần 2: học sinh trở lại trường', 'Ra vào cổng') +
      '<div class="stats">' + stat('Đăng ký về, chưa ra cổng', wait.length, 'p') + stat('Đang ở ngoài trường', out.length, out.length ? 'w' : '') +
        stat('Đã trở lại', back.length, 'ok') + stat('Ngoài danh sách đang ở ngoài', extraOut, extraOut ? 'b' : '') + '</div>';

    const scan = viewOnly ? '' : '<section class="card"><h2>Quét thẻ</h2>' + scanControls('gate') + scanResult(last) + decisionHtml() + '</section>';

    const search = '<section class="card' + (viewOnly ? ' full' : '') + '"><label class="f">Tìm theo tên / lớp<input type="search" id="gate-filter" data-input="gate-filter" value="' + esc(filter) + '" placeholder="VD: 6A1 hoặc Nguyễn"></label>' +
      '<p class="tiny sub">Cuối tuần ' + esc(weekendLabel(b.weekend)) + '. ' +
      (viewOnly ? 'Ban giám hiệu chỉ xem; được huỷ lượt bảo vệ quét nhầm.' : 'Học sinh có tên trong danh sách về nhà cuối tuần này (quét được mọi ngày) hoặc có phiếu phép hôm nay: quét là ghi ra cổng. Học sinh chỉ được tính về nhà từ lúc bảo vệ quét ra tới lúc quét trở lại. Bảo vệ huỷ được lượt do mình quét trong ' + UNDO_MIN + ' phút.') + '</p></section>';

    const undoBtn = (t, label) => '<button class="btn ghost sm none" data-act="gate-undo" data-id="' + esc(t.id) + '" aria-label="' + esc(label + t.full_name) + '">Huỷ</button>';
    const waitHtml = wait.map(t => li({ name: t.full_name, sub: 'Lớp ' + t.class_name + ' · Mã HS ' + t.ma_hs, right: chip('Chưa ra', 'm') })).join('');
    const outHtml = out.map(t => li({
      name: t.full_name, sub: 'Lớp ' + t.class_name + ' · ra ' + when(t.out_at) + ' · ' + gate.basisText(t),
      right: (t.basis ? chip(t.basis === 'home' ? 'Về nhà' : 'Có phép', 'n') : chip('Ngoài DS', 'w')) + (mine(t.out_by, t.out_at) ? undoBtn(t, 'Huỷ lượt ra cổng của ') : ''),
    })).join('');
    const backHtml = back.map(t => li({
      name: t.full_name, sub: 'Lớp ' + t.class_name + ' · ra ' + when(t.out_at) + ' · trở lại ' + when(t.in_at),
      right: chip('Đã trở lại', 'ok') + (mine(t.in_by, t.in_at) ? undoBtn(t, 'Huỷ lượt trở lại của ') : ''),
    })).join('');

    const list = (title, tone, html, n, none) => '<section class="card"><div class="head-row"><h2 class="' + tone + '">' + esc(title) + '</h2>' + chip(String(n), 'm') + '</div>' +
      '<div class="list" data-filterable>' + (html || empty(none)) + '</div></section>';

    return head + '<div class="cols2">' + scan + search + '</div>' +
      '<div class="cols3">' +
        list('Đăng ký về nhà, chưa ra cổng', '', waitHtml, wait.length, 'Không còn học sinh nào đăng ký về mà chưa ra.') +
        list('Đang ở ngoài trường', 'c-w', outHtml, out.length, 'Không có học sinh nào ở ngoài.') +
        list('Đã trở lại', 'c-ok', backHtml, back.length, 'Chưa có học sinh nào trở lại.') +
      '</div>';
  },

  mount() { if (filter) applyFilter(); },
  unmount() { last = null; pending = null; recent = null; },

  actions: {
    'gate-camera'(el, ctx) {
      openScanner({
        title: 'Quét thẻ ở cổng',
        hint: 'Quét lần 1: ra cổng · lần 2: trở lại trường.',
        sameCodeCooldown: 10000, // thẻ còn trước camera sau khi quét: 10 giây mới đọc lại
        onCode: text => cameraCode(text, ctx),
      });
    },
    'gate-quick'(el) { const i = document.getElementById('gate-why'); i.value = el.dataset.r; i.focus(); },
    'gate-deny'(el, ctx) {
      last = denied(pending.student);
      pending = null;
      ctx.refresh();
    },
    async 'gate-force'(el, ctx) {
      last = show(await gate.scan(recent.ma, recent.version, { force: true }));
      recent = null;
      ctx.refresh();
    },
    'gate-cancel'(el, ctx) { recent = null; last = null; ctx.refresh(); },
    async 'gate-undo'(el, ctx) {
      if (!confirm('Huỷ lượt quét này (quét nhầm)?')) return;
      await gate.undo(el.dataset.id);
      last = null;
      ctx.toast('Đã huỷ');
      ctx.refresh();
    },
  },

  submit: {
    async 'gate-manual'(form, ctx) {
      const v = document.getElementById('gate-code').value.trim();
      if (!v) return;
      last = await pageCode(v, true);
      state.refocus = pending ? 'gate-why' : 'gate-code';
      ctx.refresh();
    },
    async 'gate-reason'(form, ctx) {
      const why = document.getElementById('gate-why').value.trim();
      if (!why) throw new Error('Hãy ghi lý do cho ra cổng.');
      last = show(await gate.scan(pending.ma, pending.version, { reason: why }));
      pending = null;
      ctx.refresh();
    },
  },

  change: {
    async 'gate-photo'(el, ctx) {
      const f = el.files[0];
      el.value = '';
      if (!f) return;
      ctx.toast('Đang đọc mã QR…');
      const code = await decodeQrFromFile(f).catch(() => null);
      last = code ? await pageCode(code, false) : { tone: 'b', title: 'Không đọc được mã QR', msg: 'Chụp gần hơn, đủ sáng, mã nằm giữa khung hình.' };
      ctx.refresh();
    },
  },

  input: {
    'gate-filter'(el) { filter = el.value; applyFilter(); },
  },
};

/** Ẩn các dòng không khớp ô tìm (không vẽ lại trang, không gọi máy chủ). */
function applyFilter() {
  document.querySelectorAll('[data-filterable] .li').forEach(row => { row.hidden = !!filter && !matches(row.textContent, filter); });
}

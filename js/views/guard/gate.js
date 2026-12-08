/*
 * Ra vào cổng (Bảo vệ; Ban giám hiệu dùng chung trang này).
 * Quét lần 1 = học sinh ra cổng, quét lần 2 = học sinh đã trở lại trường.
 * Học sinh không có trong danh sách về nhà / phiếu phép: báo cho bảo vệ, chọn lý do để cho ra, hoặc không cho ra.
 */
import { esc, hm, ddmm, dateOf, SDOW, dowOf, matches } from '../../core/utils.js';
import { session, isPrincipal } from '../../core/session.js';
import { state } from '../../core/state.js';
import * as gate from '../../services/gate.js';
import { weekendLabel } from '../../services/homeVisits.js';
import { decodeQrFromFile } from '../../lib/image.js';
import { openScanner, closeScanner } from '../../components/scanner.js';
import { scanControls } from '../../components/scanControls.js';
import { pageHead, stat, li, chip, banner, scanResult, empty } from '../../components/ui.js';

const QUICK = ['Phụ huynh đón', 'Đi khám bệnh', 'Việc gia đình', 'Ra ngoài có giáo viên đi cùng'];
const UNDO_MIN = 10;

let last = null;     // kết quả lần quét gần nhất
let pending = null;  // học sinh ngoài danh sách đang chờ bảo vệ quyết định: { student, ma, version }
let recent = null;   // vừa ra cổng < 2 phút mà quét lại: { student, ma, version }
let filter = '';

const when = iso => hm(iso) + ' ' + SDOW[dowOf(dateOf(iso))] + ' ' + ddmm(dateOf(iso));
const who = s => s.full_name + ' · Lớp ' + s.class_name;
const mine = (by, at) => isPrincipal() || (by === session.user.id && Date.now() - Date.parse(at) < UNDO_MIN * 6e4);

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
  if (r.warn === 'not_listed') return { tone: 'w', title: s.full_name + ' chưa có trong danh sách được phép về', msg: 'Lớp ' + s.class_name + '. Chọn lý do bên dưới để cho ra, hoặc không cho ra.' };
  if (r.warn === 'recent') return { tone: 'w', title: s.full_name + ' vừa ra cổng lúc ' + hm(r.out_at), msg: 'Nếu em đã trở lại trường thật, bấm “Xác nhận trở lại”.' };
  return { tone: 'b', title: 'Không rõ kết quả' };
}

/** Quét / nhập 1 mã. Trả về kết quả để hiện (cả trong khung camera). */
async function handle(text, manual) {
  const c = gate.readCode(text, manual);
  if (!c) return { tone: 'b', title: 'Mã QR không hợp lệ', msg: 'Đây không phải thẻ học sinh của trường.' };
  try {
    const r = await gate.scan(c.ma, c.version);
    pending = r.warn === 'not_listed' ? { student: r.student, ...c } : null;
    recent = r.warn === 'recent' ? { student: r.student, ...c } : null;
    if (pending || recent) closeScanner(); // cần bảo vệ chọn trên trang
    return show(r);
  } catch (e) {
    return { tone: 'b', title: e.message };
  }
}

function decisionCard() {
  if (pending) {
    const s = pending.student;
    return '<form class="card" id="gate-reason"><h2 class="c-w">Ngoài danh sách được phép về</h2>' +
      banner('w', who(s), 'Mã HS ' + s.ma_hs + ' · Không có tên trong danh sách về nhà cuối tuần, không có phiếu phép hôm nay.') +
      '<div class="pick" role="group" aria-label="Lý do thường gặp">' +
        QUICK.map(q => '<button type="button" data-act="gate-quick" data-r="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>' +
      '<label class="f">Lý do cho ra cổng<input type="text" id="gate-why" required maxlength="200" placeholder="Bấm 1 lý do ở trên hoặc tự ghi"></label>' +
      '<div class="row"><button class="btn" type="submit">Cho ra cổng</button>' +
        '<button class="btn ghost" type="button" data-act="gate-deny">Không cho ra</button></div></form>';
  }
  if (recent) {
    return '<section class="card"><h2>Quét lại quá nhanh</h2>' + banner('w', who(recent.student), 'Vừa quét ra cổng chưa tới 2 phút.') +
      '<div class="row"><button class="btn" data-act="gate-force">Xác nhận trở lại</button>' +
      '<button class="btn ghost" data-act="gate-cancel">Bỏ qua</button></div></section>';
  }
  return '';
}

export default {
  id: 'cong', title: 'Ra vào cổng', icon: 'gate',

  async render() {
    const b = await gate.board();
    const out = b.out, back = b.back, wait = b.waiting;
    const homeOut = out.filter(t => t.basis === 'home').length;

    const head = pageHead('Quét lần 1: học sinh ra cổng · Quét lần 2: học sinh trở lại trường', 'Ra vào cổng') +
      '<div class="stats">' + stat('Đang ở ngoài trường', out.length, out.length ? 'w' : '') + stat('Đã trở lại', back.length, 'ok') +
        stat('Đăng ký về, chưa ra cổng', wait.length, 'p') + stat('Ngoài danh sách đang ở ngoài', out.length - homeOut - out.filter(t => t.basis === 'leave').length, 'b') + '</div>';

    const scan = '<section class="card"><h2>Quét thẻ</h2>' + scanControls('gate') + scanResult(last) + '</section>';

    const filterBox = '<label class="f">Tìm theo tên / lớp<input type="search" id="gate-filter" data-input="gate-filter" value="' + esc(filter) + '" placeholder="VD: 6A1 hoặc Nguyễn"></label>';

    const outHtml = out.map(t => li({
      name: t.full_name, sub: 'Lớp ' + t.class_name + ' · ra ' + when(t.out_at) + ' · ' + gate.basisText(t),
      right: (t.basis ? chip(t.basis === 'home' ? 'Về nhà' : 'Có phép', 'n') : chip('Ngoài DS', 'w')) +
        (mine(t.out_by, t.out_at) ? '<button class="btn ghost sm none" data-act="gate-undo" data-id="' + esc(t.id) + '" aria-label="Huỷ lượt ra cổng của ' + esc(t.full_name) + '">Huỷ</button>' : ''),
    })).join('');
    const backHtml = back.map(t => li({
      name: t.full_name, sub: 'Lớp ' + t.class_name + ' · ra ' + when(t.out_at) + ' · trở lại ' + when(t.in_at),
      right: chip('Đã trở lại', 'ok') +
        (mine(t.in_by, t.in_at) ? '<button class="btn ghost sm none" data-act="gate-undo" data-id="' + esc(t.id) + '" aria-label="Huỷ lượt trở lại của ' + esc(t.full_name) + '">Huỷ</button>' : ''),
    })).join('');
    const waitHtml = wait.map(t => li({ name: t.full_name, sub: 'Lớp ' + t.class_name + ' · Mã HS ' + t.ma_hs, right: chip('Chưa ra', 'm') })).join('');

    const list = (title, tone, html, n, none) => '<section class="card"><div class="head-row"><h2 class="' + tone + '">' + esc(title) + '</h2>' + chip(String(n), 'm') + '</div>' +
      '<div class="list" data-filterable>' + (html || empty(none)) + '</div></section>';

    return head + '<div class="grid">' + scan + decisionCard() +
      '<section class="card full">' + filterBox + '<p class="tiny sub">Cuối tuần ' + esc(weekendLabel(b.weekend)) + '. Bảo vệ huỷ được lượt do mình quét trong ' + UNDO_MIN + ' phút.</p></section>' +
      list('Đang ở ngoài trường', 'c-w', outHtml, out.length, 'Không có học sinh nào ở ngoài.') +
      list('Đã trở lại', 'c-ok', backHtml, back.length, 'Chưa có học sinh nào trở lại.') +
      list('Đăng ký về nhà, chưa ra cổng', '', waitHtml, wait.length, 'Không còn học sinh nào đăng ký về mà chưa ra.') +
      '</div>';
  },

  /* giữ bộ lọc khi vẽ lại */
  mount() { if (filter) applyFilter(); },
  unmount() { last = null; pending = null; recent = null; },

  actions: {
    'gate-camera'(el, ctx) {
      openScanner({
        title: 'Quét thẻ ở cổng',
        hint: 'Quét lần 1: ra cổng · lần 2: trở lại trường.',
        onCode: async text => { const r = await handle(text, false); last = r; ctx.refresh(); return r; },
      });
    },
    'gate-quick'(el) { const i = document.getElementById('gate-why'); i.value = el.dataset.r; i.focus(); },
    'gate-deny'(el, ctx) {
      ctx.toast('Không cho ' + pending.student.full_name + ' ra cổng');
      last = { tone: 'n', title: 'Không cho ra: ' + pending.student.full_name, msg: 'Yêu cầu học sinh quay lại khu nội trú.' };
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
      last = await handle(v, true);
      state.refocus = 'gate-code';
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
      last = code ? await handle(code, false) : { tone: 'b', title: 'Không đọc được mã QR', msg: 'Chụp gần hơn, đủ sáng, mã nằm giữa khung hình.' };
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

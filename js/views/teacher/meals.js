/* Giờ ăn theo lớp (Cán bộ quản lý sửa; GVCN mặc định chỉ xem). */
import { todayVN, vnDate, hm, esc, minsOf } from '../../core/utils.js';
import { session, can, mealName } from '../../core/session.js';
import { currentClass, defaultMeal, state } from '../../core/state.js';
import * as meals from '../../services/meals.js';
import { listByClass } from '../../services/students.js';
import { parseCard } from '../../services/cards.js';
import { decodeQrFromFile } from '../../lib/image.js';
import { openScanner } from '../../components/scanner.js';
import { scanControls } from '../../components/scanControls.js';
import { pageHead, seg, stat, li, chip, banner, scanResult, empty, progress, avatar } from '../../components/ui.js';

let meal = null, last = null, timer = 0;
let roster = { id: null, list: [] }; // danh sách lớp lần vẽ gần nhất (đỡ tải lại mỗi lượt quét)
const ctxNow = () => ({ c: currentClass(), t: todayVN() });
const studentsOf = async c => (roster.id === c.id ? roster.list : (roster = { id: c.id, list: await listByClass(c.id) }).list);

async function handle(text, manual) {
  const { c, t } = ctxNow();
  try {
    const p = parseCard(text, await studentsOf(c), { manual, className: c.name });
    if (p.err) return { tone: 'b', ...p.err };
    const s = p.student;
    const r = await meals.scan(c.id, t, meal, s.ma_hs);
    if (r.warn === 'recent') return { tone: 'w', title: s.full_name + ' vừa quét vào', msg: 'Đã vào lúc ' + r.in + '. Quét lại khi học sinh ra khỏi phòng ăn.' };
    if (r.warn === 'done') return { tone: 'w', title: s.full_name + ' đã ăn xong', msg: 'Vào ' + r.in + ' · ra ' + r.out + '. Không vào lại trong bữa này.' };
    if (r.dir === 'in') return { tone: 'ok', student: s, msg: 'Mã HS ' + s.ma_hs + ' · ' + r.time, note: 'Đối chiếu ảnh thẻ với học sinh', badge: '→ VÀO' };
    return { tone: 'n', student: s, msg: 'Mã HS ' + s.ma_hs + ' · ' + r.time, note: 'Thời gian ăn: ' + r.dur + ' phút', badge: '← RA' };
  } catch (e) {
    return { tone: 'w', title: e.message };
  }
}

export default {
  id: 'gio-an', title: 'Giờ ăn', icon: 'meal', area: 'gio_an',

  async render() {
    const { c, t } = ctxNow();
    meal = meal || defaultMeal();
    const d = await meals.getMeal(c.id, t, meal);
    roster = { id: c.id, list: d.students };
    const editable = can('gio_an', c.id, true);
    const mn = mealName(meal).toLowerCase();
    const max = meals.maxMinutes();
    const head = pageHead(vnDate(t) + ' · Quét thẻ khi học sinh vào và khi ra khỏi phòng ăn', 'Giờ ăn lớp ' + c.name) +
      seg(session.settings.meals, meal, 'meal', 'Chọn bữa ăn');

    if (d.off) return head + banner('n', 'Hôm nay nghỉ theo lịch nhà trường', d.off.reason + ' · Không quản lý giờ ăn.');

    const { students, logs, leaves, stats: st, closed } = d;
    const canWork = editable && !closed;
    const portions = st.total - st.skip, entered = st.inside + st.done;

    const stats = '<div class="stats">' +
      stat('Đang trong phòng ăn', st.inside) + stat('Đã ăn xong', st.done, 'ok') +
      stat('Cắt cơm / có phép / về nhà', st.skip, 'w') + stat(closed ? 'Không đến ăn' : 'Chưa đến', st.pend, closed && st.pend ? 'b' : 'p') + '</div>';

    /* ---- khung quét ---- */
    let scan = '<section class="card"><div class="head-row"><h2>Quét thẻ ra vào phòng ăn</h2><b>' + entered + ' / ' + portions + ' suất</b></div>' + progress(entered, portions);
    if (closed) {
      scan += banner('ok', 'Đã chốt ' + mn + ' lúc ' + hm(d.ms.closed_at), 'Đã lưu lên hệ thống cho nhà bếp và Ban Giám hiệu. Muốn sửa, bấm “Mở lại” (chỉ trong hôm nay).',
        editable ? '<button class="btn ghost none" data-act="mreopen">Mở lại</button>' : '');
    } else if (editable) {
      scan += '<p class="sub">Quét lần 1 là <b>vào</b>, quét lần 2 là <b>ra</b>. Hệ thống tự nhận biết.</p>' + scanControls('meal') + scanResult(last);
    } else {
      scan += '<p class="sub">Bạn chỉ có quyền xem giờ ăn của lớp này.</p>';
    }
    scan += '</section>';

    /* ---- đang trong phòng ăn ---- */
    const inside = students.filter(s => logs[s.ma_hs]?.in_at && !logs[s.ma_hs].out_at)
      .sort((a, b) => logs[a.ma_hs].in_at.localeCompare(logs[b.ma_hs].in_at));
    const insHtml = inside.map(s => {
      const g = logs[s.ma_hs], m = meals.mealMinutes(g), it = Date.parse(g.in_at);
      return '<div class="li">' + avatar(s.full_name) + '<div class="n"><b>' + esc(s.full_name) + '</b><small>Vào ' + hm(g.in_at) + ' · <span data-since="' + it + '">' + m + ' phút</span></small></div>' +
        '<span class="chip w" data-over="' + it + '"' + (m >= max ? '' : ' hidden') + '>Quá ' + max + ' phút</span>' +
        (canWork ? '<div class="pick"><button data-act="mout" data-ma="' + esc(s.ma_hs) + '" aria-label="Cho ' + esc(s.full_name) + ' ra (không quét thẻ)">Cho ra</button></div>' +
          '<button class="x" data-act="mundo" data-ma="' + esc(s.ma_hs) + '" aria-label="Huỷ lượt vào của ' + esc(s.full_name) + '">✕</button>' : '') + '</div>';
    }).join('');

    /* ---- đã ăn xong ---- */
    const done = students.filter(s => logs[s.ma_hs]?.out_at).sort((a, b) => logs[b.ma_hs].out_at.localeCompare(logs[a.ma_hs].out_at));
    const doneHtml = done.map(s => {
      const g = logs[s.ma_hs], m = meals.mealMinutes(g);
      return li({ name: s.full_name, sub: 'Vào ' + hm(g.in_at) + ' · Ra ' + hm(g.out_at), right: chip(m + ' phút', m >= max ? 'w' : 'ok') });
    }).join('');

    /* ---- chưa vào ---- */
    const rank = s => leaves[s.ma_hs] ? 2 : logs[s.ma_hs]?.skipped ? 1 : 0;
    const notIn = students.filter(s => !logs[s.ma_hs]?.in_at).sort((a, b) => rank(a) - rank(b));
    const notHtml = notIn.map(s => {
      const lv = leaves[s.ma_hs];
      if (lv?.home) return li({ name: s.full_name, sub: 'Về nhà cuối tuần · tự động cắt cơm', right: chip('Về nhà', 'w') });
      if (lv) return li({ name: s.full_name, sub: 'Phiếu phép #' + lv.no + ' · tự động cắt cơm', right: chip('Có phép', 'w') });
      const k = !!logs[s.ma_hs]?.skipped;
      const right = canWork
        ? '<div class="pick"><button aria-pressed="' + k + '" class="' + (k ? 'onw' : '') + '" data-act="mskip" data-ma="' + esc(s.ma_hs) + '">Báo cắt cơm</button></div>'
        : k ? chip('Cắt cơm', 'w') : chip(closed ? 'Không đến' : 'Chưa đến', closed ? 'b' : 'm');
      return li({ name: s.full_name, sub: 'Mã HS ' + s.ma_hs, right });
    }).join('');

    return head + stats + '<div class="grid">' + scan +
      '<section class="card"><h2 class="c-brand">Đang trong phòng ăn (' + inside.length + ')</h2><div class="list">' + (insHtml || empty('Không có học sinh nào trong phòng ăn.')) + '</div></section>' +
      '<section class="card"><h2 class="c-b">Chưa vào phòng ăn (' + notIn.length + ')</h2><div class="list">' + (notHtml || empty('Cả lớp đã vào phòng ăn.')) + '</div>' +
        (canWork ? '<button class="btn big" data-act="mclose">Chốt ' + esc(mn) + ' &amp; gửi báo cáo</button>' : '') + '</section>' +
      '<section class="card"><h2 class="c-ok">Đã ăn xong (' + done.length + ')</h2><div class="list">' + (doneHtml || empty('Chưa có học sinh nào ra.')) + '</div></section>' +
      '</div>';
  },

  /* cập nhật số phút đang ăn mà không vẽ lại cả trang */
  mount() {
    clearInterval(timer);
    timer = setInterval(() => {
      const now = Date.now(), max = meals.maxMinutes();
      document.querySelectorAll('[data-since]').forEach(el => { el.textContent = minsOf(now - +el.dataset.since) + ' phút'; });
      document.querySelectorAll('[data-over]').forEach(el => { el.hidden = minsOf(now - +el.dataset.over) < max; });
    }, 20000);
  },
  unmount() { clearInterval(timer); last = null; },

  actions: {
    meal(el, ctx) { meal = el.dataset.k; last = null; ctx.refresh(); },

    'meal-camera'(el, ctx) {
      const c = currentClass();
      openScanner({
        title: 'Giờ ăn ' + c.name + ' · ' + mealName(meal),
        onCode: async text => { const r = await handle(text, false); last = r; ctx.refresh(); return r; },
      });
    },

    async mskip(el, ctx) { const { c, t } = ctxNow(); await meals.toggleSkip(c.id, t, meal, el.dataset.ma); ctx.refresh(); },

    async mout(el, ctx) {
      const { c, t } = ctxNow();
      const r = await meals.markOut(c.id, t, meal, el.dataset.ma);
      if (r) ctx.toast('Đã ghi nhận ra khỏi phòng ăn (' + r.dur + ' phút)');
      ctx.refresh();
    },

    async mundo(el, ctx) {
      const { c, t } = ctxNow();
      await meals.undoIn(c.id, t, meal, el.dataset.ma);
      last = null;
      ctx.toast('Đã huỷ lượt vào');
      ctx.refresh();
    },

    async mclose(el, ctx) {
      const { c, t } = ctxNow();
      await meals.close(c.id, t, meal);
      last = null;
      ctx.toast('Đã chốt ' + mealName(meal).toLowerCase() + ', gửi nhà bếp & Ban Giám hiệu');
      ctx.refresh();
    },

    async mreopen(el, ctx) { const { c, t } = ctxNow(); await meals.reopen(c.id, t, meal); ctx.refresh(); },
  },

  submit: {
    async 'meal-manual'(form, ctx) {
      const v = document.getElementById('meal-code').value.trim();
      if (!v) return;
      last = await handle(v, true);
      state.refocus = 'meal-code';
      ctx.refresh();
    },
  },

  change: {
    async 'meal-photo'(el, ctx) {
      const f = el.files[0];
      el.value = '';
      if (!f) return;
      ctx.toast('Đang đọc mã QR…');
      const code = await decodeQrFromFile(f).catch(() => null);
      last = code ? await handle(code, false)
        : { tone: 'b', title: 'Không đọc được mã QR', msg: 'Chụp gần hơn, đủ sáng, mã nằm giữa khung hình.' };
      ctx.refresh();
    },
  },
};

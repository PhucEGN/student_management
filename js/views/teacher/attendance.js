/* Điểm danh theo buổi (GVCN, lớp trưởng). Lớp trưởng không thấy nút "không điểm danh". */
import { todayVN, vnDate, hm, esc } from '../../core/utils.js';
import { session, can, isMonitor, sessionName } from '../../core/session.js';
import { currentClass, defaultSession, state } from '../../core/state.js';
import * as att from '../../services/attendance.js';
import { listByClass } from '../../services/students.js';
import { parseCard } from '../../services/cards.js';
import { decodeQrFromFile } from '../../lib/image.js';
import { openScanner } from '../../components/scanner.js';
import { scanControls } from '../../components/scanControls.js';
import { pageHead, seg, li, chip, banner, scanResult, empty, progress } from '../../components/ui.js';

let sess = null;      // buổi đang chọn
let last = null;      // kết quả quét gần nhất
let skipOpen = false; // đang mở form "không điểm danh"
let roster = { id: null, list: [] }; // danh sách lớp lần vẽ gần nhất (đỡ tải lại mỗi lượt quét)

const ctxNow = () => ({ c: currentClass(), t: todayVN() });
const studentsOf = async c => (roster.id === c.id ? roster.list : (roster = { id: c.id, list: await listByClass(c.id) }).list);

async function handleCode(text, manual) {
  const { c, t } = ctxNow();
  try {
    const p = parseCard(text, await studentsOf(c), { manual, className: c.name });
    if (p.err) return { tone: 'b', ...p.err };
    const r = await att.markPresent(c.id, t, sess, p.student.ma_hs, manual ? 'tay' : 'qr');
    if (r.already) return { tone: 'w', title: p.student.full_name + ' đã điểm danh', msg: 'Đã quét lúc ' + r.already + '.' };
    return { tone: 'ok', student: p.student, msg: 'Mã HS ' + p.student.ma_hs + ' · ' + r.time, note: 'Đối chiếu ảnh thẻ với học sinh', badge: '✓ Có mặt' };
  } catch (e) {
    return { tone: 'w', title: e.message };
  }
}

const absencePick = (s, a) =>
  '<div class="pick" role="radiogroup" aria-label="Lý do vắng của ' + esc(s.full_name) + '">' +
  '<button type="button" role="radio" aria-checked="' + (a === 'excused') + '" class="' + (a === 'excused' ? 'onw' : '') + '" data-act="abs" data-ma="' + esc(s.ma_hs) + '" data-v="excused">Có phép</button>' +
  '<button type="button" role="radio" aria-checked="' + (a === 'unexcused') + '" class="' + (a === 'unexcused' ? 'onb' : '') + '" data-act="abs" data-ma="' + esc(s.ma_hs) + '" data-v="unexcused">Không lý do</button></div>';

const skipForm = () =>
  '<form id="skipForm" class="card" style="background:var(--soft)">' +
  '<label class="f">Lý do không điểm danh<input type="text" id="skipReason" required placeholder="VD: Lớp đi tham quan cả ngày"></label>' +
  '<label class="check"><input type="checkbox" id="skipAll"> Áp dụng cả ngày (mọi buổi chưa gửi báo cáo)</label>' +
  '<div class="row"><button class="btn" type="submit">Xác nhận không điểm danh</button><button class="btn ghost" type="button" data-act="skip-cancel">Huỷ</button></div>' +
  '<p class="tiny sub">Hiệu trưởng sẽ thấy lý do này.</p></form>';

export default {
  id: 'diem-danh', title: 'Điểm danh', icon: 'scan', area: 'diem_danh',

  async render() {
    const { c, t } = ctxNow();
    sess = sess || defaultSession();
    const sessions = session.settings.attendance_sessions;
    const sn = sessionName(sess).toLowerCase();
    const editable = can('diem_danh', c.id, true);
    const day = await att.getDay(c.id, t, sess);
    roster = { id: c.id, list: day.students };
    const head = pageHead(vnDate(t), 'Điểm danh lớp ' + c.name) +
      seg(sessions.map(s => ({ code: s.code, name: 'Buổi ' + s.name.toLowerCase() })), sess, 'sess', 'Chọn buổi');

    if (day.off) return head + banner('n', 'Buổi ' + sn + ' nghỉ theo lịch nhà trường', day.off.reason);
    if (day.status === 'khong_diem_danh') {
      return head + banner('n', 'Buổi ' + sn + ' không điểm danh', 'Lý do: ' + (day.session.skip_reason || ''),
        editable && !isMonitor() ? '<button class="btn ghost none" data-act="unskip">Điểm danh lại</button>' : '');
    }

    const { students, rec, leaves, stats, gate } = day;
    const gateNote = ma => gate[ma] ? ' · Đã ra cổng ' + hm(gate[ma].out_at) + (gate[ma].basis ? '' : ' (' + (gate[ma].reason || '') + ')') : '';
    const sent = day.status === 'da_gui';
    const canWork = editable && !sent;

    /* ---- khung quét ---- */
    let scan = '<section class="card"><div class="head-row"><h2>Quét thẻ học sinh</h2><b>' + stats.p + ' / ' + stats.total + '</b></div>' + progress(stats.p, stats.total);
    if (sent) {
      scan += banner('ok', 'Đã gửi báo cáo buổi ' + sn + ' lúc ' + hm(day.session.submitted_at),
        'Ban Giám hiệu đã nhận. Muốn sửa, bấm “Mở lại” (chỉ trong hôm nay).',
        editable ? '<button class="btn ghost none" data-act="reopen">Mở lại</button>' : '');
    } else if (editable) {
      scan += scanControls('att') + scanResult(last) +
        (isMonitor() ? '' : skipOpen ? skipForm() : '<button class="btn ghost" type="button" data-act="skip-open">Không điểm danh buổi này…</button>');
    } else {
      scan += '<p class="sub">Bạn chỉ có quyền xem điểm danh của lớp này.</p>';
    }
    scan += '</section>';

    /* ---- chưa có mặt ---- */
    const absent = students.filter(s => rec[s.ma_hs]?.status !== 'present');
    const absHtml = absent.map(s => {
      const lv = leaves[s.ma_hs];
      if (lv?.home) return li({ name: s.full_name, sub: 'Về nhà cuối tuần (cán bộ quản lý đã xác nhận)' + gateNote(s.ma_hs), right: chip('Về nhà', 'w') });
      if (lv) return li({ name: s.full_name, sub: 'Phiếu phép #' + lv.no + ' · ' + lv.reason + gateNote(s.ma_hs), right: chip('Có phép', 'w') });
      const a = rec[s.ma_hs]?.status;
      const right = canWork ? absencePick(s, a)
        : a === 'excused' ? chip('Có phép', 'w') : a === 'unexcused' ? chip('Không lý do', 'b') : chip('Chưa điểm danh', 'm');
      return li({ name: s.full_name, sub: 'Mã HS ' + s.ma_hs + gateNote(s.ma_hs), right });
    }).join('');
    const absentCard = '<section class="card"><h2 class="c-b">Chưa có mặt (' + absent.length + ')</h2><div class="list">' +
      (absHtml || empty('Cả lớp đã có mặt.')) + '</div>' +
      (canWork ? '<button class="btn big" data-act="send">Gửi báo cáo điểm danh</button>' : '') + '</section>';

    /* ---- đã có mặt ---- */
    const present = students.filter(s => rec[s.ma_hs]?.status === 'present')
      .sort((a, b) => rec[b.ma_hs].scanned_at.localeCompare(rec[a.ma_hs].scanned_at));
    const presHtml = present.map(s => li({
      name: s.full_name, sub: 'Mã HS ' + s.ma_hs + (rec[s.ma_hs].method === 'tay' ? ' · nhập tay' : ''),
      right: '<span class="sub">' + hm(rec[s.ma_hs].scanned_at) + '</span>' +
        (canWork ? '<button class="x" data-act="unscan" data-ma="' + esc(s.ma_hs) + '" aria-label="Huỷ điểm danh ' + esc(s.full_name) + '">✕</button>' : ''),
    })).join('');
    const presentCard = '<section class="card"><h2 class="c-ok">Đã có mặt (' + present.length + ')</h2><div class="list">' +
      (presHtml || empty('Chưa quét học sinh nào.')) + '</div></section>';

    return head + '<div class="grid">' + scan + absentCard + presentCard + '</div>';
  },

  actions: {
    sess(el, ctx) { sess = el.dataset.k; last = null; skipOpen = false; ctx.refresh(); },

    'att-camera'(el, ctx) {
      const c = currentClass();
      openScanner({
        title: 'Điểm danh ' + c.name + ' · Buổi ' + sessionName(sess).toLowerCase(),
        onCode: async text => { const r = await handleCode(text, false); last = r; ctx.refresh(); return r; },
      });
    },

    async abs(el, ctx) {
      const { c, t } = ctxNow();
      const d = await att.getDay(c.id, t, sess);
      const curStatus = d.rec[el.dataset.ma]?.status;
      await att.setAbsence(c.id, t, sess, el.dataset.ma, curStatus === el.dataset.v ? null : el.dataset.v);
      ctx.refresh();
    },

    async unscan(el, ctx) {
      const { c, t } = ctxNow();
      await att.unmark(c.id, t, sess, el.dataset.ma);
      last = null;
      ctx.toast('Đã huỷ lượt quét');
      ctx.refresh();
    },

    async send(el, ctx) {
      const { c, t } = ctxNow();
      await att.submit(c.id, t, sess);
      last = null;
      ctx.toast('Đã gửi báo cáo lên Ban Giám hiệu');
      ctx.refresh();
    },

    async reopen(el, ctx) { const { c, t } = ctxNow(); await att.reopen(c.id, t, sess); ctx.refresh(); },
    'skip-open'(el, ctx) { skipOpen = true; ctx.refresh().then(() => document.getElementById('skipReason')?.focus()); },
    'skip-cancel'(el, ctx) { skipOpen = false; ctx.refresh(); },
    async unskip(el, ctx) { const { c, t } = ctxNow(); await att.unskip(c.id, t, sess); ctx.refresh(); },
  },

  submit: {
    async 'att-manual'(form, ctx) {
      const v = document.getElementById('att-code').value.trim();
      if (!v) return;
      last = await handleCode(v, true);
      state.refocus = 'att-code';
      ctx.refresh();
    },
    async skipForm(form, ctx) {
      const { c, t } = ctxNow();
      const all = document.getElementById('skipAll').checked;
      const list = all ? session.settings.attendance_sessions.map(s => s.code) : [sess];
      const n = await att.skip(c.id, t, list, document.getElementById('skipReason').value);
      skipOpen = false;
      ctx.toast('Đã báo không điểm danh ' + n + ' buổi');
      ctx.refresh();
    },
  },

  change: {
    async 'att-photo'(el, ctx) {
      const f = el.files[0];
      el.value = '';
      if (!f) return;
      ctx.toast('Đang đọc mã QR…');
      const code = await decodeQrFromFile(f).catch(() => null);
      last = code ? await handleCode(code, false)
        : { tone: 'b', title: 'Không đọc được mã QR', msg: 'Chụp gần hơn, đủ sáng, mã nằm giữa khung hình.' };
      ctx.refresh();
    },
  },

  unmount() { last = null; skipOpen = false; },
};

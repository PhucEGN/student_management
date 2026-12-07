/* Quản lý học sinh: thêm, chuyển lớp, đổi trạng thái (Hiệu trưởng). Không xoá học sinh. */
import { esc, matches } from '../../core/utils.js';
import { session } from '../../core/session.js';
import * as st from '../../services/students.js';
import { pageHead, options, empty, chip } from '../../components/ui.js';

let cls = null, q = '', cache = [];

const STATUS_LIST = Object.entries(st.STUDENT_STATUS).map(([code, [name]]) => ({ code, name }));

function tbody() {
  const list = cache.filter(s => !q || matches(s.full_name, q) || s.ma_hs.includes(q.trim()));
  if (!list.length) return '<tr><td colspan="6">' + empty('Không có học sinh.') + '</td></tr>';
  return list.map(s =>
    '<tr><td>' + esc(s.ma_hs) + '</td><td><b>' + esc(s.full_name) + '</b></td><td>' + esc(s.gender) + '</td><td>' + esc(s.ethnicity) + '</td>' +
    '<td><select class="sm" data-change="set-status" data-ma="' + esc(s.ma_hs) + '" aria-label="Trạng thái của ' + esc(s.full_name) + '">' + options(STATUS_LIST, s.status, o => o.code) + '</select></td>' +
    '<td><select class="sm" data-change="move-class" data-ma="' + esc(s.ma_hs) + '" aria-label="Chuyển lớp cho ' + esc(s.full_name) + '">' + options(session.classes, cls, c => c.id, c => c.name) + '</select></td></tr>'
  ).join('');
}

export default {
  id: 'hoc-sinh', title: 'Học sinh', icon: 'users',

  async render() {
    cls = cls || session.classes[0]?.id;
    cache = await st.listByClass(cls, { includeInactive: true });
    const active = cache.filter(s => s.status === 'dang_hoc').length;
    return pageHead('Năm học ' + session.year.name, 'Học sinh') +
      '<div class="card"><div class="row">' +
        '<label class="f" style="flex:0 1 200px">Lớp<select data-change="hs-class">' + options(session.classes, cls, c => c.id, c => 'Lớp ' + c.name) + '</select></label>' +
        '<label class="f" style="flex:1 1 220px">Tìm<input type="search" data-input="hs-q" value="' + esc(q) + '" placeholder="Tên hoặc mã HS"></label>' +
      '</div><div class="head-row"><span class="sub">' + active + ' đang học · ' + (cache.length - active) + ' đã nghỉ/chuyển</span>' + chip('Học sinh nghỉ vẫn giữ lịch sử', 'm') + '</div>' +
      '<div class="scroll"><table class="data"><thead><tr><th>Mã HS</th><th>Họ tên</th><th>Giới tính</th><th>Dân tộc</th><th>Trạng thái</th><th>Lớp</th></tr></thead>' +
      '<tbody id="hs-body">' + tbody() + '</tbody></table></div></div>' +
      '<form class="card" id="addStudent"><h2>Thêm học sinh</h2><div class="row">' +
        '<label class="f" style="flex:1 1 120px">Mã HS<input type="text" id="as-ma" required inputmode="numeric"></label>' +
        '<label class="f" style="flex:2 1 220px">Họ tên<input type="text" id="as-name" required></label>' +
        '<label class="f" style="flex:1 1 120px">Giới tính<select id="as-gender"><option>Nam</option><option>Nữ</option></select></label>' +
        '<label class="f" style="flex:1 1 120px">Dân tộc<input type="text" id="as-eth" value="Kinh"></label>' +
        '<label class="f" style="flex:1 1 120px">Lớp<select id="as-class">' + options(session.classes, cls, c => c.id, c => c.name) + '</select></label>' +
      '</div><button class="btn" type="submit">Thêm học sinh</button>' +
      '<p class="tiny sub">Mã HS phải là duy nhất toàn trường (lấy theo mã trên hệ thống quản lý của trường).</p></form>';
  },

  change: {
    'hs-class'(el, ctx) { cls = el.value; ctx.refresh(); },
    async 'set-status'(el, ctx) {
      await st.setStatus(el.dataset.ma, el.value);
      ctx.toast('Đã cập nhật trạng thái');
      ctx.refresh();
    },
    async 'move-class'(el, ctx) {
      const s = cache.find(x => x.ma_hs === el.dataset.ma);
      const to = session.classes.find(c => c.id === el.value);
      if (!confirm('Chuyển ' + s.full_name + ' sang lớp ' + to.name + '?')) { el.value = cls; return; }
      await st.moveClass(s.ma_hs, el.value);
      ctx.toast('Đã chuyển ' + s.full_name + ' sang lớp ' + to.name);
      ctx.refresh();
    },
  },

  input: {
    'hs-q'(el) { q = el.value; document.getElementById('hs-body').innerHTML = tbody(); },
  },

  submit: {
    async addStudent(form, ctx) {
      await st.addStudent({
        ma_hs: document.getElementById('as-ma').value, full_name: document.getElementById('as-name').value,
        gender: document.getElementById('as-gender').value, ethnicity: document.getElementById('as-eth').value,
        class_id: document.getElementById('as-class').value,
      });
      ctx.toast('Đã thêm học sinh');
      ctx.refresh();
    },
  },
};

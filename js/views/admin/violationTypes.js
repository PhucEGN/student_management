/* Danh mục lỗi vi phạm (Hiệu trưởng). Lỗi chưa dùng thì xoá được; lỗi đã có biên bản chỉ ngừng dùng (giữ lịch sử). */
import { esc } from '../../core/utils.js';
import * as vio from '../../services/violations.js';
import { pageHead, chip } from '../../components/ui.js';

const btn = (act, t, label, cls = 'ghost') =>
  '<button class="btn ' + cls + ' sm" data-act="' + act + '" data-id="' + esc(t.id) + '" data-active="' + t.active + '">' + label + '</button>';

function row(t) {
  return '<div class="li edit">' +
    '<input type="text" id="vt-' + esc(t.id) + '" value="' + esc(t.name) + '" aria-label="Tên loại lỗi">' +
    (t.active ? chip('Đang dùng', 'ok') : chip('Ngừng dùng', 'm')) +
    chip(t.used ? t.used + ' biên bản' : 'Chưa dùng', t.used ? 'n' : 'm') +
    btn('save-type', t, 'Lưu') +
    (t.active ? btn('toggle-type', t, 'Ngừng', 'danger') : btn('toggle-type', t, 'Dùng lại')) +
    (t.used   // đã có biên bản: không xoá được (giữ chỗ nút cho các dòng thẳng hàng)
      ? '<button class="btn danger sm" type="button" disabled title="Lỗi đã có biên bản: chỉ ngừng dùng, không xoá được">Xoá</button>'
      : btn('del-type', t, 'Xoá', 'danger')) +
    '</div>';
}

export default {
  id: 'danh-muc-loi', title: 'Danh mục lỗi', icon: 'list',

  async render() {
    const types = await vio.listTypes({ all: true, withUsage: true });
    return pageHead('Giáo viên chỉ chọn được các lỗi đang dùng', 'Danh mục lỗi vi phạm') +
      '<div class="grid"><section class="card full"><div class="list">' + types.map(row).join('') + '</div>' +
      '<p class="tiny sub">Lỗi chưa có biên bản nào thì xoá được. Lỗi đã có biên bản chỉ <b>ngừng dùng</b>, để báo cáo cũ vẫn giữ đúng tên lỗi.</p></section>' +
      '<form class="card" id="addType"><h2>Thêm loại lỗi</h2><label class="f">Tên loại lỗi<input type="text" id="vt-new" required></label>' +
      '<button class="btn" type="submit">Thêm</button></form></div>';
  },

  actions: {
    async 'save-type'(el, ctx) {
      await vio.updateType(el.dataset.id, { name: document.getElementById('vt-' + el.dataset.id).value });
      ctx.toast('Đã lưu');
      ctx.refresh();
    },
    async 'toggle-type'(el, ctx) {
      await vio.updateType(el.dataset.id, { active: el.dataset.active !== 'true' });
      ctx.refresh();
    },
    async 'del-type'(el, ctx) {
      const name = document.getElementById('vt-' + el.dataset.id).value;
      if (!confirm('Xoá hẳn loại lỗi “' + name + '”?')) return;
      await vio.removeType(el.dataset.id);
      ctx.toast('Đã xoá loại lỗi');
      ctx.refresh();
    },
  },

  submit: {
    async addType(form, ctx) {
      await vio.addType(document.getElementById('vt-new').value);
      ctx.toast('Đã thêm loại lỗi');
      ctx.refresh();
    },
  },
};

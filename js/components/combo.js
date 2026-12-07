/**
 * Ô chọn có tìm kiếm: biến <select data-search> thành ô "gõ để lọc" + danh sách gợi ý.
 *
 * - Thẻ <select> gốc vẫn nằm trong trang (ẩn đi) và vẫn phát sự kiện "change" như cũ,
 *   nên view không phải sửa gì ngoài việc thêm thuộc tính data-search.
 * - Tìm không phân biệt dấu / hoa thường: "huong" khớp "Đỗ Thị Thu Hương".
 * - Bàn phím: ↑ ↓ chọn dòng, Enter chọn, Esc huỷ. Điện thoại: chạm vào ô rồi gõ.
 * - Danh sách dùng position: fixed nên không bị cắt khi nằm trong bảng có thanh cuộn ngang.
 * - main.js gọi enhanceSelects(app) sau mỗi lần vẽ trang.
 */
import { matches } from '../core/utils.js';

let uid = 0;

export function enhanceSelects(root) {
  root.querySelectorAll('select[data-search]:not([data-combo])').forEach(build);
}

function build(sel) {
  sel.dataset.combo = '1';
  const id = 'combo' + (++uid);
  const emptyOpt = [...sel.options].find(o => o.value === '');
  // Ô bắt buộc chọn: dòng trống ("Chọn học sinh…") chỉ là lời nhắc, không đưa vào danh sách
  const required = sel.required;
  const items = () => [...sel.options].filter(o => !(required && o.value === ''));

  const wrap = document.createElement('div');
  wrap.className = 'combo' + (sel.classList.contains('sm') ? ' sm' : '');
  const input = document.createElement('input');
  Object.assign(input, { type: 'text', className: 'combo-in', autocomplete: 'off', spellcheck: false, required });
  input.placeholder = emptyOpt ? emptyOpt.text : 'Gõ để tìm…';
  input.title = 'Gõ tên để tìm';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  if (sel.hasAttribute('aria-label')) input.setAttribute('aria-label', sel.getAttribute('aria-label'));

  const list = document.createElement('ul');
  Object.assign(list, { id, className: 'combo-list', hidden: true });
  list.setAttribute('role', 'listbox');

  sel.required = false;   // kiểm tra "bắt buộc" chuyển sang ô gõ (ô ẩn không hiện được thông báo)
  sel.hidden = true;
  sel.tabIndex = -1;
  sel.before(wrap);
  wrap.append(input, list, sel); // ô gõ đứng trước → <label> bao ngoài gắn với ô gõ

  let shown = [], active = -1, raf = 0;

  const restore = () => {
    const o = sel.selectedOptions[0];
    input.value = o && o.value !== '' ? o.text : '';
  };

  const draw = () => {
    list.innerHTML = '';
    if (!shown.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Không tìm thấy';
      list.append(li);
    }
    shown.forEach((o, i) => {
      const li = document.createElement('li');
      li.id = id + '-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      if (o.value === sel.value) li.classList.add('cur');
      const text = document.createElement('span');
      text.textContent = o.text;
      li.append(text);
      li.dataset.i = i;
      list.append(li);
    });
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', id + '-' + active);
      list.children[active]?.scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };

  const place = () => {
    raf = 0;
    if (!input.isConnected) return close();
    const r = input.getBoundingClientRect();
    const vh = window.visualViewport?.height || window.innerHeight;
    const below = vh - r.bottom - 8, above = r.top - 8;
    const up = below < 200 && above > below;
    list.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 8 - Math.max(r.width, 220))) + 'px';
    list.style.minWidth = r.width + 'px';
    list.style.maxHeight = Math.max(120, Math.min(300, up ? above : below)) + 'px';
    list.style.top = up ? 'auto' : r.bottom + 4 + 'px';
    list.style.bottom = up ? vh - r.top + 4 + 'px' : 'auto';
  };
  const onMove = () => { if (!raf) raf = requestAnimationFrame(place); };

  function open(q) {
    shown = items().filter(o => !q || matches(o.text, q));
    active = shown.length ? Math.max(0, q ? 0 : shown.findIndex(o => o.value === sel.value)) : -1;
    draw();
    if (list.hidden) {
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      window.addEventListener('scroll', onMove, true);
      window.addEventListener('resize', onMove);
      window.visualViewport?.addEventListener('resize', onMove);
    }
    place();
  }

  function close() {
    if (list.hidden) return;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    window.removeEventListener('scroll', onMove, true);
    window.removeEventListener('resize', onMove);
    window.visualViewport?.removeEventListener('resize', onMove);
  }

  function pick(o) {
    close();
    if (o && o.value !== sel.value) {
      sel.value = o.value;
      restore();
      sel.dispatchEvent(new Event('change', { bubbles: true })); // main.js chuyển cho view như select thường
    } else restore();
  }

  restore();
  input.addEventListener('focus', () => { input.select(); open(''); });
  input.addEventListener('click', () => { if (list.hidden) open(''); });
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('blur', () => { close(); restore(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) return open('');
      if (!shown.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      draw();
    } else if (e.key === 'Enter') {
      if (list.hidden) return;
      e.preventDefault(); // không gửi form khi đang chọn
      if (active >= 0) pick(shown[active]);
    } else if (e.key === 'Escape') {
      if (!list.hidden) { e.preventDefault(); close(); restore(); input.select(); }
    }
  });
  list.addEventListener('mousedown', e => e.preventDefault()); // giữ con trỏ trong ô gõ khi bấm vào danh sách
  list.addEventListener('click', e => {
    const li = e.target.closest('li[data-i]');
    if (li) { pick(shown[+li.dataset.i]); input.blur(); }
  });
}

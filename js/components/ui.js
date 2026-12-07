/* Các mẩu HTML nhỏ dùng lại ở nhiều trang. Mọi chuỗi từ dữ liệu đều được escape. */
import { esc, initials } from '../core/utils.js';
import { ic } from '../core/icons.js';

/**
 * Ô mật khẩu có nút con mắt để hiện/ẩn (xử lý ở main.js, action "toggle-pw").
 * attrs: chuỗi thuộc tính thêm cho <input>, VD 'autocomplete="new-password" required'.
 */
export const pwInput = (id, attrs = '') =>
  '<span class="pwbox"><input type="password" id="' + esc(id) + '" ' + attrs + '>' +
  '<button type="button" class="eye" data-act="toggle-pw" aria-label="Hiện mật khẩu" aria-pressed="false">' + ic('eye', 20) + '</button></span>';

export const avatar = name => '<div class="av" aria-hidden="true">' + esc(initials(name)) + '</div>';

export const chip = (text, tone = 'm') => '<span class="chip ' + tone + '">' + esc(text) + '</span>';

/** [nhãn, tone] → chip. Dùng với các bảng trạng thái như LEAVE_STATUS. */
export const statusChip = pair => chip(pair[0], pair[1]);

export const stat = (label, value, tone = '') =>
  '<div class="st ' + tone + '"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';

export const empty = text => '<p class="sub">' + esc(text) + '</p>';

/** Tiêu đề trang: dòng phụ + tiêu đề lớn. */
export const pageHead = (sub, title, cls = '') =>
  '<div class="' + cls + '"><div class="sub">' + esc(sub) + '</div><h1>' + esc(title) + '</h1></div>';

/** Nhóm nút chọn 1 (buổi, bữa...). items: [{code, name}] */
export const seg = (items, active, act, label) =>
  '<div class="seg" role="group" aria-label="' + esc(label) + '">' +
  items.map(i => '<button type="button" data-act="' + act + '" data-k="' + esc(i.code) + '" class="' + (i.code === active ? 'on' : '') + '" aria-pressed="' + (i.code === active) + '">' + esc(i.name) + '</button>').join('') +
  '</div>';

/** 1 dòng danh sách: avatar + tên + dòng phụ + phần bên phải (HTML). */
export const li = ({ name, sub = '', right = '', av = true, lead = '' }) =>
  '<div class="li">' + (lead || (av ? avatar(name) : '')) +
  '<div class="n"><b>' + esc(name) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' + right + '</div>';

/** Hộp thông báo trong trang. tone: ok | w | b | n | m */
export const banner = (tone, title, msg = '', actionHtml = '') =>
  '<div class="res ' + tone + '"><div style="flex:1"><b>' + esc(title) + '</b>' +
  (msg ? '<div class="small">' + esc(msg) + '</div>' : '') + '</div>' + actionHtml + '</div>';

/**
 * Kết quả quét thẻ (dùng cả trong trang lẫn trong khung camera).
 * r = { tone, title, msg, student?, note?, badge? }
 */
export function scanResult(r) {
  if (!r) return '';
  if (r.student) {
    return '<div class="res ' + r.tone + '"><div class="ph">' + esc(initials(r.student.full_name)) + '</div>' +
      '<div style="flex:1"><b style="font-size:16px">' + esc(r.student.full_name) + '</b>' +
      '<div class="small">' + esc(r.msg || '') + '</div>' +
      (r.note ? '<div class="tiny strong">' + esc(r.note) + '</div>' : '') + '</div>' +
      (r.badge ? '<span class="dir">' + esc(r.badge) + '</span>' : '') + '</div>';
  }
  return banner(r.tone, r.title, r.msg);
}

/** Thẻ <option>. list: mảng; getVal/getLabel: hàm lấy giá trị và nhãn. */
export const options = (list, selected, getVal = o => o.id, getLabel = o => o.name) =>
  list.map(o => { const v = getVal(o); return '<option value="' + esc(v) + '"' + (String(v) === String(selected ?? '') ? ' selected' : '') + '>' + esc(getLabel(o)) + '</option>'; }).join('');

export const progress = (done, total) =>
  '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + done + '"><i style="width:' + (total ? Math.min(100, Math.round(done / total * 100)) : 0) + '%"></i></div>';

/* Hàm tiện ích dùng chung: ngày giờ theo giờ Việt Nam, escape HTML, sắp xếp tên. */
import { CONFIG } from '../config.js';

export const pad = n => String(n).padStart(2, '0');

const fmtDate = new Intl.DateTimeFormat('en-CA', { timeZone: CONFIG.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: CONFIG.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Ngày hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD (không phụ thuộc múi giờ của máy). */
export const todayVN = () => fmtDate.format(new Date());
/** Ngày (YYYY-MM-DD, giờ VN) của một mốc thời gian ISO. */
export const dateOf = iso => fmtDate.format(new Date(iso));
/** Giờ:phút theo giờ VN. */
export const hm = (d = new Date()) => fmtTime.format(typeof d === 'string' ? new Date(d) : d);
export const hourVN = () => +hm().slice(0, 2);
export const isoNow = () => new Date().toISOString();

export const addDays = (key, n) => {
  const d = new Date(key + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dowOf = key => new Date(key + 'T00:00:00Z').getUTCDay();
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);

export const DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
export const SDOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const ddmm = k => k.slice(8, 10) + '/' + k.slice(5, 7);
export const dmy = k => ddmm(k) + '/' + k.slice(0, 4);
export const vnDate = k => DOW[dowOf(k)] + ', ' + dmy(k);
export const minsOf = ms => Math.max(0, Math.floor(ms / 6e4));

export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const initials = name => {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return ((p.length > 1 ? p[p.length - 2][0] : '') + p[p.length - 1][0]).toUpperCase();
};

/** Sắp xếp theo tên (chữ cuối) rồi đến họ tên đầy đủ, theo tiếng Việt. */
const lastWord = s => String(s || '').trim().split(/\s+/).pop() || '';
export const byName = (a, b) =>
  lastWord(a.full_name).localeCompare(lastWord(b.full_name), 'vi') || a.full_name.localeCompare(b.full_name, 'vi');

/** Sắp xếp lớp: theo khối rồi theo tên (5A1 < 6A1 < 10A1). */
export const byClass = (a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'vi', { numeric: true });

export const uid = () => (globalThis.crypto && crypto.randomUUID)
  ? crypto.randomUUID()
  : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2);

export const noAccent = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
/**
 * Tên đăng nhập (cho người không dùng email, VD bảo vệ): bỏ dấu, viết thường, bỏ khoảng trắng.
 * "Lê Văn Khôi" → "levankhoi". Tài khoản Supabase vẫn cần email nên ghép thêm đuôi CONFIG.loginDomain.
 */
export const loginName = s => noAccent(s).toLowerCase().replace(/[^a-z0-9]/g, '');
export const loginEmail = s => (String(s || '').includes('@') ? String(s).trim().toLowerCase() : loginName(s) + '@' + CONFIG.loginDomain);

export const matches = (text, q) => noAccent(text).toLowerCase().includes(noAccent(q).toLowerCase().trim());

/** Mật khẩu ngẫu nhiên dễ đọc (bỏ các ký tự dễ nhầm như 0/O, 1/l). */
export const randomPassword = (len = 10) => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, n => chars[n % chars.length]).join('');
};

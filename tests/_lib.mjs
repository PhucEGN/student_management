// Tiện ích dùng chung cho các test chạy trên Supabase THẬT.
// Cần scripts/.env (SUPABASE_URL, SUPABASE_SECRET_KEY) và file mật khẩu scripts/output/tai-khoan-*.csv.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../js/config.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'scripts/.env'), 'utf8').split(/\r?\n/)
  .filter(l => l && !l.startsWith('#') && l.includes('='))
  .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
export const URL_ = env.SUPABASE_URL, SECRET = env.SUPABASE_SECRET_KEY, PUB = CONFIG.supabaseAnonKey;

function parseCsv(text) {
  const rows = []; let row = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true; else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Tài khoản trong file mật khẩu mới nhất: [{ name, label, email, pw }]. */
export function loadAccounts() {
  const dir = path.join(ROOT, 'scripts/output');
  const file = fs.readdirSync(dir).filter(f => f.startsWith('tai-khoan-')).sort().pop();
  if (!file) throw new Error('Không thấy scripts/output/tai-khoan-*.csv (chạy scripts/import_excel.py trước).');
  return parseCsv(fs.readFileSync(path.join(dir, file), 'utf8').replace(/^﻿/, '')).slice(1)
    .filter(r => r.length >= 4).map(([name, label, email, pw]) => ({ name, label, email, pw }));
}
export const findAccount = (accounts, re) => accounts.find(a => re.test(a.label)) || (() => { throw new Error('Không thấy tài khoản ' + re); })();

export async function http(method, p, { token, body, prefer, key = PUB } = {}) {
  const res = await fetch(URL_ + p, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: key, Authorization: 'Bearer ' + (token || key), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
  });
  const txt = await res.text();
  let data; try { data = txt ? JSON.parse(txt) : null; } catch { data = txt; }
  return { status: res.status, ok: res.ok, data };
}

/**
 * Mã đăng nhập dùng 1 lần cho `email`, tạo bằng khoá secret (không gửi email, KHÔNG đổi mật khẩu).
 * Nhờ vậy test vẫn chạy được sau khi người dùng đã đổi mật khẩu ban đầu.
 */
export async function loginToken(email) {
  const r = await http('POST', '/auth/v1/admin/generate_link', { key: SECRET, body: { type: 'magiclink', email } });
  const hash = r.data?.hashed_token || r.data?.properties?.hashed_token;
  if (!hash) throw new Error('Không tạo được mã đăng nhập thử: ' + JSON.stringify(r.data));
  return hash;
}

/** Đăng nhập qua REST bằng mã dùng 1 lần → access token. */
export async function loginRest(email) {
  const r = await http('POST', '/auth/v1/verify', { body: { type: 'magiclink', token_hash: await loginToken(email) } });
  if (!r.data?.access_token) throw new Error('Đăng nhập thử thất bại: ' + JSON.stringify(r.data));
  return r.data.access_token;
}

/** Truy cập bằng khoá secret (bỏ qua RLS) — CHỈ để chuẩn bị và dọn dữ liệu thử. */
export const svc = {
  get: p => http('GET', '/rest/v1/' + p, { key: SECRET }),
  del: p => http('DELETE', '/rest/v1/' + p, { key: SECRET, prefer: 'return=minimal' }),
  patch: (p, body) => http('PATCH', '/rest/v1/' + p, { key: SECRET, body, prefer: 'return=minimal' }),
  post: (p, body) => http('POST', '/rest/v1/' + p, { key: SECRET, body, prefer: 'return=representation' }),
};

export const vnToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
export const shiftDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/** Bộ đếm kết quả. */
export function tally() {
  const t = { pass: 0, fail: 0 };
  t.ok = (cond, msg, extra) => {
    if (cond) t.pass++;
    else { t.fail++; console.log('  ✗', msg, extra !== undefined ? JSON.stringify(extra)?.slice(0, 300) : ''); }
  };
  t.rejects = async (fn, re, msg) => {
    try { await fn(); t.ok(false, msg, 'không báo lỗi'); }
    catch (e) { t.ok(!re || re.test(e.message), msg, e.message); }
  };
  t.done = () => { console.log(`\n${t.pass} đạt, ${t.fail} lỗi`); process.exit(t.fail ? 1 : 0); };
  return t;
}

/**
 * Dọn dữ liệu thử của 1 lớp trong hôm qua/hôm nay (điểm danh, giờ ăn, vi phạm có ghi chú "test",
 * phép có lý do bắt đầu bằng "test") và nhật ký phát sinh từ lúc `since`.
 */
export async function cleanup({ classId, today, since, maReset = [] }) {
  const days = `(${shiftDay(today, -1)},${today})`;
  await svc.del(`violations?class_id=eq.${classId}&date=in.${days}&note=like.test*`);
  await svc.del(`meal_sessions?class_id=eq.${classId}&date=in.${days}`);
  await svc.del(`attendance_sessions?class_id=eq.${classId}&date=in.${days}`);
  await svc.del(`leave_requests?class_id=eq.${classId}&reason=like.test*`);
  for (const ma of maReset) await svc.patch(`students?ma_hs=eq.${ma}`, { card_version: 1 });
  await svc.del(`audit_log?at=gte.${encodeURIComponent(since)}`);
}

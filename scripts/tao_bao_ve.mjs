// Tạo tài khoản BẢO VỆ (đăng nhập bằng TÊN, không cần email):
//
//   node scripts/tao_bao_ve.mjs "Lê Văn Khôi|0901234567" "Lai Trọng Tín" ...
//
// Mỗi tham số: "Họ tên|SĐT". Có SĐT → mật khẩu = SĐT (theo yêu cầu nhà trường); không có → mật khẩu ngẫu nhiên.
// Chạy lại với người đã có: cập nhật SĐT + đặt lại mật khẩu (không tạo trùng).
// Tên đăng nhập = họ tên bỏ dấu, viết liền ("levankhoi"); gõ "Lê Văn Khôi" ở trang đăng nhập cũng được.
// Danh sách mật khẩu ghi ra scripts/output/bao-ve-*.csv (không lên GitHub) — đưa xong thì xoá file.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, http, SECRET } from '../tests/_lib.mjs';
import { loginName, loginEmail, randomPassword } from '../js/core/utils.js';

const args = process.argv.slice(2);
if (!args.length) { console.error('Cách dùng: node scripts/tao_bao_ve.mjs "Họ tên|SĐT" ...'); process.exit(1); }
const admin = (method, p, body) => http(method, p, { key: SECRET, body, prefer: 'return=representation' });

const out = [['Họ tên', 'Tên đăng nhập', 'Mật khẩu', 'Ghi chú']];
for (const arg of args) {
  const [full_name, phoneRaw = ''] = arg.split('|').map(s => s.trim());
  const phone = phoneRaw.replace(/\D/g, '');
  const email = loginEmail(full_name);
  const password = phone || randomPassword();
  if (password.length < 6) throw new Error('Mật khẩu quá ngắn cho ' + full_name);

  let st = (await admin('GET', `/rest/v1/staff?select=id,user_id,staff_type&email=eq.${encodeURIComponent(email)}`)).data[0];
  if (st && st.staff_type !== 'bao_ve') throw new Error(email + ' đã là tài khoản khác (' + st.staff_type + ')');
  let userId = st?.user_id;
  if (userId) {
    const r = await admin('PUT', '/auth/v1/admin/users/' + userId, { password });
    if (!r.ok) throw new Error('Không đặt được mật khẩu ' + full_name + ': ' + JSON.stringify(r.data));
  } else {
    const r = await admin('POST', '/auth/v1/admin/users', { email, password, email_confirm: true, user_metadata: { full_name } });
    if (!r.ok) throw new Error('Không tạo được tài khoản ' + full_name + ': ' + JSON.stringify(r.data));
    userId = r.data.id;
  }
  const row = { full_name, email, user_id: userId, staff_type: 'bao_ve', role: 'teacher', position: 'Bảo vệ',
                active: true, must_change_password: false, ...(phone ? { phone } : {}) };
  const w = st ? await admin('PATCH', `/rest/v1/staff?id=eq.${st.id}`, row) : await admin('POST', '/rest/v1/staff', row);
  if (!w.ok) throw new Error('Không lưu được hồ sơ ' + full_name + ': ' + JSON.stringify(w.data));
  out.push([full_name, loginName(full_name), password, phone ? 'Mật khẩu = SĐT' : 'Mật khẩu tạm (chưa có SĐT)']);
  console.log('✓', full_name, '→', loginName(full_name), st ? '(cập nhật)' : '(mới)');
}
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1-$2');
const file = path.join(ROOT, 'scripts/output/bao-ve-' + stamp + '.csv');
fs.writeFileSync(file, '\ufeff' + out.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n'));
console.log('Đã ghi', path.relative(ROOT, file));

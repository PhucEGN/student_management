// Edge Function "admin-users": quản lý tài khoản đăng nhập. Chỉ Hiệu trưởng gọi được.
// Cần khoá service-role/secret (Supabase tự cấp trong môi trường Edge Function), không bao giờ để ở trình duyệt.
//
// Body JSON: { action, staff_id, email?, active? }
//   create_account  → tạo tài khoản cho hồ sơ staff chưa có tài khoản, trả { password }
//   reset_password  → đặt mật khẩu ngẫu nhiên mới, trả { password }
//   update_email    → đổi email (cả staff lẫn tài khoản đăng nhập)
//   set_active      → khoá / mở khoá (khoá = cấm đăng nhập)
//
// Triển khai: tắt "Verify JWT" (hàm tự kiểm tra người gọi bằng auth.getUser).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? ''; } catch { return ''; }
}

function randomPassword(len = 10): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Chỉ nhận POST' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: { persistSession: false } });

  // --- người gọi phải là Hiệu trưởng đang hoạt động ---
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: 'Phiên đăng nhập không hợp lệ. Hãy đăng nhập lại.' }, 401);
  const { data: me } = await admin.from('staff').select('id, role, active').eq('user_id', auth.user.id).maybeSingle();
  if (!me || me.role !== 'principal' || !me.active) return json({ error: 'Chỉ Hiệu trưởng được quản lý tài khoản.' }, 403);

  let body: { action?: string; staff_id?: string; email?: string; active?: boolean };
  try { body = await req.json(); } catch { return json({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400); }

  const { data: st } = await admin.from('staff').select('id, user_id, email, full_name').eq('id', body.staff_id ?? '').maybeSingle();
  if (!st) return json({ error: 'Không tìm thấy cán bộ.' }, 404);
  if (st.id === me.id && body.action === 'set_active') return json({ error: 'Không thể tự khoá tài khoản của mình.' }, 400);

  try {
    switch (body.action) {
      case 'create_account': {
        if (st.user_id) return json({ error: 'Người này đã có tài khoản.' }, 400);
        const password = randomPassword();
        const { data, error } = await admin.auth.admin.createUser({ email: st.email, password, email_confirm: true, user_metadata: { full_name: st.full_name } });
        if (error) throw error;
        await admin.from('staff').update({ user_id: data.user.id, must_change_password: true, active: true }).eq('id', st.id);
        return json({ password });
      }
      case 'reset_password': {
        if (!st.user_id) return json({ error: 'Người này chưa có tài khoản.' }, 400);
        const password = randomPassword();
        const { error } = await admin.auth.admin.updateUserById(st.user_id, { password });
        if (error) throw error;
        await admin.from('staff').update({ must_change_password: true }).eq('id', st.id);
        return json({ password });
      }
      case 'update_email': {
        const email = String(body.email ?? '').trim().toLowerCase();
        if (!EMAIL_RE.test(email)) return json({ error: 'Email không hợp lệ.' }, 400);
        const { data: dup } = await admin.from('staff').select('id').eq('email', email).neq('id', st.id).maybeSingle();
        if (dup) return json({ error: 'Email này đã được dùng cho người khác.' }, 400);
        if (st.user_id) {
          const { error } = await admin.auth.admin.updateUserById(st.user_id, { email, email_confirm: true });
          if (error) throw error;
        }
        await admin.from('staff').update({ email }).eq('id', st.id);
        return json({ ok: true });
      }
      case 'set_active': {
        const active = !!body.active;
        if (st.user_id) {
          const { error } = await admin.auth.admin.updateUserById(st.user_id, { ban_duration: active ? 'none' : '876000h' });
          if (error) throw error;
        }
        await admin.from('staff').update({ active }).eq('id', st.id);
        return json({ ok: true });
      }
      default:
        return json({ error: 'Thao tác không hợp lệ.' }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});

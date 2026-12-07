/*
 * Vi phạm: danh mục lỗi (Hiệu trưởng quản lý), ghi nhận và báo cáo theo lớp.
 * Ảnh bằng chứng lưu ở Storage (kho riêng tư "violation-photos/<class_id>/<id>.jpg"),
 * hiển thị bằng đường link tạm có hạn 1 giờ.
 */
import { sb, q, all, friendly } from '../data/backend.js';
import { isPrincipal, session, guard, guardDay, guardPrincipal, staffName } from '../core/session.js';
import { todayVN } from '../core/utils.js';

const BUCKET = 'violation-photos';
const COLS = 'id,ma_hs,class_id,type_id,date,occurred_at,note,photo_path,recorded_by';
const WITH_NAMES = COLS + ',violation_types(name),students(full_name),classes(name)';

/* ---------- danh mục lỗi ---------- */
/**
 * Danh mục lỗi theo thứ tự. all: kèm cả lỗi đã ngừng dùng.
 * withUsage (Hiệu trưởng): thêm `used` = số biên bản đã ghi với loại lỗi này.
 */
export async function listTypes({ all: withInactive = false, withUsage = false } = {}) {
  const cols = 'id,name,description,points,active,sort_order' + (withUsage ? ',violations(count)' : '');
  const rows = (await q(sb.from('violation_types').select(cols).order('sort_order')))
    .map(({ violations, ...t }) => (withUsage ? { ...t, used: violations?.[0]?.count ?? 0 } : t));
  return withInactive ? rows : rows.filter(t => t.active);
}

/** Xoá hẳn loại lỗi — chỉ được khi CHƯA có biên bản nào dùng nó (đã dùng thì chỉ ngừng dùng để giữ lịch sử). */
export async function removeType(id) {
  guardPrincipal();
  const { error } = await sb.from('violation_types').delete().eq('id', id);
  if (error?.code === '23503') throw new Error('Loại lỗi này đã có biên bản nên không xoá được, chỉ có thể ngừng dùng.');
  if (error) throw friendly(error);
}

export async function addType(name) {
  guardPrincipal();
  name = String(name || '').trim();
  if (!name) throw new Error('Hãy nhập tên loại lỗi.');
  const types = await listTypes({ all: true });
  if (types.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new Error('Loại lỗi này đã có.');
  const sort_order = Math.max(0, ...types.map(t => t.sort_order)) + 1;
  await q(sb.from('violation_types').insert({ name, sort_order }));
}

/** Sửa tên hoặc ngừng dùng/dùng lại. Lỗi đã có lịch sử không xoá, chỉ ngừng dùng. */
export async function updateType(id, patch) {
  guardPrincipal();
  const clean = {};
  if ('name' in patch) {
    const name = String(patch.name || '').trim();
    if (!name) throw new Error('Tên loại lỗi không được để trống.');
    clean.name = name;
  }
  if ('active' in patch) clean.active = !!patch.active;
  const { error } = await sb.from('violation_types').update(clean).eq('id', id);
  if (error?.code === '23505') throw new Error('Đã có loại lỗi trùng tên.');
  if (error) throw friendly(error);
}

/* ---------- ghi nhận ---------- */
function dataUrlToBlob(url) {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.match(/data:([^;]+)/)?.[1] || 'image/jpeg' });
}

/** Gắn tên loại lỗi / học sinh / lớp / người ghi và link ảnh tạm thời. */
async function decorate(rows) {
  const paths = [...new Set(rows.map(v => v.photo_path).filter(Boolean))];
  const urls = {};
  if (paths.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(paths, 3600);
    for (const u of data || []) if (u.signedUrl) urls[u.path] = u.signedUrl;
  }
  return rows.map(({ violation_types, students, classes, ...v }) => ({
    ...v,
    type_name: violation_types?.name || '?',
    student_name: students?.full_name || v.ma_hs,
    class_name: classes?.name || '',
    recorder_name: staffName(v.recorded_by),
    photo: urls[v.photo_path] || '',
  }));
}

/** Ghi biên bản. photo: data URL ảnh đã thu nhỏ (hoặc rỗng). */
export async function create({ ma_hs, class_id, type_id, note, photo }) {
  guard('vi_pham', class_id, true);
  if (!ma_hs) throw new Error('Hãy chọn học sinh.');
  if (!type_id) throw new Error('Hãy chọn loại lỗi.');
  const id = crypto.randomUUID();
  let photo_path = null;
  if (photo) {
    photo_path = class_id + '/' + id + '.jpg';
    const { error } = await sb.storage.from(BUCKET).upload(photo_path, dataUrlToBlob(photo), { contentType: 'image/jpeg' });
    if (error) throw new Error('Không tải được ảnh lên: ' + friendly(error).message);
  }
  // Ngày, giờ, người ghi do database điền (giáo viên không ghi lùi ngày được)
  const { error } = await sb.from('violations').insert({
    id, ma_hs, class_id, type_id, date: todayVN(), note: String(note || '').trim(), photo_path,
  });
  if (error) {
    if (photo_path) await sb.storage.from(BUCKET).remove([photo_path]);
    throw friendly(error);
  }
  return { id };
}

/** Xoá biên bản: chỉ trong ngày, chỉ người ghi (Hiệu trưởng xoá được mọi lúc). */
export async function remove(id) {
  const v = await q(sb.from('violations').select(COLS).eq('id', id).maybeSingle());
  if (!v) return;
  guard('vi_pham', v.class_id, true);
  guardDay(v.date);
  if (!isPrincipal() && v.recorded_by !== session.user.id) throw new Error('Chỉ người ghi biên bản mới được xoá.');
  const rows = await q(sb.from('violations').delete().eq('id', id).select('id'));
  if (!rows.length) throw new Error('Không xoá được biên bản này.');
  if (v.photo_path) await sb.storage.from(BUCKET).remove([v.photo_path]);
}

export async function listByClass(classId, { from, to } = {}) {
  guard('vi_pham', classId, false);
  return decorate(await all(() => {
    let query = sb.from('violations').select(WITH_NAMES).eq('class_id', classId)
      .order('occurred_at', { ascending: false }).order('id');
    if (from) query = query.gte('date', from);
    if (to) query = query.lte('date', to);
    return query;
  }));
}

/** Báo cáo cho Hiệu trưởng, lọc theo ngày / lớp / loại lỗi. */
export async function report({ from, to, classId, typeId } = {}) {
  guardPrincipal();
  return decorate(await all(() => {
    let query = sb.from('violations').select(WITH_NAMES).order('occurred_at', { ascending: false }).order('id');
    if (from) query = query.gte('date', from);
    if (to) query = query.lte('date', to);
    if (classId) query = query.eq('class_id', classId);
    if (typeId) query = query.eq('type_id', typeId);
    return query;
  }));
}

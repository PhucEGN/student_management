/*
 * Về nhà cuối tuần: cán bộ quản lý tick tên học sinh được về nhà vào cuối tuần.
 * Đăng ký được mọi ngày trong tuần (cho cuối tuần này hoặc cuối tuần sau).
 * Cuối tuần được gọi theo ngày THỨ BẢY. Database (010_home_visits.sql) tự ghi người xác nhận
 * và chặn sửa cuối tuần đã qua (trừ Hiệu trưởng).
 */
import { sb, q, all } from '../data/backend.js';
import { session, isPrincipal, guard, guardPrincipal } from '../core/session.js';
import { todayVN, addDays, dowOf, ddmm, dmy, byClass, byName } from '../core/utils.js';

/** Thứ bảy của cuối tuần chứa / sắp tới ngày `key` (T2–T7 → thứ bảy tuần đó; CN → hôm qua). */
export const weekendOf = (key = todayVN()) => addDays(key, 6 - (dowOf(key) || 7));

/** "T7 12/12 – CN 13/12" */
export const weekendLabel = sat => 'T7 ' + ddmm(sat) + ' – CN ' + ddmm(addDays(sat, 1));
export const weekendLong = sat => 'thứ bảy ' + dmy(sat) + ' – chủ nhật ' + dmy(addDays(sat, 1));

/** Giáo viên sửa được cuối tuần này và cuối tuần sau; Hiệu trưởng sửa mọi cuối tuần. */
export function editableWeekend(sat) {
  if (isPrincipal()) return true;
  const cur = weekendOf();
  return sat >= cur && sat <= addDays(cur, 7);
}

/** Danh sách cuối tuần để chọn: cuối tuần sau, này, rồi `past` cuối tuần đã qua. */
export function weekendChoices(past = 8) {
  const cur = weekendOf();
  return Array.from({ length: past + 2 }, (_, i) => {
    const sat = addDays(cur, 7 - i * 7);
    const tag = i === 0 ? 'Cuối tuần sau · ' : i === 1 ? 'Cuối tuần này · ' : '';
    return { code: sat, name: tag + weekendLabel(sat) };
  });
}

/** Học sinh đã được xác nhận về nhà của 1 lớp, 1 cuối tuần: { ma_hs: {confirmed_by, confirmed_at} } */
export async function listByClass(classId, sat) {
  guard('ve_nha', classId, false);
  const rows = await q(sb.from('home_visits').select('ma_hs,confirmed_by,confirmed_at').eq('class_id', classId).eq('weekend', sat));
  return Object.fromEntries(rows.map(r => [r.ma_hs, r]));
}

function guardWeekend(sat) {
  if (!editableWeekend(sat)) throw new Error('Cuối tuần ' + weekendLabel(sat) + ' đã khoá. Liên hệ Hiệu trưởng nếu cần sửa.');
}

/** Tick / bỏ tick 1 học sinh. */
export async function setHome(classId, sat, ma, going) {
  guard('ve_nha', classId, true);
  guardWeekend(sat);
  if (going) {
    await q(sb.from('home_visits').upsert({ weekend: sat, ma_hs: ma, class_id: classId }, { onConflict: 'weekend,ma_hs', ignoreDuplicates: true }));
  } else {
    await q(sb.from('home_visits').delete().eq('weekend', sat).eq('ma_hs', ma).eq('class_id', classId));
  }
}

/** Tick / bỏ tick nhiều học sinh cùng lúc (nút "Chọn cả lớp" / "Bỏ chọn hết"). */
export async function setMany(classId, sat, mas, going) {
  guard('ve_nha', classId, true);
  guardWeekend(sat);
  if (!mas.length) return;
  if (going) {
    await q(sb.from('home_visits').upsert(mas.map(ma => ({ weekend: sat, ma_hs: ma, class_id: classId })),
      { onConflict: 'weekend,ma_hs', ignoreDuplicates: true }));
  } else {
    await q(sb.from('home_visits').delete().eq('weekend', sat).eq('class_id', classId).in('ma_hs', mas));
  }
}

/** Toàn trường 1 cuối tuần (Hiệu trưởng): mọi lượt đăng ký kèm tên học sinh và lớp. */
export async function schoolWeekend(sat) {
  guardPrincipal();
  return all(() => sb.from('home_visits').select('ma_hs,class_id,confirmed_by,confirmed_at,students(full_name)')
    .eq('weekend', sat).order('id'))
    .then(rows => rows.map(r => ({ ...r, full_name: r.students?.full_name || r.ma_hs })).sort(byName));
}

/** Gộp theo lớp: [{ cls, size, going: [học sinh] }] theo thứ tự lớp. classes: listClassesDetailed(). */
export function byClassSummary(classes, rows) {
  return [...classes].sort(byClass).map(c => ({ cls: c, size: c.size, going: rows.filter(r => r.class_id === c.id) }));
}

/** Các khối có trong trường: [5, 6, 7, ...] */
export const grades = () => [...new Set(session.classes.map(c => c.grade))].sort((a, b) => a - b);

/* ---------- tính như có phép ở điểm danh / giờ ăn (giống hàm home_covers trong 011_home_away.sql) ---------- */
export const HOME_REASON = 'Về nhà cuối tuần';

/** Buổi / bữa `slot` ngày `date` có nằm trong thời gian về nhà (chiều T6 → hết CN) không. kind: 'diem_danh' | 'gio_an' */
export function homeCovers(date, kind, slot) {
  const d = dowOf(date);
  if (d === 6 || d === 0) return true;
  if (d !== 5) return false;
  const list = (kind === 'diem_danh' ? session.settings.attendance_sessions : session.settings.meals) || [];
  const start = session.settings.home_visit_start?.[kind] || (kind === 'diem_danh' ? 'chieu' : 'toi');
  const i = list.findIndex(s => s.code === slot), j = list.findIndex(s => s.code === start);
  return i >= 0 && j >= 0 && i >= j;
}

/** Các lượt về nhà của học sinh trong danh sách, cho mọi cuối tuần chạm tới `dates`: [{weekend, ma_hs}] */
export async function homeRows(maList, dates) {
  const weekends = [...new Set(dates.filter(d => [5, 6, 0].includes(dowOf(d))).map(d => weekendOf(d)))];
  if (!maList.length || !weekends.length) return [];
  return q(sb.from('home_visits').select('weekend,ma_hs').in('weekend', weekends).in('ma_hs', maList));
}

/** Giờ bắt đầu buổi / bữa (ISO), theo settings.slot_start — giống hàm slot_start trong 012_gate.sql. */
const DEFAULT_START = { diem_danh: { sang: '06:00', chieu: '13:00', toi: '18:00' }, gio_an: { sang: '06:00', trua: '10:30', toi: '16:30' } };
export function slotStartIso(date, kind, slot) {
  const hhmm = session.settings.slot_start?.[kind]?.[slot] || DEFAULT_START[kind]?.[slot] || (kind === 'gio_an' ? '16:30' : '18:00');
  return new Date(date + 'T' + hhmm + ':00+07:00').toISOString();
}

/** Đã quét trở lại cổng trước giờ bắt đầu buổi / bữa đó chưa (lượt ra gần nhất trong cuối tuần). */
function returnedBefore(trips, ma, date, kind, slot) {
  const start = slotStartIso(date, kind, slot), from = new Date(addDays(weekendOf(date), -1) + 'T00:00:00+07:00').toISOString();
  const t = trips.filter(x => x.ma_hs === ma && x.out_at >= from && x.out_at < start).sort((a, b) => b.out_at.localeCompare(a.out_at))[0];
  return !!(t?.in_at && t.in_at < start);
}

/** { ma_hs: {home:true, reason} } của ngày `date`, buổi / bữa `slot`. trips: lượt ra cổng (để bỏ em đã trở lại). */
export function homeMapOn(rows, date, kind, slot, trips = []) {
  if (!homeCovers(date, kind, slot)) return {};
  const w = weekendOf(date), map = {};
  for (const r of rows) {
    if (r.weekend === w && !returnedBefore(trips, r.ma_hs, date, kind, slot)) map[r.ma_hs] = { ma_hs: r.ma_hs, home: true, reason: HOME_REASON };
  }
  return map;
}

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

/* ---------- tính như có phép ở điểm danh / giờ ăn (giống hàm is_home trong 014_home_by_gate.sql) ----------
 * Chỉ tick tên thì CHƯA tính về nhà. Học sinh được tính về nhà từ buổi / bữa lúc bảo vệ quét ra cổng
 * (lượt basis 'home') tới trước buổi / bữa lúc quét trở lại, chậm nhất hết Chủ nhật của cuối tuần đó. */
export const HOME_REASON = 'Về nhà cuối tuần';

const slotList = kind => (kind === 'diem_danh' ? session.settings.attendance_sessions : session.settings.meals) || [];

/** Giờ bắt đầu buổi / bữa (ISO), theo settings.slot_start — giống hàm slot_start trong 012_gate.sql. */
const DEFAULT_START = { diem_danh: { sang: '06:00', chieu: '13:00', toi: '18:00' }, gio_an: { sang: '06:00', trua: '10:30', toi: '16:30' } };
export function slotStartIso(date, kind, slot) {
  const hhmm = session.settings.slot_start?.[kind]?.[slot] || DEFAULT_START[kind]?.[slot] || (kind === 'gio_an' ? '16:30' : '18:00');
  return new Date(date + 'T' + hhmm + ':00+07:00').toISOString();
}

/** Giờ kết thúc = giờ bắt đầu buổi / bữa kế tiếp trong ngày; buổi cuối: hết ngày (giống slot_end). */
export function slotEndIso(date, kind, slot) {
  const list = slotList(kind), i = list.findIndex(s => s.code === slot);
  if (i >= 0 && i + 1 < list.length) return slotStartIso(date, kind, list[i + 1].code);
  return new Date(addDays(date, 1) + 'T00:00:00+07:00').toISOString();
}

/** Lượt quét về nhà còn có thể chạm tới các ngày `dates` của các học sinh: [{ma_hs, weekend, out_at, in_at}] */
export async function homeTrips(maList, dates) {
  if (!maList.length || !dates.length) return [];
  const sorted = [...dates].sort(), first = sorted[0], last = sorted[sorted.length - 1];
  return q(sb.from('gate_trips').select('ma_hs,weekend,out_at,in_at').eq('basis', 'home').in('ma_hs', maList)
    .gte('weekend', addDays(first, -1)).lt('out_at', new Date(addDays(last, 1) + 'T00:00:00+07:00').toISOString()));
}

/** { ma_hs: {home:true, reason} } của ngày `date`, buổi / bữa `slot`, theo các lượt quét về nhà. */
export function homeMapOn(trips, date, kind, slot) {
  // mốc giống home_cutoff: điểm danh — trước khi buổi kết thúc; giờ ăn — trước khi bữa bắt đầu
  const start = slotStartIso(date, kind, slot), end = kind === 'gio_an' ? start : slotEndIso(date, kind, slot), map = {};
  for (const t of trips) {
    if (date <= addDays(t.weekend, 1) && t.out_at < end && (!t.in_at || t.in_at > start)) {
      map[t.ma_hs] = { ma_hs: t.ma_hs, home: true, reason: HOME_REASON, out_at: t.out_at, in_at: t.in_at };
    }
  }
  return map;
}

/*
 * Giờ ăn theo lớp: quét vào/ra phòng ăn, cắt cơm, chốt bữa.
 * Database tự điền người ghi / người chốt (trigger) và chặn sửa ngày cũ, bữa đã chốt (RLS).
 * Đọc 1 bữa và mỗi lượt quét đều chỉ tốn 1 lần gọi (hàm meal_day, meal_act trong 004_rpc.sql).
 */
import { sb, q, rpc } from '../data/backend.js';
import { session, isPrincipal, guard, guardDay, guardPrincipal } from '../core/session.js';
import { todayVN, hm, minsOf, byName } from '../core/utils.js';

export const mealMinutes = g => minsOf((g.out_at ? Date.parse(g.out_at) : Date.now()) - Date.parse(g.in_at));
export const maxMinutes = () => session.settings.meal_max_minutes ?? 30;

export function mealStats(students, logs, leaves) {
  const max = maxMinutes();
  const st = { inside: 0, done: 0, skip: 0, pend: 0, over: 0, total: students.length };
  for (const s of students) {
    const g = logs[s.ma_hs];
    if (g?.in_at) {
      if (g.out_at) st.done++; else st.inside++;
      if (mealMinutes(g) >= max) st.over++;
    } else if (leaves[s.ma_hs] || g?.skipped) st.skip++;
    else st.pend++;
  }
  return st;
}

export async function getMeal(classId, date, meal) {
  guard('gio_an', classId, false);
  const d = await rpc('meal_day', { p_class: classId, p_date: date, p_meal: meal });
  const students = d.students.sort(byName);
  return {
    students, ms: d.session, logs: d.logs, leaves: d.leaves, closed: !!d.session?.closed, off: d.off,
    stats: mealStats(students, d.logs, d.leaves),
    locked: date !== todayVN() && !isPrincipal(),
  };
}

/** 1 thao tác giờ ăn cho 1 học sinh (database kiểm tra quyền / khoá ngày / bữa đã chốt). */
function act(classId, date, meal, ma, action, ignoreRecent = false) {
  guard('gio_an', classId, true);
  guardDay(date);
  return rpc('meal_act', { p_class: classId, p_date: date, p_meal: meal, p_ma: ma, p_action: action, p_ignore_recent: ignoreRecent });
}

const dur = r => minsOf(Date.parse(r.time) - Date.parse(r.in));

/**
 * Quét thẻ: lần 1 = vào, lần 2 = ra.
 * Trả về { dir:'in', time } | { dir:'out', time, dur } | { warn:'recent', in } | { warn:'done', in, out }.
 */
export async function scan(classId, date, meal, ma, { ignoreRecent = false } = {}) {
  const r = await act(classId, date, meal, ma, 'scan', ignoreRecent);
  if (r.warn === 'recent') return { warn: 'recent', in: hm(r.in) };
  if (r.warn === 'done') return { warn: 'done', in: hm(r.in), out: hm(r.out) };
  if (r.dir === 'out') return { dir: 'out', time: hm(r.time), dur: dur(r) };
  return { dir: 'in', time: hm(r.time) };
}

/** Cho ra không cần quét (học sinh quên thẻ). */
export async function markOut(classId, date, meal, ma) {
  const r = await act(classId, date, meal, ma, 'out');
  return r.time ? { time: hm(r.time), dur: dur(r) } : null;
}

export async function undoIn(classId, date, meal, ma) {
  await act(classId, date, meal, ma, 'undo');
}

export async function toggleSkip(classId, date, meal, ma) {
  await act(classId, date, meal, ma, 'skip');
}

/** Chốt bữa: lưu lên hệ thống cho nhà bếp & Ban Giám hiệu. */
export async function close(classId, date, meal) {
  guard('gio_an', classId, true);
  guardDay(date);
  const d = await getMeal(classId, date, meal);
  if (d.closed) throw new Error('Bữa này đã chốt rồi.');
  if (d.stats.inside) throw new Error('Còn ' + d.stats.inside + ' học sinh chưa quét ra. Bấm “Cho ra” nếu học sinh quên thẻ.');
  if (d.ms) await q(sb.from('meal_sessions').update({ closed: true }).eq('id', d.ms.id));
  else await q(sb.from('meal_sessions').insert({ class_id: classId, date, meal, closed: true }));
}

export async function reopen(classId, date, meal) {
  guard('gio_an', classId, true);
  guardDay(date);
  await q(sb.from('meal_sessions').update({ closed: false }).eq('class_id', classId).eq('date', date).eq('meal', meal));
}

/** Tổng hợp toàn trường 1 ngày (Hiệu trưởng) — tính trong database bằng hàm school_meals. */
export async function schoolMeals(date) {
  guardPrincipal();
  const rows = await rpc('school_meals', { p_date: date });
  return session.classes.map(cls => {
    const meals = {};
    for (const { code } of session.settings.meals) {
      const r = rows.find(x => x.class_id === cls.id && x.meal === code) || {};
      meals[code] = {
        closed: !!r.closed, started: !!r.started,
        stats: { inside: r.inside || 0, done: r.done || 0, skip: r.skip || 0, pend: r.pending || 0, total: r.total || 0 },
        off: r.off_reason ? { reason: r.off_reason } : null,
      };
    }
    return { cls, meals };
  });
}

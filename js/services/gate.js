/*
 * Ra / vào cổng (bảo vệ quét thẻ). Quét lần 1 = ra cổng, lần 2 = trở lại trường.
 * Mọi kiểm tra (quyền, danh sách về nhà / phiếu phép, thẻ cũ) nằm trong hàm gate_scan (012_gate.sql).
 */
import { sb, q, rpc, all } from '../data/backend.js';
import { QR_RE } from './cards.js';
import { addDays, hm, SDOW, dowOf, dateOf } from '../core/utils.js';


/** Nội dung quét được / mã nhập tay → { ma, version } (version null = nhập tay) hoặc null nếu không phải thẻ. */
export function readCode(text, manual = false) {
  const raw = String(text || '').trim();
  const m = QR_RE.exec(raw);
  if (m) return { ma: m[1], version: +m[2] };
  if (manual && /^[\w-]+$/.test(raw)) return { ma: raw, version: null };
  return null;
}

/** Quét 1 thẻ. Kết quả xem chú thích hàm gate_scan. */
export const scan = (ma, version, { reason = null, force = false } = {}) =>
  rpc('gate_scan', { p_ma: ma, p_version: version, p_reason: reason, p_force: force });

export const undo = id => rpc('gate_undo', { p_id: id });

/** { weekend, out: [...], back: [...], waiting: [...] } */
export const board = () => rpc('gate_board');

export const BASIS = { home: 'Về nhà cuối tuần', leave: 'Có phiếu phép' };
export const basisText = t => BASIS[t.basis] || 'Ngoài danh sách: ' + (t.reason || '');

/** 0h thứ sáu của cuối tuần `sat` (giờ VN) dạng ISO. */
export const weekendStartIso = sat => new Date(addDays(sat, -1) + 'T00:00:00+07:00').toISOString();

/**
 * Các lượt ra cổng trong cuối tuần `sat` (từ 0h T6 tới trước 0h T2), mới nhất trước.
 * maList: chỉ các học sinh này (null = mọi học sinh mình được xem).
 */
export async function weekendTrips(sat, maList = null) {
  if (maList && !maList.length) return [];
  return all(() => {
    let query = sb.from('gate_trips').select('id,ma_hs,class_id,out_at,out_by,in_at,in_by,basis,reason,students(full_name)')
      .gte('out_at', weekendStartIso(sat)).lt('out_at', weekendStartIso(addDays(sat, 3)))
      .order('out_at', { ascending: false }).order('id');
    if (maList) query = query.in('ma_hs', maList);
    return query;
  }).then(rows => rows.map(({ students, ...t }) => ({ ...t, full_name: students?.full_name || '' })));
}

const short = iso => hm(iso) + ' ' + SDOW[dowOf(dateOf(iso))];
/** "Ra cổng 14:05 T6 · trở lại 17:20 CN" */
export const tripText = t => !t ? '' : 'Ra cổng ' + short(t.out_at) + (t.in_at ? ' · trở lại ' + short(t.in_at) : ' · chưa trở lại');

/** { ma_hs: lượt mới nhất } */
export const latestBy = trips => { const m = {}; for (const t of trips) if (!m[t.ma_hs]) m[t.ma_hs] = t; return m; };

/** Lượt ra cổng gần đây của các học sinh (để tính ai đã trở lại khi xem bảng điểm danh nhiều ngày). */
export async function tripsSince(maList, fromIso) {
  if (!maList.length) return [];
  return q(sb.from('gate_trips').select('ma_hs,out_at,in_at').in('ma_hs', maList).gte('out_at', fromIso));
}

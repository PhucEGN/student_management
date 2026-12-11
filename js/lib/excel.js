/**
 * Xuất file Excel (.xlsx) ngay trong trình duyệt bằng SheetJS.
 *
 * Thư viện (~280 KB) chỉ được tải khi bấm "Tải Excel" lần đầu, nên giáo viên mở web không phải tải thêm.
 * Có mã kiểm tra toàn vẹn (SRI): nếu file trên CDN bị sửa, trình duyệt từ chối chạy.
 *
 *   await downloadXlsx('Vang-hoc-sinh.xlsx', [
 *     { name: 'Tổng hợp', title: ['Báo cáo vắng', 'Tháng 12/2026'], head: ['Lớp', 'Họ tên'], rows: [['5A1', 'An']] },
 *   ]);
 */
import { isMobile, saveFile } from './saveFile.js';

const SRC = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.mini.min.js';
const SRI = 'sha384-NG/W3xvO3ynQEcDQYIOcZTXRtwUs83cLv1FIl9PuqWPDuNhsMRF6wutlNLFwlb71';

let loading = null;
function loadLib() {
  if (globalThis.XLSX) return Promise.resolve(globalThis.XLSX);
  return loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    Object.assign(s, { src: SRC, integrity: SRI, crossOrigin: 'anonymous', async: true });
    s.onload = () => resolve(globalThis.XLSX);
    s.onerror = () => { loading = null; s.remove(); reject(new Error('Không tải được thư viện xuất Excel. Kiểm tra mạng rồi thử lại.')); };
    document.head.append(s);
  });
}

const SHEET_BAD = /[\\/?*[\]:]/g;
const width = v => String(v ?? '').split('\n').reduce((m, line) => Math.max(m, line.length), 0);

/** Dựng workbook từ mô tả các trang tính (dùng được cả khi test, không cần thư viện). */
export function buildAoa({ title = [], head, rows }) {
  const aoa = [];
  for (const line of [].concat(title)) aoa.push([line]);
  if (title.length) aoa.push([]);
  const headRow = aoa.length;
  aoa.push(head, ...rows);
  return { aoa, headRow };
}

export async function downloadXlsx(filename, sheets) {
  const XLSX = await loadLib();
  const wb = XLSX.utils.book_new();
  const used = new Set();
  for (const sh of sheets) {
    const { aoa, headRow } = buildAoa(sh);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // độ rộng cột theo nội dung (bỏ qua dòng tiêu đề trang), tối đa 60 ký tự
    ws['!cols'] = sh.head.map((h, i) => ({ wch: Math.min(60, Math.max(6, ...aoa.slice(headRow).map(r => width(r[i])))) + 2 }));
    if (sh.rows.length) {
      ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headRow, c: 0 }, e: { r: headRow + sh.rows.length, c: sh.head.length - 1 } }) };
    }
    let name = String(sh.name).replace(SHEET_BAD, ' ').slice(0, 31) || 'Trang';
    for (let i = 2; used.has(name.toLowerCase()); i++) name = name.slice(0, 28) + ' ' + i;
    used.add(name.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  if (isMobile()) {   // điện thoại: hộp Lưu / Chia sẻ / Tải về (tải thẳng bị chặn sau khi chờ tải thư viện)
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
    saveFile(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
  } else XLSX.writeFile(wb, filename, { compression: true });
}

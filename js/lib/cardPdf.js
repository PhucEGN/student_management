/**
 * Xuất thẻ học sinh ra file PDF (A4 dọc, 10 thẻ/trang, thẻ cỡ chuẩn 85,6 × 54 mm) để mang đi in.
 *
 * - jsPDF (~360 KB) chỉ tải khi bấm "Xuất PDF" lần đầu, có mã kiểm tra toàn vẹn (SRI) như SheetJS.
 * - Chữ dùng font Be Vietnam Pro (css/fonts, giấy phép OFL) nên hiện đúng dấu tiếng Việt.
 * - Mã QR vẽ bằng hình vuông vector: in ở cỡ nào cũng nét, file nhỏ.
 *
 *   await downloadCardsPdf('the-qr-lop-6A1.pdf', [
 *     { full_name: 'Nguyễn Văn An', class_name: '6A1', ma_hs: '123', card_version: 1, payload: 'NT|123|v1' },
 *   ], { school: 'TRƯỜNG NỘI TRÚ', year: '2026–2027' });
 */
const SRC = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
const SRI = 'sha384-en/ztfPSRkGfME4KIm05joYXynqzUgbsG5nMrj/xEFAHXkeZfO3yMK8QQ+mP7p1/';
const FONT_FILES = { normal: 'css/fonts/BeVietnamPro-Regular.ttf', bold: 'css/fonts/BeVietnamPro-Bold.ttf' };
const FONT = 'BeVietnamPro';

/* ---------- bố cục (mm) ---------- */
const PAGE_W = 210, PAGE_H = 297;
const CW = 85.6, CH = 54;                  // thẻ chuẩn CR80 (cỡ thẻ ATM)
const COLS = 2, ROWS = 5, GAP_X = 6, GAP_Y = 3;
const MX = (PAGE_W - COLS * CW - (COLS - 1) * GAP_X) / 2;
const MY = (PAGE_H - ROWS * CH - (ROWS - 1) * GAP_Y) / 2;
const HEAD = 10, FOOT = 8, PAD = 4, QR = 28, R = 3;   // QR 28 mm: chừa ~4 mm trắng quanh mã cho dễ quét
export const PER_PAGE = COLS * ROWS;

const NAVY = [15, 39, 68], ACCENT = [242, 179, 61], INK = [14, 23, 38], TEXT = [61, 74, 92], MUTE = [85, 98, 116], LINE = [184, 194, 207];

/* ---------- tải thư viện + font (1 lần) ---------- */
let libLoading = null;
function loadLib() {
  if (globalThis.jspdf) return Promise.resolve(globalThis.jspdf.jsPDF);
  return libLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    Object.assign(s, { src: SRC, integrity: SRI, crossOrigin: 'anonymous', async: true });
    s.onload = () => resolve(globalThis.jspdf.jsPDF);
    s.onerror = () => { libLoading = null; s.remove(); reject(new Error('Không tải được thư viện xuất PDF. Kiểm tra mạng rồi thử lại.')); };
    document.head.append(s);
  });
}

const toBase64 = buf => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

let fontLoading = null;
function loadFonts() {
  return fontLoading ||= Promise.all(Object.entries(FONT_FILES).map(async ([style, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Không tải được font chữ cho PDF.');
    return [style, toBase64(await res.arrayBuffer())];
  })).then(Object.fromEntries).catch(e => { fontLoading = null; throw e; });
}

/* ---------- vẽ ---------- */
/** Mã QR dạng ma trận ô (dùng thư viện qrcode-generator đã nạp ở index.html). */
function qrMatrix(qrcode, text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return { n, dark: (r, c) => q.isDark(r, c) };
}

function drawQr(doc, qrcode, text, x, y, size) {
  const { n, dark } = qrMatrix(qrcode, text);
  const cell = size / n;
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark(r, c)) continue;
      let end = c;
      while (end + 1 < n && dark(r, end + 1)) end++;     // gộp các ô đen liền nhau thành 1 hình chữ nhật
      // +0.02 mm để các ô chạm nhau, không lộ khe trắng khi phóng to
      doc.rect(x + c * cell, y + r * cell, (end - c + 1) * cell + 0.02, cell + 0.02, 'F');
      c = end;
    }
  }
}

/** Họ tên: thu nhỏ cỡ chữ cho vừa, quá dài thì xuống 2 dòng. Trả về các dòng + cỡ chữ. */
function fitName(doc, name, maxW) {
  doc.setFont(FONT, 'bold');
  for (let size = 10; size >= 8; size -= 0.5) {
    doc.setFontSize(size);
    if (doc.getTextWidth(name) <= maxW) return { lines: [name], size };
  }
  doc.setFontSize(9);
  return { lines: doc.splitTextToSize(name, maxW).slice(0, 2), size: 9 };
}

function drawCard(doc, qrcode, card, meta, x, y) {
  // nền + viền (đường viền cũng là đường cắt)
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.25);
  doc.roundedRect(x, y, CW, CH, R, R, 'FD');

  // dải đầu thẻ: bo 2 góc trên, vuông 2 góc dưới
  doc.setFillColor(...NAVY);
  doc.roundedRect(x, y, CW, HEAD, R, R, 'F');
  doc.rect(x, y + HEAD - R, CW, R, 'F');
  doc.setFont(FONT, 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...ACCENT);
  const tag = 'THẺ HỌC SINH';
  const tagW = doc.getTextWidth(tag);
  doc.text(tag, x + CW - PAD - tagW, y + 6.4);
  doc.setTextColor(255, 255, 255);
  const school = doc.splitTextToSize(meta.school, CW - 2 * PAD - tagW - 3)[0];
  doc.text(school, x + PAD, y + 6.4);

  // mã QR bên phải
  const qx = x + CW - PAD - QR, qy = y + HEAD + (CH - HEAD - FOOT - QR) / 2;
  drawQr(doc, qrcode, card.payload, qx, qy, QR);

  // thông tin bên trái
  const tx = x + PAD, maxW = qx - 3 - tx;
  const { lines, size } = fitName(doc, card.full_name.toUpperCase(), maxW);
  doc.setTextColor(...INK);
  let ty = y + HEAD + 7;
  for (const line of lines) { doc.text(line, tx, ty); ty += size * 0.42; }
  ty += 2.2;
  doc.setFont(FONT, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...TEXT);
  for (const line of ['Lớp ' + card.class_name, 'Mã HS: ' + card.ma_hs, 'Năm học ' + meta.year]) {
    doc.text(doc.splitTextToSize(line, maxW)[0], tx, ty);
    ty += 4.6;
  }

  // chân thẻ
  doc.setDrawColor(226, 231, 238);
  doc.line(x, y + CH - FOOT, x + CW, y + CH - FOOT);
  doc.setFontSize(7);
  doc.setTextColor(...MUTE);
  doc.text('Phiên bản thẻ v' + card.card_version, tx, y + CH - 3);
}

/**
 * Dựng tài liệu PDF (tách riêng để chạy thử được ngoài trình duyệt).
 * fonts = { normal: base64, bold: base64 }.
 */
export function buildCardsPdf(jsPDF, qrcode, fonts, cards, meta) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  for (const [style, data] of Object.entries(fonts)) {
    doc.addFileToVFS(FONT + '-' + style + '.ttf', data);
    doc.addFont(FONT + '-' + style + '.ttf', FONT, style);
  }
  doc.setProperties({ title: meta.title || 'Thẻ học sinh', creator: meta.school });
  const m = { school: String(meta.school || 'TRƯỜNG').normalize('NFC'), year: String(meta.year || '').normalize('NFC') };
  cards.forEach((card, i) => {
    const k = i % PER_PAGE;
    if (i && !k) doc.addPage();
    const col = k % COLS, row = Math.floor(k / COLS);
    const c = { ...card, full_name: String(card.full_name).normalize('NFC'), class_name: String(card.class_name).normalize('NFC') };
    drawCard(doc, qrcode, c, m, MX + col * (CW + GAP_X), MY + row * (CH + GAP_Y));
  });
  return doc;
}

/** Tạo và tải file PDF. */
export async function downloadCardsPdf(filename, cards, meta) {
  if (!cards.length) throw new Error('Không có học sinh nào để xuất thẻ.');
  if (!window.qrcode) throw new Error('Chưa tải được thư viện mã QR. Tải lại trang rồi thử lại.');
  const [jsPDF, fonts] = await Promise.all([loadLib(), loadFonts()]);
  await new Promise(r => setTimeout(r)); // để nút kịp hiện "đang xử lý" trước khi dựng file lớn
  buildCardsPdf(jsPDF, window.qrcode, fonts, cards, meta).save(filename);
}

/** Tên file an toàn: bỏ dấu, thay khoảng trắng bằng gạch nối. */
export const pdfName = (...parts) => parts.filter(Boolean).join('-')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + '.pdf';

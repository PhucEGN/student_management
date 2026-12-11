/**
 * Xuất thẻ học sinh ra file PDF (A4 dọc, 10 thẻ/trang, thẻ 8,6 × 5,4 cm) để mang đi in.
 *
 * Mẫu thẻ theo thẻ ra vào cổng của trường: dải xanh trên (logo + tên trường) và dưới
 * (tên + SĐT người quản lý học sinh của lớp, phiên bản thẻ), viền vàng cong, nền giữa là ảnh trường làm nhạt.
 *
 * - jsPDF (~360 KB) chỉ tải khi bấm "Xuất PDF" lần đầu, có mã kiểm tra toàn vẹn (SRI) như SheetJS.
 * - Chữ dùng font Be Vietnam Pro (css/fonts, giấy phép OFL) nên hiện đúng dấu tiếng Việt.
 * - Mã QR vẽ bằng hình vuông vector: in ở cỡ nào cũng nét, file nhỏ.
 *
 *   await downloadCardsPdf('the-qr-lop-6A1.pdf', [
 *     { full_name: 'Nguyễn Văn An', class_name: '6A1', ma_hs: '123', card_version: 1, payload: 'NT|123|v1',
 *       qlhs: 'Huỳnh Minh Chánh', qlhs_phone: '0939374545' },
 *   ], { school: 'Trường Văn hóa Công an Nhân dân III', year: '2026–2027' });
 */
import { isMobile, saveFile } from './saveFile.js';

const SRC = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
const SRI = 'sha384-en/ztfPSRkGfME4KIm05joYXynqzUgbsG5nMrj/xEFAHXkeZfO3yMK8QQ+mP7p1/';
const FONT_FILES = { normal: 'css/fonts/BeVietnamPro-Regular.ttf', bold: 'css/fonts/BeVietnamPro-Bold.ttf' };
const FONT = 'BeVietnamPro';
// Ảnh nền JPEG: khối SOF phải đứng trước bảng Huffman (DHT), jsPDF 2.5 đọc sai thứ tự ngược lại (file từ ffmpeg).
const IMAGES = { logo: 'css/img/logo-truong.png', bg: 'css/img/nen-the.jpg' };

/* ---------- bố cục (mm) ---------- */
const PAGE_W = 210, PAGE_H = 297;
const CW = 86, CH = 54, R = 3.18;          // thẻ 8,6 × 5,4 cm (cỡ thẻ CR80 của tiệm in), bo góc 3,18 mm
const COLS = 2, ROWS = 5, GAP_X = 6, GAP_Y = 3;
const MX = (PAGE_W - COLS * CW - (COLS - 1) * GAP_X) / 2;
const MY = (PAGE_H - ROWS * CH - (ROWS - 1) * GAP_Y) / 2;
const PAD = 4;
const HEAD_L = 14.2, HEAD_R = 11.6;        // dải xanh trên: mép dưới cong (dày bên trái, mỏng bên phải)
const FOOT_L = 45.8, FOOT_R = 44.2;        // dải xanh dưới: mép trên cong
const BOX = 27, QR = 22.5;                 // ô trắng chứa mã QR; mã 22,5 mm, chừa ~2,25 mm trắng mỗi bên
export const PER_PAGE = COLS * ROWS;

const BLUE = [24, 56, 142], BLUE_D = [16, 40, 108], GOLD = [246, 196, 26], RED = [206, 32, 39],
  SKY_T = [214, 230, 246], SKY_B = [246, 250, 254], INK = [20, 44, 110], LINE = [184, 194, 207];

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

/** Logo + ảnh nền (không tải được thì thẻ vẫn in, dùng huy hiệu vẽ sẵn + nền chuyển màu). */
let imgLoading = null;
function loadImages() {
  return imgLoading ||= Promise.all(Object.entries(IMAGES).map(async ([key, url]) => {
    try {
      const res = await fetch(url);
      return res.ok ? [key, new Uint8Array(await res.arrayBuffer())] : [key, null];
    } catch { return [key, null]; }
  })).then(e => Object.fromEntries(e.filter(([, v]) => v)));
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
  for (let size = 10; size >= 7.5; size -= 0.5) {
    doc.setFontSize(size);
    if (doc.getTextWidth(name) <= maxW) return { lines: [name], size };
  }
  doc.setFontSize(8.5);
  return { lines: doc.splitTextToSize(name, maxW).slice(0, 2), size: 8.5 };
}

/* Đường cong mép dải xanh: từ trái (y0) sang phải (y1), võng nhẹ như thẻ ra vào cổng. */
const curve = (doc, x, y0, y1) => doc.curveTo(x + CW * 0.35, y0 - 3.2, x + CW * 0.68, y1 + 2.2, x + CW, y1);

/** Huy hiệu ngôi sao vẽ sẵn, dùng khi không tải được logo. */
function drawBadge(doc, cx, cy, r) {
  doc.setFillColor(...GOLD); doc.circle(cx, cy, r, 'F');
  doc.setFillColor(...RED); doc.circle(cx, cy, r * 0.8, 'F');
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.25 : r * 0.62;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  doc.setFillColor(...GOLD);
  doc.lines(pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]), pts[0][0], pts[0][1], [1, 1], 'F', true);
}

function drawCard(doc, qrcode, card, meta, img, x, y) {
  // nền xanh toàn thẻ
  doc.setFillColor(...BLUE);
  doc.roundedRect(x, y, CW, CH, R, R, 'F');

  // nền giữa: ảnh trường đã làm nhạt (không có ảnh thì dùng nền chuyển màu)
  const top = y + Math.min(HEAD_L, HEAD_R) - 3.5, bot = y + Math.max(FOOT_L, FOOT_R) + 2.5;
  if (img.bg) doc.addImage(img.bg, 'JPEG', x, top, CW, bot - top, 'card-bg', 'FAST');
  else {
    const N = 40;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      doc.setFillColor(...SKY_T.map((c, k) => Math.round(c + (SKY_B[k] - c) * t)));
      doc.rect(x, top + (bot - top) * i / N, CW, (bot - top) / N + 0.4, 'F');
    }
  }
  // phủ lại dải xanh trên + dưới với mép cong
  doc.setFillColor(...BLUE);
  doc.moveTo(x, y + R); doc.lineTo(x, y + HEAD_L); curve(doc, x, y + HEAD_L, y + HEAD_R);
  doc.lineTo(x + CW, y + R); doc.close(); doc.fill();
  doc.moveTo(x, y + FOOT_L); curve(doc, x, y + FOOT_L, y + FOOT_R);
  doc.lineTo(x + CW, y + CH - R); doc.lineTo(x, y + CH - R); doc.close(); doc.fill();
  // viền vàng dọc 2 đường cong
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.9);
  doc.moveTo(x, y + HEAD_L); curve(doc, x, y + HEAD_L, y + HEAD_R); doc.stroke();
  doc.moveTo(x, y + FOOT_L); curve(doc, x, y + FOOT_L, y + FOOT_R); doc.stroke();

  // đầu thẻ: huy hiệu + tên trường (tối đa 2 dòng, căn giữa phần còn lại)
  const br = 5.1, bx = x + 3 + br, by = y + 6.4;
  if (img.logo) doc.addImage(img.logo, 'PNG', bx - br, by - br, 2 * br, 2 * br, 'card-logo', 'FAST');
  else drawBadge(doc, bx, by, br);
  doc.setFont(FONT, 'bold');
  doc.setTextColor(255, 255, 255);
  const hx0 = bx + br + 2, hx1 = x + CW - PAD, hw = hx1 - hx0, hc = (hx0 + hx1) / 2;
  let fs = 8.5, lines;
  for (; fs >= 6.5; fs -= 0.5) {
    doc.setFontSize(fs);
    lines = doc.splitTextToSize(meta.school.toUpperCase(), hw);
    if (lines.length <= 2) break;
  }
  lines = lines.slice(0, 2);
  const lh = fs * 0.42;
  let hy = by + 1.1 - (lines.length - 1) * lh / 2;
  for (const l of lines) { doc.text(l, hc, hy, { align: 'center' }); hy += lh; }

  // mã QR trong ô trắng bên phải
  const boxX = x + CW - PAD - BOX + 0.5, boxY = y + (HEAD_R + FOOT_R) / 2 - BOX / 2 + 1.2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.5);
  doc.roundedRect(boxX, boxY, BOX, BOX, 1.6, 1.6, 'FD');
  drawQr(doc, qrcode, card.payload, boxX + (BOX - QR) / 2, boxY + (BOX - QR) / 2, QR);

  // thông tin bên trái
  const tx = x + PAD, maxW = boxX - 2.5 - tx;
  doc.setFont(FONT, 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...RED);
  let ty = y + HEAD_L + 5.4;
  doc.text('THẺ HỌC SINH', tx, ty);
  ty += 4.6;
  doc.setFont(FONT, 'normal'); doc.setFontSize(6.5); doc.setTextColor(...INK);
  doc.text('HỌ VÀ TÊN', tx, ty);
  const { lines: nl, size } = fitName(doc, card.full_name.toUpperCase(), maxW);
  const two = nl.length > 1;                 // tên 2 dòng: xếp sát hơn để không chạm dải xanh dưới
  ty += two ? 4.2 : 4.7;
  doc.setFont(FONT, 'bold');
  doc.setFontSize(size);
  doc.setTextColor(...BLUE_D);
  for (const l of nl) { doc.text(l, tx, ty); ty += size * (two ? 0.38 : 0.4); }
  ty += two ? 0.6 : 1.5;
  const rows = [['LỚP: ', card.class_name], ['MÃ HS: ', card.ma_hs], ['NĂM HỌC: ', meta.year]];
  const step = two ? 3.1 : 3.6;
  doc.setFontSize(7.5);
  for (const [k, v] of rows) {
    doc.setFont(FONT, 'normal'); doc.setTextColor(...INK);
    doc.text(k, tx, ty);
    const kw = doc.getTextWidth(k);
    doc.setFont(FONT, 'bold'); doc.setTextColor(...BLUE_D);
    doc.text(doc.splitTextToSize(String(v), maxW - kw)[0], tx + kw, ty);
    ty += step;
  }

  // đường cắt: viền xám mảnh quanh thẻ (vẽ sau cùng để không bị nền che)
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.2);
  doc.roundedRect(x, y, CW, CH, R, R, 'S');

  // chân thẻ: "QLHS: HỌ TÊN - SĐT: ..." (chữ trắng, thu nhỏ cho vừa) + phiên bản thẻ ở góc phải
  const ly = y + 50.9;
  doc.setFont(FONT, 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  const ver = 'v' + card.card_version;
  doc.text(ver, x + CW - PAD, ly, { align: 'right' });
  const line = card.qlhs ? 'QLHS: ' + card.qlhs.toUpperCase() + (card.qlhs_phone ? ' - SĐT: ' + card.qlhs_phone : '') : '';
  if (line) {
    const room = CW - 2 * PAD - doc.getTextWidth(ver) - 3;
    let fz = 7.5;
    while (fz > 5.5 && doc.getTextWidth(line) > room) doc.setFontSize(fz -= 0.25);
    doc.text(doc.splitTextToSize(line, room)[0], x + PAD, ly);
  }
}

/**
 * Dựng tài liệu PDF (tách riêng để chạy thử được ngoài trình duyệt).
 * fonts = { normal: base64, bold: base64 }; img = { logo: PNG, bg: JPEG } (byte), có thể bỏ trống.
 */
export function buildCardsPdf(jsPDF, qrcode, fonts, cards, meta, img = {}) {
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
    drawCard(doc, qrcode, c, m, img, MX + col * (CW + GAP_X), MY + row * (CH + GAP_Y));
  });
  return doc;
}

/** Tạo và tải file PDF. */
export async function downloadCardsPdf(filename, cards, meta) {
  if (!cards.length) throw new Error('Không có học sinh nào để xuất thẻ.');
  if (!window.qrcode) throw new Error('Chưa tải được thư viện mã QR. Tải lại trang rồi thử lại.');
  const [jsPDF, fonts, img] = await Promise.all([loadLib(), loadFonts(), loadImages()]);
  await new Promise(r => setTimeout(r)); // để nút kịp hiện "đang xử lý" trước khi dựng file lớn
  const doc = buildCardsPdf(jsPDF, window.qrcode, fonts, cards, meta, img);
  if (isMobile()) saveFile(doc.output('blob'), filename);   // điện thoại: hộp Lưu / Chia sẻ / Tải về
  else doc.save(filename);
}

/** Tên file an toàn: bỏ dấu, thay khoảng trắng bằng gạch nối. */
export const pdfName = (...parts) => parts.filter(Boolean).join('-')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + '.pdf';

/* Vẽ mã QR dạng SVG (thư viện qrcode-generator nạp ở index.html). */
export function qrSvg(text) {
  if (!window.qrcode) return '<svg viewBox="0 0 10 10"><text x="5" y="6" font-size="2" text-anchor="middle">QR</text></svg>';
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

/* Xử lý ảnh: đọc mã QR từ ảnh chụp, thu nhỏ ảnh bằng chứng trước khi lưu. */

export function loadImage(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); ok(im); };
    im.onerror = e => { URL.revokeObjectURL(url); fail(e); };
    im.src = url;
  });
}

/** Đọc mã QR từ 1 file ảnh. Trả về chuỗi hoặc null. */
export async function decodeQrFromFile(file) {
  const im = await loadImage(file);
  if ('BarcodeDetector' in window) {
    try {
      const r = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(im);
      if (r[0]) return r[0].rawValue;
    } catch { /* dùng jsQR bên dưới */ }
  }
  if (!window.jsQR) return null;
  for (const max of [1200, 700, 1800]) {
    const sc = Math.min(1, max / Math.max(im.width, im.height));
    const w = Math.round(im.width * sc), h = Math.round(im.height * sc);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.drawImage(im, 0, 0, w, h);
    const res = window.jsQR(x.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
    if (res) return res.data;
  }
  return null;
}

/** Thu nhỏ ảnh (cạnh dài tối đa `max` px), trả về data URL JPEG (~30–60 KB). */
export async function shrinkImage(file, max = 480, quality = 0.7) {
  const im = await loadImage(file);
  const sc = Math.min(1, max / Math.max(im.width, im.height));
  const c = document.createElement('canvas');
  c.width = Math.round(im.width * sc);
  c.height = Math.round(im.height * sc);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

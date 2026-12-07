/**
 * Khung quét thẻ bằng camera, phủ toàn màn hình, quét liên tục.
 * Nằm ngoài #app nên không bị mất khi trang phía sau vẽ lại sau mỗi lượt quét.
 *
 * openScanner({ title, onCode }) — onCode(text) trả về kết quả { tone, title, msg, student?, ... }
 * để hiện ngay trong khung.
 */
import { esc } from '../core/utils.js';
import { scanResult } from './ui.js';

const SAME_CODE_COOLDOWN = 3000; // ms: bỏ qua cùng một mã quét lặp lại
const FRAME_INTERVAL = 200;      // ms giữa 2 lần đọc khung hình

let S = null;

export function openScanner({ title, onCode, hint = 'Đưa mã QR trên thẻ vào giữa khung.' }) {
  closeScanner();
  const el = document.createElement('div');
  el.className = 'scanner';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', title);
  el.innerHTML =
    '<div class="scanner-top"><div><b>' + esc(title) + '</b><div class="scanner-count" id="scanCount"></div></div>' +
    '<button type="button" data-scanner-close>Đóng</button></div>' +
    '<div class="scanner-view"><video playsinline muted></video><div class="scanner-frame" aria-hidden="true"></div></div>' +
    '<div class="scanner-result" aria-live="polite"><p class="sub">' + esc(hint) + '</p></div>';
  document.body.appendChild(el);
  el.querySelector('[data-scanner-close]').addEventListener('click', closeScanner);
  S = { el, stream: null, timer: 0, last: '', lastAt: 0, busy: false, onCode, count: 0, detector: null, canvas: document.createElement('canvas') };
  document.addEventListener('keydown', onKey);
  start(S);
}

export function closeScanner() {
  if (!S) return;
  clearTimeout(S.timer);
  S.stream?.getTracks().forEach(t => t.stop());
  S.el.remove();
  S = null;
  document.removeEventListener('keydown', onKey);
}

export const scannerOpen = () => !!S;

function onKey(e) { if (e.key === 'Escape') closeScanner(); }

function show(r) {
  if (!S) return;
  S.el.querySelector('.scanner-result').innerHTML = scanResult(r);
}

async function start(s) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return show({ tone: 'b', title: 'Không mở được camera', msg: 'Trình duyệt không hỗ trợ camera. Dùng “Chụp ảnh mã QR” hoặc nhập mã HS.' });
  }
  try {
    s.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch {
    return show({ tone: 'b', title: 'Không mở được camera', msg: 'Hãy cho phép web dùng camera, hoặc dùng “Chụp ảnh mã QR” / nhập mã HS.' });
  }
  if (S !== s) { s.stream.getTracks().forEach(t => t.stop()); return; }
  const v = s.el.querySelector('video');
  v.srcObject = s.stream;
  await v.play().catch(() => {});
  if ('BarcodeDetector' in window) {
    try { s.detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { s.detector = null; }
  }
  loop(s);
}

function loop(s) {
  s.timer = setTimeout(async () => {
    if (S !== s) return;
    await tick(s);
    loop(s);
  }, FRAME_INTERVAL);
}

async function readFrame(s, v) {
  if (s.detector) {
    const r = await s.detector.detect(v);
    return r[0]?.rawValue || null;
  }
  if (!window.jsQR) return null;
  const sc = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.round(v.videoWidth * sc), h = Math.round(v.videoHeight * sc);
  s.canvas.width = w; s.canvas.height = h;
  const x = s.canvas.getContext('2d', { willReadFrequently: true });
  x.drawImage(v, 0, 0, w, h);
  return window.jsQR(x.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
}

async function tick(s) {
  const v = s.el.querySelector('video');
  if (s.busy || v.readyState < 2 || !v.videoWidth) return;
  let text = null;
  try { text = await readFrame(s, v); } catch { text = null; }
  if (!text) return;
  const now = Date.now();
  if (text === s.last && now - s.lastAt < SAME_CODE_COOLDOWN) return;
  s.last = text; s.lastAt = now; s.busy = true;
  try {
    const r = await s.onCode(text);
    if (S !== s) return;
    show(r);
    if (r && (r.tone === 'ok' || r.tone === 'n')) {
      s.count++;
      s.el.querySelector('#scanCount').textContent = 'Đã quét ' + s.count + ' lượt';
      navigator.vibrate?.(60);
    }
  } catch (e) {
    show({ tone: 'b', title: 'Có lỗi', msg: e.message });
  } finally {
    s.busy = false;
  }
}

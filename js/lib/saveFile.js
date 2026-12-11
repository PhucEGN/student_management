/**
 * Lưu file tạo ngay trong trình duyệt (PDF thẻ, Excel) trên ĐIỆN THOẠI.
 *
 * Máy tính: tải thẳng như cũ. Điện thoại: file chỉ dựng xong sau khi chờ tải thư viện, lúc đó trình duyệt
 * không còn coi là "người dùng vừa bấm" nên chặn tải / chia sẻ (iPhone còn chặn cách tải của jsPDF).
 * Vì vậy hiện 1 hộp nhỏ để người dùng bấm thêm 1 lần:
 *   - "Lưu / Chia sẻ" (Web Share): iPhone có "Lưu vào Tệp", Android có Drive/Tải xuống, gửi qua Zalo…
 *   - "Tải về máy": link tải file thường.
 * Trình duyệt bên trong ứng dụng (Zalo, Facebook…) thường không tải được file: hộp nhắc mở bằng Safari/Chrome.
 */
import { esc } from '../core/utils.js';
import { banner } from '../components/ui.js';

const ua = () => (typeof navigator !== 'undefined' && navigator.userAgent) || '';

export const isMobile = () => typeof document !== 'undefined' &&
  (/Android|iPhone|iPad|iPod/i.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1));

const IN_APP = [[/Zalo/i, 'Zalo'], [/FBAN|FBAV|FB_IAB|FBIOS/, 'Facebook'], [/Messenger/i, 'Messenger'],
  [/Instagram/, 'Instagram'], [/\bLine\//, 'LINE'], [/MicroMessenger/, 'WeChat'], [/TikTok|musical_ly|BytedanceWebview/i, 'TikTok']];
/** Tên ứng dụng nếu đang mở web trong trình duyệt của ứng dụng đó, không thì ''. */
export const inAppName = () => (IN_APP.find(([re]) => re.test(ua())) || [])[1] || (/; wv\)/.test(ua()) ? 'ứng dụng' : '');

const sizeText = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';

/** Hiện hộp "File đã sẵn sàng" với nút Lưu / Chia sẻ và Tải về. Không chờ người dùng bấm. */
export function saveFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const url = URL.createObjectURL(blob);
  let canShare = false;
  try { canShare = !!navigator.canShare?.({ files: [file] }); } catch { /* trình duyệt cũ */ }
  const app = inAppName();

  document.querySelector('dialog.savedlg')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'savedlg';
  dlg.innerHTML = '<div class="savedlg-in"><h3>File đã sẵn sàng</h3>' +
    '<p class="sub">' + esc(filename) + ' · ' + sizeText(blob.size) + '</p>' +
    (app ? banner('w', 'Đang mở trong trình duyệt của ' + app + ' nên có thể không tải được file.',
      'Bấm nút ··· ở góc trên → "Mở bằng trình duyệt" (Safari / Chrome), đăng nhập rồi xuất lại.') : '') +
    (canShare ? '<button class="btn" type="button" data-k="share">Lưu / Chia sẻ</button>' : '') +
    '<a class="btn' + (canShare ? ' ghost' : '') + '" data-k="dl" href="' + url + '" download="' + esc(filename) + '">Tải về máy</a>' +
    '<button class="btn ghost" type="button" data-k="close">Đóng</button></div>';

  const close = () => dlg.open && dlg.close();
  dlg.addEventListener('close', () => { dlg.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); });
  dlg.addEventListener('click', e => {
    if (e.target === dlg) return close();                       // bấm ra ngoài hộp
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'close') close();
    else if (k === 'dl') setTimeout(close, 400);                 // để link kịp tải rồi mới đóng
    else if (k === 'share') {
      navigator.share({ files: [file], title: filename }).then(close).catch(err => {
        // AbortError = người dùng tự huỷ bảng chia sẻ: giữ hộp để chọn lại
        if (err?.name !== 'AbortError') dlg.querySelector('[data-k="share"]').textContent = 'Không chia sẻ được, dùng "Tải về máy"';
      });
    }
  });
  document.body.append(dlg);
  dlg.showModal();
}

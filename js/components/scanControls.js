/*
 * Bộ điều khiển quét thẻ dùng chung (điểm danh, giờ ăn, vi phạm):
 * mở camera quét liên tục · chụp ảnh mã QR · nhập tay mã HS.
 * Các sự kiện phát ra theo tiền tố `p`:
 *   data-act="<p>-camera",  data-change="<p>-photo",  form id="<p>-manual" (ô nhập id="<p>-code")
 */
import { ic } from '../core/icons.js';

export function scanControls(p, { manualLabel = 'Hoặc nhập mã HS' } = {}) {
  return '<button class="btn big" type="button" data-act="' + p + '-camera">' + ic('scan', 24) + 'Mở camera quét thẻ</button>' +
    '<div class="row">' +
      '<label class="btn ghost" for="' + p + '-photo" style="cursor:pointer">' + ic('cam') + 'Chụp ảnh mã QR</label>' +
      '<input id="' + p + '-photo" type="file" accept="image/*" capture="environment" hidden data-change="' + p + '-photo">' +    '</div>' +
    '<form id="' + p + '-manual" class="row" autocomplete="off">' +
      '<label class="f" style="flex:1 1 160px">' + manualLabel +
        '<input type="text" id="' + p + '-code" inputmode="numeric" placeholder="VD: 90012"></label>' +
      '<button class="btn ghost none" type="submit" style="align-self:flex-end">Xác nhận</button>' +
    '</form>';
}

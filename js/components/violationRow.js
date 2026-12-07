/* 1 dòng biên bản vi phạm (dùng ở trang giáo viên và trang Hiệu trưởng). */
import { ddmm, hm, esc } from '../core/utils.js';
import { li, avatar } from './ui.js';

export function violationRow(v, { showClass = false, canDelete = false } = {}) {
  const lead = v.photo ? '<img class="thumb sm" src="' + esc(v.photo) + '" alt="Ảnh bằng chứng">' : avatar(v.student_name);
  return li({
    name: v.student_name + (showClass ? ' · ' + v.class_name : ''),
    sub: v.type_name + (v.note ? ' · ' + v.note : '') + ' · ' + ddmm(v.date) + ' ' + hm(v.occurred_at) + (v.recorder_name ? ' · ' + v.recorder_name : ''),
    lead,
    right: canDelete ? '<button class="x" data-act="del-vio" data-id="' + esc(v.id) + '" aria-label="Xoá biên bản">✕</button>' : '',
  });
}

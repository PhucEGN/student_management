/*
 * Các trang của chế độ GIÁO VIÊN (GVCN + Cán bộ quản lý), theo thứ tự trên menu.
 * Trang có `area` chỉ hiện khi người dùng được phân công lĩnh vực đó ở lớp đang chọn.
 * Thêm trang mới: tạo file view rồi thêm vào mảng này.
 */
import dashboard from './dashboard.js';
import attendance from './attendance.js';
import meals from './meals.js';
import leaves from './leaves.js';
import violations from './violations.js';
import cards from './cards.js';
import homeVisits from './homeVisits.js';

export const TEACHER_VIEWS = [dashboard, attendance, meals, leaves, violations, homeVisits, cards];

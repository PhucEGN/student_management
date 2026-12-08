/*
 * Các trang của chế độ HIỆU TRƯỞNG, theo thứ tự trên menu.
 * Còn lại của bước 5: trang Cấu hình (buổi, bữa, ngưỡng phép...).
 */
import dashboard from './dashboard.js';
import leaves from './leaves.js';
import violations from './violations.js';
import reports from './reports.js';
import students from './students.js';
import cards from './cards.js';
import assignments from './assignments.js';
import monitors from './monitors.js';
import accounts from './accounts.js';
import violationTypes from './violationTypes.js';
import calendar from './calendar.js';
import audit from './audit.js';
import homeVisits from './homeVisits.js';
import guardGate from '../guard/gate.js';

const gate = { ...guardGate }; // dùng chung trang của bảo vệ (bản sao để gắn nhóm menu riêng)

/*
 * Menu chia nhóm (tiêu đề nhỏ trên thanh bên). 4 trang đầu nằm trên thanh tab điện thoại, còn lại ở nút "Thêm".
 * Thêm trang mới: đặt vào đúng nhóm.
 */
const GROUPS = [
  ['', [dashboard]],
  ['Theo dõi', [leaves, violations, reports, homeVisits, gate]],
  ['Học sinh', [students, cards, monitors]],
  ['Quản trị', [assignments, accounts, violationTypes, calendar, audit]],
];

export const ADMIN_VIEWS = GROUPS.flatMap(([group, views]) => views.map(v => Object.assign(v, { group })));

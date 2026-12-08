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

export const ADMIN_VIEWS = [dashboard, leaves, violations, reports, students, cards, assignments, monitors, accounts, violationTypes, calendar, audit];

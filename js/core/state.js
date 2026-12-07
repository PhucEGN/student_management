/* Trạng thái giao diện dùng chung giữa các trang (lớp đang chọn, ô cần focus lại...). */
import { session } from './session.js';
import { hourVN } from './utils.js';

const KEY = 'qlhs-ui-class';

export const state = {
  classId: localStorage.getItem(KEY) || null,
  refocus: null, // id ô nhập cần focus lại sau khi vẽ lại trang
};

export function setClassId(id) {
  state.classId = id;
  if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY);
}

/** Đảm bảo lớp đang chọn nằm trong danh sách lớp được phân công. */
export function ensureClass() {
  if (!session.classes.some(c => c.id === state.classId)) setClassId(session.classes[0]?.id || null);
}

export const currentClass = () => session.classes.find(c => c.id === state.classId) || null;

/** Buổi / bữa mặc định theo giờ hiện tại. */
export const defaultSession = () => { const h = hourVN(); return h < 12 ? 'sang' : h < 18 ? 'chieu' : 'toi'; };
export const defaultMeal = () => { const h = hourVN(); return h < 10 ? 'sang' : h < 15 ? 'trua' : 'toi'; };

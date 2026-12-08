/* Phân công: GVCN từng lớp + quyền người × lớp × lĩnh vực (Hiệu trưởng). */
import { esc } from '../../core/utils.js';
import { AREAS } from '../../core/session.js';
import { listClassesDetailed, setHomeroom } from '../../services/classes.js';
import { listStaff, listAssignments, setAssignment, STAFF_TYPE, LEVELS } from '../../services/staff.js';
import { pageHead, options, chip } from '../../components/ui.js';

let staffId = null;
const LEVEL_OPTS = [{ code: '', name: '—' }, ...Object.entries(LEVELS).map(([code, name]) => ({ code, name }))];

export default {
  id: 'phan-cong', title: 'Phân công', icon: 'assign',

  async render() {
    const [classes, staffAll] = await Promise.all([listClassesDetailed(), listStaff()]);
    const staff = staffAll.filter(s => s.role !== 'principal' && !['lop_truong', 'bao_ve'].includes(s.staff_type)); // lớp trưởng, bảo vệ: không phân công lớp
    const teachers = staff.filter(s => s.staff_type === 'giao_vien' && s.active);
    if (!staff.some(s => s.id === staffId)) staffId = staff[0]?.id || null;
    const asg = staffId ? await listAssignments(staffId) : [];
    const level = (c, a) => asg.find(x => x.class_id === c && x.area_code === a)?.level || '';
    const who = staff.find(s => s.id === staffId);

    const gvcnTable = '<section class="card full"><h2>Lớp và GVCN</h2>' +
      '<p class="sub">Đổi GVCN sẽ chuyển toàn bộ quyền của GVCN cũ ở lớp đó sang GVCN mới.</p>' +
      '<div class="scroll"><table class="data"><thead><tr><th>Lớp</th><th>Sĩ số</th><th>GVCN</th></tr></thead><tbody>' +
      classes.map(c => '<tr><td><b>' + esc(c.name) + '</b></td><td>' + c.size + '</td><td>' +
        '<select class="sm" data-search data-change="set-gvcn" data-class="' + esc(c.id) + '" aria-label="GVCN lớp ' + esc(c.name) + '"><option value="">— Chưa có —</option>' +
        options(teachers, c.homeroom_staff_id, s => s.id, s => s.full_name) + '</select></td></tr>').join('') +
      '</tbody></table></div></section>';

    const areaCodes = Object.keys(AREAS);
    const matrix = '<section class="card full"><h2>Phân công theo người</h2>' +
      '<div class="row"><label class="f" style="flex:0 1 360px">Cán bộ / giáo viên<select data-search data-change="pick-staff">' +
        options(staff, staffId, s => s.id, s => s.full_name + ' · ' + STAFF_TYPE[s.staff_type]) + '</select></label>' +
        (who && !who.user_id ? chip('Chưa có tài khoản đăng nhập', 'w') : '') + '</div>' +
      '<p class="sub"><b>Xem</b>: chỉ xem dữ liệu. <b>Sửa</b>: được thao tác (quét, ghi, gửi báo cáo). Thay đổi có hiệu lực ở lần tải trang tiếp theo của người đó.</p>' +
      (who ? '<div class="scroll"><table class="data"><thead><tr><th>Lớp</th>' + areaCodes.map(a => '<th>' + esc(AREAS[a]) + '</th>').join('') + '</tr></thead><tbody>' +
        classes.map(c => '<tr><td><b>' + esc(c.name) + '</b>' + (c.homeroom_staff_id === who.id ? ' ' + chip('GVCN', 'n') : '') + '</td>' +
          areaCodes.map(a => '<td><select class="sm" data-change="set-asg" data-class="' + esc(c.id) + '" data-area="' + a + '" aria-label="' + esc(AREAS[a] + ' lớp ' + c.name) + '">' +
            options(LEVEL_OPTS, level(c.id, a), o => o.code) + '</select></td>').join('') + '</tr>').join('') +
        '</tbody></table></div>' : '') + '</section>';

    return pageHead('Ai được làm gì ở lớp nào', 'Phân công') + '<div class="grid">' + gvcnTable + matrix + '</div>';
  },

  change: {
    'pick-staff'(el, ctx) { staffId = el.value; ctx.refresh(); },

    async 'set-gvcn'(el, ctx) {
      const opt = el.selectedOptions[0];
      if (!confirm('Đặt ' + opt.textContent + ' làm GVCN lớp này?')) return ctx.refresh();
      await setHomeroom(el.dataset.class, el.value || null);
      ctx.toast('Đã cập nhật GVCN');
      ctx.refresh();
    },

    async 'set-asg'(el, ctx) {
      await setAssignment(staffId, el.dataset.class, el.dataset.area, el.value);
      ctx.toast(el.value ? 'Đã cấp quyền ' + LEVELS[el.value].toLowerCase() : 'Đã bỏ phân công');
    },
  },
};

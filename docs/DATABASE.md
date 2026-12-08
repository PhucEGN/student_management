# Thiết kế cơ sở dữ liệu (Supabase / Postgres)

Cập nhật: 05/12/2026 · Đi kèm [SPEC.md](SPEC.md)

## 1. Nguyên tắc

1. **Tách 4 nhóm dữ liệu**, mỗi nhóm thay đổi độc lập:
   - **Con người**: ai được đăng nhập (`staff`)
   - **Đối tượng quản lý**: học sinh, lớp, năm học
   - **Quyền**: ai làm gì ở lớp nào (`assignments`)
   - **Dữ liệu hoạt động**: điểm danh, phép, giờ ăn, vi phạm
2. **Quyền là dữ liệu, không phải code.** Đổi phân công chỉ là thêm hoặc xoá dòng trong `assignments`, không phải sửa hay deploy lại web.
3. **Mọi kiểm tra quyền dồn về một hàm** `can(area, class_id)`. Mọi policy RLS đều gọi hàm này. Đổi luật phân quyền thì chỉ sửa một chỗ.
4. **Danh mục và quy tắc nằm trong bảng.** Lĩnh vực, loại lỗi, buổi, bữa, ngưỡng 3 ngày, giới hạn 30 phút đều do Hiệu trưởng sửa trên web, không sửa code.
5. **Dữ liệu hoạt động lưu lại lớp tại thời điểm ghi** (`class_id`). Học sinh chuyển lớp hay lên năm mới, lịch sử vẫn đúng.
6. **Không xoá cứng** học sinh, cán bộ, loại lỗi: dùng `status`/`active`. Mọi lần sửa dữ liệu ngày cũ đều ghi vào `audit_log`.
7. **Báo cáo không lưu thành bảng riêng.** Báo cáo là view tính từ dữ liệu gốc, nên không bao giờ lệch số liệu.

## 2. Sơ đồ quan hệ

```
                 auth.users (Supabase Auth: email + mật khẩu)
                      │ 1–1 (có thể chưa có tài khoản)
                      ▼
 areas ──────►  assignments  ◄────── staff
(lĩnh vực)     (người×lớp×lĩnh vực)  (GVCN, cán bộ QL, HT)
                      │
                      ▼
 school_years ──► classes ◄── enrollments ──► students
                      │        (HS thuộc lớp nào, năm nào)
                      │
     ┌────────────────┼──────────────────┬───────────────┐
     ▼                ▼                  ▼               ▼
attendance_sessions  meal_sessions   leave_requests   violations ──► violation_types
     │                │
     ▼                ▼
attendance_records   meal_logs

 settings · calendar_off · audit_log   (cấu hình, lịch nghỉ, nhật ký)
```

## 3. Các bảng

### 3.1 Con người và quyền

**`staff`**: hồ sơ cán bộ, giáo viên. Tách riêng khỏi tài khoản đăng nhập.

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | uuid PK | |
| user_id | uuid, unique, nullable → auth.users | null = chưa có tài khoản |
| full_name | text | |
| email | text unique | email demo `@demo.local` cho đến khi có email thật |
| phone, cccd | text | chỉ Hiệu trưởng xem được |
| staff_type | `giao_vien` / `can_bo_quan_ly` / `lop_truong` | `lop_truong` = tài khoản học sinh, chỉ điểm danh (009) |
| ma_hs | text unique → students, nullable | chỉ dùng cho lớp trưởng: học sinh nào. Lớp = lớp em đó đang học |
| role | `principal` / `teacher` | quyết định web mở chế độ nào |
| position | text | chức vụ lấy từ file Excel (thông tin, không dùng để phân quyền) |
| active | bool | khoá tài khoản thì đặt false |
| must_change_password | bool | true cho đến lần đổi mật khẩu đầu |

**`areas`**: danh mục lĩnh vực.

| code (PK) | name | Mặc định giao cho |
|---|---|---|
| diem_danh | Điểm danh | GVCN |
| phieu_phep | Phiếu phép | GVCN |
| the_qr | Thẻ QR | GVCN |
| gio_an | Giờ ăn | Cán bộ quản lý |
| vi_pham | Vi phạm | Cán bộ quản lý |
| ve_nha | Về nhà cuối tuần | Cán bộ quản lý (sửa), GVCN (xem) — thêm ở `010_home_visits.sql` |

**`assignments`**: bảng phân quyền, trái tim của hệ thống.

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | uuid PK | |
| staff_id | → staff | |
| class_id | → classes | lớp thuộc năm học nào thì phân công thuộc năm đó |
| area_code | → areas | |
| level | `edit` / `view` | `view` = chỉ xem (ví dụ GVCN xem vi phạm lớp mình) |
| created_by, created_at | | |
| | unique (staff_id, class_id, area_code) | |

### 3.2 Đối tượng quản lý

**`school_years`**: id, name (`2026-2027`), start_date, end_date, is_current.

**`classes`**: id, school_year_id, name (`6A1`), grade (6), level (`tieu_hoc`/`thcs`/`thpt`), homeroom_staff_id → staff (GVCN, dùng để hiển thị), unique (school_year_id, name).

**`students`**: thông tin cố định của học sinh, không đổi qua các năm.

| Cột | Kiểu | Ghi chú |
|---|---|---|
| ma_hs | text PK | để dạng text, phòng trường hợp mã có số 0 ở đầu |
| full_name, gender, ethnicity | text | dân tộc đã chuẩn hoá khi nhập |
| card_version | int, mặc định 1 | tăng lên khi báo mất thẻ |
| status | `dang_hoc` / `da_nghi` / `chuyen_truong` | |

Không lưu số định danh học sinh (quyết định 2026-12-06): app không cần, dữ liệu gốc đã có trên CSDL ngành, bớt rủi ro lộ dữ liệu trẻ vị thành niên.

**`enrollments`**: học sinh học lớp nào trong năm nào.

| Cột | Ghi chú |
|---|---|
| ma_hs → students, class_id → classes, school_year_id | unique (ma_hs, school_year_id) |

Lý do tách bảng này: sang năm mới chỉ cần thêm dòng `enrollments` mới, không phải sửa bảng học sinh, và lịch sử các năm vẫn còn nguyên.

### 3.3 Cấu hình

**`settings`**: key → value (jsonb). Hiệu trưởng sửa trên web.

| key | Giá trị ban đầu |
|---|---|
| attendance_sessions | `[{code:"sang",name:"Sáng"},{code:"chieu",name:"Chiều"},{code:"toi",name:"Tối"}]` |
| meals | `[{code:"sang",name:"Bữa sáng"},{code:"trua",name:"Bữa trưa"},{code:"toi",name:"Bữa tối"}]` |
| meal_max_minutes | `30` |
| leave_auto_approve_days | `3` |
| school_name | tên trường in trên thẻ |

**`violation_types`**: id, name, description, points (để trống, dành cho thi đua sau này), active, sort_order. Dữ liệu ban đầu nạp từ `supabase/seed/violation_types.sql`.

**`calendar_off`**: id, date, session (null = cả ngày), class_id (null = toàn trường), reason, created_by.

### 3.4 Dữ liệu hoạt động

**`attendance_sessions`**: một buổi điểm danh của một lớp.
id, class_id, date, session, status (`dang_lam`/`da_gui`/`khong_diem_danh`), skip_reason, submitted_by, submitted_at, unique (class_id, date, session).

**`attendance_records`**: session_id, ma_hs, status (`present`/`excused`/`unexcused`), scanned_at, method (`qr`/`tay`), recorded_by, PK (session_id, ma_hs).
Học sinh chưa có dòng nào nghĩa là "chưa điểm danh". Có phép theo phiếu thì hệ thống tự suy ra từ `leave_requests`.

**`leave_requests`**: id, ma_hs, class_id, from_date, to_date, reason, status (`approved`/`pending`/`rejected`/`cancelled`), created_by, approved_by, approved_at.

**`meal_sessions`**: id, class_id, date, meal, closed, closed_by, closed_at, unique (class_id, date, meal).

**`meal_logs`**: meal_session_id, ma_hs, in_at, out_at, skipped, recorded_by, PK (meal_session_id, ma_hs).

**`home_visits`** (`010_home_visits.sql`): id, weekend (ngày thứ bảy, CHECK isodow = 6), ma_hs, class_id, confirmed_by, confirmed_at, unique (weekend, ma_hs). 1 dòng = 1 học sinh về nhà 1 cuối tuần; bỏ tick = xoá dòng. Trigger tự ghi người xác nhận và kiểm tra học sinh thuộc lớp. RLS: đọc theo `my_class_ids('ve_nha')`; thêm / xoá cần quyền sửa `ve_nha` và `home_visit_editable(weekend)` (cuối tuần này hoặc sau; Hiệu trưởng mọi cuối tuần). Nhật ký ghi mọi lần tick / bỏ tick. Từ `011_home_away.sql`: ai có phân công ở lớp đều ĐỌC được (để điểm danh / giờ ăn biết em nào về nhà); `is_home(ma, date, kind, slot)` được dùng trong att_day, meal_day, school_attendance, school_meals, report_att_rows, report_meals như một loại có phép. Từ `014_home_by_gate.sql`: `is_home` chỉ đúng khi có lượt `gate_trips` basis `home` (bảo vệ đã quét ra) với `out_at < home_cutoff` (điểm danh: `slot_end` = giờ bắt đầu buổi kế tiếp / hết ngày; giờ ăn: `slot_start`), chưa trở lại trước `slot_start`, và ngày ≤ CN của `weekend`. `home_covers` và settings `home_visit_start` không còn dùng.

**`gate_trips`** (`012_gate.sql`): id, ma_hs, class_id, out_at, out_by, basis (`home` / `leave` / null = ngoài danh sách), reason, in_at, in_by. Tối đa 1 lượt đang mở (in_at null) mỗi học sinh. Chỉ ghi qua `gate_scan` / `gate_undo` (security definer, chỉ bảo vệ / BGH); đọc: BGH, bảo vệ, người có phân công ở lớp. `is_home` bỏ các buổi / bữa bắt đầu sau giờ trở lại (`slot_start`). Bảo vệ = `staff.staff_type = 'bao_ve'`, trigger chặn mọi phân công lớp; email đăng nhập `<tên bỏ dấu>@taikhoan.local`. Từ 014: cột `weekend` (thứ bảy; bắt buộc khi basis = `home`) — `gate_scan` cho basis `home` mọi ngày nếu học sinh được tick ở `weekend_of(hôm nay)`.

**`violations`**: id, ma_hs, class_id, type_id, occurred_at, note, photo_path (Storage: `violations/<năm học>/<lớp>/<id>.jpg`), recorded_by.

**`audit_log`**: id, table_name, record_id, action, old_data jsonb, new_data jsonb, actor, at. Ghi tự động bằng trigger (`trg_audit`, bản mới nhất ở `006_audit_more.sql`), không ai sửa / xoá được qua web.
- Bảng quản trị (học sinh, cán bộ, phân công, phiếu phép, danh mục, lịch nghỉ, cấu hình): ghi mọi thao tác.
- Bảng hoạt động hằng ngày (điểm danh, giờ ăn, vi phạm): ghi mọi lần xoá, mọi thao tác của Hiệu trưởng, và các lần giáo viên **sửa** có ý nghĩa (đổi trạng thái điểm danh, mở lại báo cáo đã gửi, báo / bỏ không điểm danh, mở lại bữa đã chốt, sửa giờ ăn, sửa biên bản). Không ghi lượt quét / ghi mới thường lệ (đã có người ghi, giờ ghi trên bản ghi).
- Đọc bằng hàm `audit_feed(from, to, actor, tables, class, before, limit)` (chỉ Hiệu trưởng): trả kèm tên người làm, lớp, học sinh, ngày & buổi.

### 3.5 Hàm báo cáo (trang "Báo cáo & Excel" của Hiệu trưởng, `007_reports.sql`)

Chạy bằng quyền người gọi (RLS vẫn lọc). Không tính buổi "không điểm danh" và buổi / ngày trong lịch nghỉ.

- `report_att_rows(from, to)`: từng học sinh × từng buổi đã mở → present / excused / unexcused / pending (quy tắc giống `statusOf` trên web; phiếu phép đã duyệt = có phép)
- `report_absences(from, to)`: các lượt vắng kèm tên lớp, học sinh, số phiếu và lý do phép
- `report_attendance_classes(from, to)`: mỗi lớp → số buổi đã gửi / chưa gửi / không điểm danh, số lượt có mặt / vắng
- `report_meals(from, to)`: lớp × ngày × bữa → sĩ số, đã ăn, cắt cơm / nghỉ phép, không đến

Phiếu phép, vi phạm, danh sách học sinh, cán bộ đọc thẳng từ bảng. File Excel tạo ngay trong trình duyệt (SheetJS, tải khi bấm lần đầu).
## 4. Phân quyền hoạt động thế nào

```sql
-- Hiệu trưởng?
is_principal()  := exists(staff where user_id = auth.uid() and role='principal' and active)

-- Có quyền lĩnh vực X ở lớp Y không? (Hiệu trưởng luôn có)
can(area, class_id, need_edit) :=
  is_principal() or exists(
    assignments a join staff s
    where s.user_id = auth.uid() and s.active
      and a.class_id = class_id and a.area_code = area
      and (not need_edit or a.level = 'edit'))

-- Hôm nay theo giờ Việt Nam
today_vn() := (now() at time zone 'Asia/Ho_Chi_Minh')::date
```

Ví dụ policy cho `attendance_records`:
- **Đọc**: `can('diem_danh', lớp của buổi, false)`
- **Ghi/sửa**: `can('diem_danh', lớp của buổi, true) and (ngày của buổi = today_vn() or is_principal())`

Bảng nào cũng theo đúng mẫu này, chỉ đổi mã lĩnh vực. Danh sách học sinh của một lớp đọc được nếu người dùng có **bất kỳ** lĩnh vực nào ở lớp đó (cán bộ quản lý cần danh sách để quét thẻ giờ ăn).

**Web lấy menu ra sao:** sau khi đăng nhập, web đọc `staff.role`. Nếu là `principal` thì mở chế độ Hiệu trưởng. Nếu là `teacher` thì đọc `assignments` của chính người đó, rồi dựng menu (các lĩnh vực) và ô chọn lớp.

## 5. Kịch bản thay đổi sau này

| Nhu cầu | Cách làm | Có sửa code không? |
|---|---|---|
| Giao điểm danh buổi tối cho cán bộ quản lý | Hiệu trưởng tick thêm, tạo 1 dòng `assignments` | Không |
| Đổi GVCN giữa năm | Nút "Đổi GVCN": cập nhật `classes.homeroom_staff_id` và chuyển các phân công GVCN sang người mới | Không |
| Có email thật cho cán bộ | Hiệu trưởng sửa trên trang Tài khoản (Edge Function cập nhật cả `staff` và `auth.users`) | Không |
| Thêm, sửa, ngừng một loại lỗi | Trang Danh mục lỗi | Không |
| Đổi ngưỡng phép 3 ngày, 30 phút, tên buổi | Trang Cấu hình (`settings`) | Không |
| Thêm lĩnh vực mới (ví dụ Sức khoẻ) | Thêm 1 dòng `areas`, 1 bảng dữ liệu, 1 view web | Có, nhưng không đụng phần phân quyền |
| Cấp quyền cho Phó Hiệu trưởng | Phân công lĩnh vực ở các lớp với `level='view'`, hoặc thêm role `vice_principal` | Không, hoặc rất ít |
| Làm thi đua | Điền `violation_types.points` và thêm view tính điểm | Ít |
| Thêm phòng ở | Thêm bảng `rooms` và cột `students.room_id` (cho phép null) | Ít, không phá dữ liệu cũ |
| Sang năm học mới | Tạo `school_years` và `classes` mới, thêm `enrollments` mới, sao chép phân công | Thêm 1 trang "Chuyển năm học" |

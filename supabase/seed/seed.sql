-- =====================================================================
-- seed.sql — Dữ liệu ban đầu. Sau khi nạp, Hiệu trưởng sửa trên web.
-- Chạy lại nhiều lần không bị trùng (on conflict do nothing).
-- =====================================================================

insert into public.school_years (name, start_date, end_date, is_current)
values ('2026-2027', '2026-09-01', '2027-05-31', true)
on conflict (name) do nothing;

insert into public.areas (code, name, sort_order) values
  ('diem_danh',  'Điểm danh',  1),
  ('phieu_phep', 'Phiếu phép', 2),
  ('the_qr',     'Thẻ QR',     3),
  ('gio_an',     'Giờ ăn',     4),
  ('vi_pham',    'Vi phạm',    5),
  ('ve_nha',     'Về nhà cuối tuần', 6)
on conflict (code) do nothing;

insert into public.settings (key, value) values
  ('school_name',             '"Trường Văn hóa Công an Nhân dân III"'),
  ('attendance_sessions',     '[{"code":"sang","name":"Sáng"},{"code":"chieu","name":"Chiều"},{"code":"toi","name":"Tối"}]'),
  ('meals',                   '[{"code":"sang","name":"Bữa sáng"},{"code":"trua","name":"Bữa trưa"},{"code":"toi","name":"Bữa tối"}]'),
  ('meal_max_minutes',        '30'),
  ('leave_auto_approve_days', '3')
on conflict (key) do nothing;

-- Danh mục lỗi cơ bản (đổi tên / thêm / ngừng dùng trên web: Hiệu trưởng → Danh mục lỗi)
insert into public.violation_types (name, sort_order) values
  ('Đi muộn giờ tập trung', 1),
  ('Không gấp chăn màn, vệ sinh phòng ở', 2),
  ('Sai tác phong, trang phục', 3),
  ('Sử dụng điện thoại sai quy định', 4),
  ('Mất trật tự giờ nghỉ, giờ tự học', 5),
  ('Bỏ giờ tự học, rời khu nội trú không phép', 6),
  ('Không tham gia lao động, trực nhật', 7),
  ('Mất trật tự, lãng phí tại nhà ăn', 8),
  ('Vô lễ, gây gổ với bạn', 9),
  ('Làm hư hỏng tài sản', 10),
  ('Lỗi khác', 11)
on conflict (name) do nothing;

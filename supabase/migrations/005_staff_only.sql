-- =====================================================================
-- 005_staff_only.sql — Chỉ CÁN BỘ có hồ sơ (bảng staff, đang hoạt động) mới đọc được danh mục và danh bạ.
--
-- Lý do: Supabase mặc định cho phép tự đăng ký tài khoản. Một người lạ tự đăng ký vẫn là "authenticated"
-- nên trước đây đọc được danh bạ tên cán bộ, cấu hình, lịch nghỉ. Nay họ không đọc được gì.
-- (Vẫn nên tắt "Allow new users to sign up" trong Dashboard → Authentication.)
-- =====================================================================

-- Danh mục: cán bộ đang hoạt động mới đọc được
drop policy read_all on public.school_years;
drop policy read_all on public.areas;
drop policy read_all on public.settings;
drop policy read_all on public.violation_types;
drop policy read_all on public.calendar_off;
create policy staff_read on public.school_years    for select to authenticated using (public.my_staff_id() is not null);
create policy staff_read on public.areas           for select to authenticated using (public.my_staff_id() is not null);
create policy staff_read on public.settings        for select to authenticated using (public.my_staff_id() is not null);
create policy staff_read on public.violation_types for select to authenticated using (public.my_staff_id() is not null);
create policy staff_read on public.calendar_off    for select to authenticated using (public.my_staff_id() is not null);

-- Danh bạ tên cán bộ: view chạy bằng quyền chủ sở hữu (bỏ qua RLS của staff) nên phải tự lọc
create or replace view public.staff_directory as
  select id, full_name, staff_type, role from public.staff
  where public.my_staff_id() is not null;

-- =====================================================================
-- 008_rls_speed.sql — Tăng tốc RLS, KHÔNG đổi quyền (ai xem/sửa được gì giữ nguyên như 002 + 005).
--
-- Vấn đề: policy cũ gọi hàm cho TỪNG DÒNG, ví dụ can_see_student(ma_hs) trên 1.064 học sinh,
-- mỗi lần lại tra phân công → giáo viên đọc danh sách học sinh mất ~800 ms trong database
-- (Hiệu trưởng ~20 ms).
-- Cách sửa:
--   * (select f()) thay cho f(): Postgres tính 1 lần cho cả truy vấn (InitPlan), không tính lại mỗi dòng.
--   * my_class_ids(lĩnh vực) trả về MẢNG lớp được phân công; "class_id in (select unnest(...))"
--     là truy vấn con không phụ thuộc dòng → tính 1 lần rồi tra bảng băm, mỗi dòng rất nhẹ.
-- Policy ghi (insert/update/delete theo can(...)) giữ nguyên: mỗi lần chỉ chạm vài dòng.
-- Các hàm cũ (can, can_see_class, ...) vẫn giữ vì RPC và storage còn dùng.
-- =====================================================================

-- Lớp mình được phân công (p_area null = lĩnh vực nào cũng được; p_edit = chỉ quyền sửa)
create or replace function public.my_class_ids(p_area text default null, p_edit boolean default false) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct a.class_id), '{}')
  from assignments a join staff s on s.id = a.staff_id
  where s.user_id = auth.uid() and s.active
    and (p_area is null or a.area_code = p_area)
    and (not p_edit or a.level = 'edit')
$$;

-- Mã học sinh từng ghi danh vào các lớp mình được phân công (giống can_see_student)
create or replace function public.my_student_mas() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct e.ma_hs), '{}')
  from enrollments e
  where e.class_id = any(public.my_class_ids())
$$;

grant execute on function public.my_class_ids(text, boolean), public.my_student_mas() to authenticated, service_role;

-- ---------- danh mục (005): cán bộ đang hoạt động mới đọc ----------
drop policy staff_read on public.school_years;
drop policy staff_read on public.areas;
drop policy staff_read on public.settings;
drop policy staff_read on public.violation_types;
drop policy staff_read on public.calendar_off;
create policy staff_read on public.school_years    for select to authenticated using ((select public.my_staff_id()) is not null);
create policy staff_read on public.areas           for select to authenticated using ((select public.my_staff_id()) is not null);
create policy staff_read on public.settings        for select to authenticated using ((select public.my_staff_id()) is not null);
create policy staff_read on public.violation_types for select to authenticated using ((select public.my_staff_id()) is not null);
create policy staff_read on public.calendar_off    for select to authenticated using ((select public.my_staff_id()) is not null);

-- ---------- "principal_write" (for all → cũng áp vào SELECT, nên cũng phải nhẹ) ----------
do $$
declare t text;
begin
  foreach t in array array['school_years','areas','settings','violation_types','calendar_off',
                           'staff','classes','enrollments','students','assignments'] loop
    execute format('drop policy principal_write on public.%I', t);
    execute format('create policy principal_write on public.%I for all to authenticated
                    using ((select public.is_principal())) with check ((select public.is_principal()))', t);
  end loop;
end $$;

-- ---------- cán bộ, phân công ----------
drop policy own_or_principal on public.staff;
create policy own_or_principal on public.staff for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_principal()));

drop policy own_or_principal on public.assignments;
create policy own_or_principal on public.assignments for select to authenticated
  using ((select public.is_principal()) or staff_id = (select public.my_staff_id()));

-- ---------- lớp, ghi danh, học sinh ----------
drop policy by_assignment on public.classes;
create policy by_assignment on public.classes for select to authenticated
  using ((select public.is_principal()) or id in (select unnest(public.my_class_ids())));

drop policy by_assignment on public.enrollments;
create policy by_assignment on public.enrollments for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids())));

drop policy by_assignment on public.students;
create policy by_assignment on public.students for select to authenticated
  using ((select public.is_principal()) or ma_hs in (select unnest(public.my_student_mas())));

-- ---------- điểm danh ----------
drop policy att_read on public.attendance_sessions;
create policy att_read on public.attendance_sessions for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids('diem_danh'))));
drop policy att_delete on public.attendance_sessions;
create policy att_delete on public.attendance_sessions for delete to authenticated using ((select public.is_principal()));

drop policy rec_read on public.attendance_records;
create policy rec_read on public.attendance_records for select to authenticated
  using ((select public.is_principal()) or session_id in (
    select s.id from public.attendance_sessions s where s.class_id in (select unnest(public.my_class_ids('diem_danh')))));

-- ---------- phiếu phép ----------
drop policy leave_read on public.leave_requests;
create policy leave_read on public.leave_requests for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids())));
drop policy leave_delete on public.leave_requests;
create policy leave_delete on public.leave_requests for delete to authenticated using ((select public.is_principal()));

-- ---------- giờ ăn ----------
drop policy meal_read on public.meal_sessions;
create policy meal_read on public.meal_sessions for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids('gio_an'))));
drop policy meal_delete on public.meal_sessions;
create policy meal_delete on public.meal_sessions for delete to authenticated using ((select public.is_principal()));

drop policy log_read on public.meal_logs;
create policy log_read on public.meal_logs for select to authenticated
  using ((select public.is_principal()) or meal_session_id in (
    select m.id from public.meal_sessions m where m.class_id in (select unnest(public.my_class_ids('gio_an')))));

-- ---------- vi phạm ----------
drop policy vio_read on public.violations;
create policy vio_read on public.violations for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids('vi_pham'))));
drop policy vio_update on public.violations;
create policy vio_update on public.violations for update to authenticated
  using ((select public.is_principal())) with check ((select public.is_principal()));

-- ---------- nhật ký ----------
drop policy principal_read on public.audit_log;
create policy principal_read on public.audit_log for select to authenticated using ((select public.is_principal()));

-- ---------- danh bạ tên cán bộ ----------
create or replace view public.staff_directory as
  select id, full_name, staff_type, role from public.staff
  where (select public.my_staff_id()) is not null;

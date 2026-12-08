-- =====================================================================
-- 009_class_monitors.sql — Tài khoản LỚP TRƯỞNG (học sinh) chỉ để điểm danh
--
-- Lớp trưởng dùng chung bảng staff + assignments như giáo viên, nên KHÔNG đổi luật RLS nào:
--   staff.staff_type = 'lop_truong', staff.ma_hs = học sinh làm lớp trưởng,
--   quyền = 1 dòng assignments (lớp của em đó, 'diem_danh', 'edit').
-- Lớp của lớp trưởng = lớp em đó đang học trong năm học hiện tại.
--
-- Các chốt chặn ở database (giao diện có lỗi cũng không vượt được):
--   1. Lớp trưởng không bao giờ là Hiệu trưởng, luôn gắn với 1 học sinh.
--   2. Lớp trưởng chỉ nhận quyền 'diem_danh' của ĐÚNG lớp mình.
--   3. Lớp trưởng không được báo "không điểm danh" (chỉ GVCN / Ban giám hiệu).
-- =====================================================================

alter table public.staff drop constraint staff_staff_type_check;
alter table public.staff add constraint staff_staff_type_check
  check (staff_type in ('giao_vien', 'can_bo_quan_ly', 'lop_truong'));

alter table public.staff add column if not exists ma_hs text unique references public.students(ma_hs) on delete set null;

alter table public.staff add constraint staff_monitor_check
  check (staff_type <> 'lop_truong' or (role = 'teacher' and ma_hs is not null));

-- Lớp hiện tại của 1 lớp trưởng (null nếu không phải lớp trưởng / chưa xếp lớp)
create or replace function public.monitor_class(p_staff uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select e.class_id
  from staff s
  join enrollments e on e.ma_hs = s.ma_hs
  join school_years y on y.id = e.school_year_id and y.is_current
  where s.id = p_staff and s.staff_type = 'lop_truong'
  limit 1
$$;

-- 2. phân công cho lớp trưởng: chỉ điểm danh, chỉ lớp mình
create or replace function public.trg_monitor_assignment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from staff where id = new.staff_id and staff_type = 'lop_truong') then
    if new.area_code <> 'diem_danh' then
      raise exception 'Lớp trưởng chỉ được giao quyền điểm danh.';
    end if;
    if new.class_id is distinct from public.monitor_class(new.staff_id) then
      raise exception 'Lớp trưởng chỉ được điểm danh lớp mình đang học.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists monitor_assignment on public.assignments;
create trigger monitor_assignment before insert or update on public.assignments
  for each row execute function public.trg_monitor_assignment();

-- Đổi học sinh làm lớp trưởng sang em ở lớp KHÁC → bỏ quyền ở lớp cũ (tránh điểm danh nhầm lớp)
create or replace function public.trg_monitor_student() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.staff_type = 'lop_truong' and new.ma_hs is distinct from old.ma_hs then
    delete from assignments a
    where a.staff_id = new.id and a.class_id is distinct from public.monitor_class(new.id);
  end if;
  return new;
end $$;
drop trigger if exists monitor_student on public.staff;
create trigger monitor_student after update of ma_hs on public.staff
  for each row execute function public.trg_monitor_student();

-- Học sinh đang làm lớp trưởng bị chuyển lớp → mất quyền điểm danh lớp cũ
create or replace function public.trg_monitor_moved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.class_id is distinct from old.class_id then
    delete from assignments a using staff s
    where s.ma_hs = new.ma_hs and s.staff_type = 'lop_truong' and a.staff_id = s.id and a.class_id = old.class_id;
  end if;
  return new;
end $$;
drop trigger if exists monitor_moved on public.enrollments;
create trigger monitor_moved after update of class_id on public.enrollments
  for each row execute function public.trg_monitor_moved();

-- 3. lớp trưởng không được báo "không điểm danh" và không được huỷ báo cáo đó
create or replace function public.trg_att_session_monitor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from staff where user_id = auth.uid() and staff_type = 'lop_truong')
     and (new.status = 'khong_diem_danh' or (tg_op = 'UPDATE' and old.status = 'khong_diem_danh')) then
    raise exception 'Lớp trưởng không được báo hoặc huỷ “không điểm danh”. Nhờ GVCN thực hiện.';
  end if;
  return new;
end $$;
drop trigger if exists att_session_monitor on public.attendance_sessions;
create trigger att_session_monitor before insert or update on public.attendance_sessions
  for each row execute function public.trg_att_session_monitor();

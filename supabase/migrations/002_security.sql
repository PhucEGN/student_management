-- =====================================================================
-- 002_security.sql — Hàm phân quyền, trigger, RLS, quyền cột
--
-- Mọi kiểm tra quyền dồn về: is_principal(), can(area, class, edit), can_see_class(class)
-- Khoá cuối ngày: editable_day(date) = hôm nay theo giờ VN, hoặc là Hiệu trưởng.
-- =====================================================================

-- ---------- hàm nền ----------
create or replace function public.today_vn() returns date
language sql stable as $$ select (now() at time zone 'Asia/Ho_Chi_Minh')::date $$;

create or replace function public.my_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where user_id = auth.uid() and active
$$;

create or replace function public.is_principal() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid() and active and role = 'principal')
$$;

create or replace function public.can(p_area text, p_class uuid, p_edit boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_principal() or exists (
    select 1 from assignments a join staff s on s.id = a.staff_id
    where s.user_id = auth.uid() and s.active
      and a.class_id = p_class and a.area_code = p_area
      and (not p_edit or a.level = 'edit'))
$$;

create or replace function public.can_see_class(p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_principal() or exists (
    select 1 from assignments a join staff s on s.id = a.staff_id
    where s.user_id = auth.uid() and s.active and a.class_id = p_class)
$$;

create or replace function public.editable_day(p_date date) returns boolean
language sql stable as $$ select p_date = public.today_vn() or public.is_principal() $$;

create or replace function public.setting_int(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from settings where key = p_key), p_default)
$$;

-- buổi/bữa còn ghi được không (dùng trong policy của bảng con)
create or replace function public.att_session_writable(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance_sessions s where s.id = p_session
    and public.can('diem_danh', s.class_id, true)
    and (public.is_principal() or (s.date = public.today_vn() and s.status = 'dang_lam')))
$$;
create or replace function public.att_session_readable(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance_sessions s where s.id = p_session and public.can('diem_danh', s.class_id))
$$;
create or replace function public.meal_session_writable(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meal_sessions m where m.id = p_session
    and public.can('gio_an', m.class_id, true)
    and (public.is_principal() or (m.date = public.today_vn() and not m.closed)))
$$;
create or replace function public.meal_session_readable(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meal_sessions m where m.id = p_session and public.can('gio_an', m.class_id))
$$;
create or replace function public.can_see_student(p_ma text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_principal() or exists (select 1 from enrollments e where e.ma_hs = p_ma and public.can_see_class(e.class_id))
$$;

-- ---------- trigger: tự ghi người thao tác & kiểm tra nghiệp vụ ----------
create or replace function public.trg_enrollment_year() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select school_year_id into new.school_year_id from classes where id = new.class_id;
  return new;
end $$;
create trigger enrollment_year before insert or update of class_id on public.enrollments
  for each row execute function public.trg_enrollment_year();

create or replace function public.trg_att_session() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('da_gui', 'khong_diem_danh') and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    new.submitted_by := public.my_staff_id();
    new.submitted_at := now();
  elsif new.status = 'dang_lam' then
    new.skip_reason := null;
  end if;
  return new;
end $$;
create trigger att_session_stamp before insert or update on public.attendance_sessions
  for each row execute function public.trg_att_session();

create or replace function public.trg_stamp_recorder() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.recorded_by := public.my_staff_id();
  return new;
end $$;
create trigger att_record_stamp before insert or update on public.attendance_records
  for each row execute function public.trg_stamp_recorder();
create trigger meal_log_stamp before insert or update on public.meal_logs
  for each row execute function public.trg_stamp_recorder();

create or replace function public.trg_meal_session() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.closed and (tg_op = 'INSERT' or not old.closed) then
    new.closed_by := public.my_staff_id(); new.closed_at := now();
  elsif not new.closed then
    new.closed_by := null; new.closed_at := null;
  end if;
  return new;
end $$;
create trigger meal_session_stamp before insert or update on public.meal_sessions
  for each row execute function public.trg_meal_session();

create or replace function public.trg_violation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.recorded_by := public.my_staff_id();
  if not public.is_principal() then
    new.date := public.today_vn();
    new.occurred_at := now();
    if not exists (select 1 from violation_types t where t.id = new.type_id and t.active) then
      raise exception 'Loại lỗi này đã ngừng dùng.';
    end if;
  end if;
  return new;
end $$;
create trigger violation_stamp before insert on public.violations
  for each row execute function public.trg_violation();

-- Phiếu phép: trạng thái do database quyết định, giáo viên không tự "duyệt" được
create or replace function public.trg_leave() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_staff_id();
  principal boolean := public.is_principal();
begin
  if tg_op = 'INSERT' then
    new.created_by := me;
    new.created_at := now();
    if principal then
      new.status := 'approved'; new.approved_by := me; new.approved_at := now();
    else
      if new.from_date < public.today_vn() then
        raise exception 'Chỉ lập phép từ hôm nay trở đi. Phép cho ngày đã qua do Hiệu trưởng lập.';
      end if;
      new.status := case when new.to_date - new.from_date + 1 <= public.setting_int('leave_auto_approve_days', 3)
                         then 'approved' else 'pending' end;
      new.approved_by := null; new.approved_at := null;
    end if;
  else
    if principal then
      if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
        new.approved_by := me; new.approved_at := now();
      end if;
    elsif new.status <> 'cancelled' or old.status not in ('approved', 'pending') or old.to_date < public.today_vn()
       or new.ma_hs <> old.ma_hs or new.class_id <> old.class_id or new.from_date <> old.from_date
       or new.to_date <> old.to_date or new.reason <> old.reason then
      raise exception 'Giáo viên chỉ được huỷ phiếu phép còn hiệu lực.';
    end if;
  end if;
  return new;
end $$;
create trigger leave_rules before insert or update on public.leave_requests
  for each row execute function public.trg_leave();

create or replace function public.trg_assignment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_by := coalesce(public.my_staff_id(), new.created_by);
  return new;
end $$;
create trigger assignment_stamp before insert on public.assignments
  for each row execute function public.trg_assignment();

-- ---------- nhật ký sửa ----------
-- Bảng quản trị: ghi mọi thay đổi. Bảng hoạt động hằng ngày: chỉ ghi khi Hiệu trưởng sửa hoặc khi xoá
-- (tránh nhật ký phình to vì mỗi lượt quét thẻ).
create or replace function public.trg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  daily boolean := tg_table_name in ('attendance_sessions', 'attendance_records', 'meal_sessions', 'meal_logs', 'violations');
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if daily and tg_op <> 'DELETE' and not public.is_principal() then
    return coalesce(new, old);
  end if;
  insert into audit_log (table_name, record_id, action, old_data, new_data, actor)
  values (tg_table_name,
          coalesce(n ->> 'id', o ->> 'id', n ->> 'ma_hs', o ->> 'ma_hs', n ->> 'key', o ->> 'key',
                   n ->> 'session_id', o ->> 'session_id', n ->> 'meal_session_id', o ->> 'meal_session_id'),
          lower(tg_op), o, n, public.my_staff_id());
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['staff', 'classes', 'students', 'enrollments', 'assignments', 'settings', 'violation_types',
                           'calendar_off', 'leave_requests', 'attendance_sessions', 'attendance_records',
                           'meal_sessions', 'meal_logs', 'violations', 'school_years']
  loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.trg_audit()', t);
  end loop;
end $$;

-- ---------- RPC ----------
-- Người dùng tự đánh dấu đã đổi mật khẩu (sau khi gọi auth.updateUser)
create or replace function public.mark_password_changed() returns void
language sql security definer set search_path = public as $$
  update staff set must_change_password = false where user_id = auth.uid()
$$;

-- Báo mất thẻ: tăng phiên bản thẻ (cần quyền the_qr sửa ở lớp của học sinh)
create or replace function public.reissue_card(p_ma text) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if not exists (select 1 from enrollments e join school_years y on y.id = e.school_year_id and y.is_current
                 where e.ma_hs = p_ma and public.can('the_qr', e.class_id, true)) then
    raise exception 'Bạn không có quyền cấp lại thẻ cho học sinh này.';
  end if;
  update students set card_version = card_version + 1 where ma_hs = p_ma returning card_version into v;
  return v;
end $$;

-- Hiệu trưởng đọc mọi học sinh của lớp (kể cả đã nghỉ / chuyển trường)
create or replace function public.admin_students(p_class uuid) returns setof public.students
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_principal() then raise exception 'Chỉ Hiệu trưởng.'; end if;
  return query select s.* from students s join enrollments e on e.ma_hs = s.ma_hs where e.class_id = p_class;
end $$;

-- Đổi GVCN: chuyển toàn bộ quyền của GVCN cũ ở lớp sang GVCN mới (lớp chưa có GVCN → quyền mặc định)
create or replace function public.set_homeroom(p_class uuid, p_staff uuid) returns void
language plpgsql security definer set search_path = public as $$
declare old_staff uuid;
begin
  if not public.is_principal() then raise exception 'Chỉ Hiệu trưởng.'; end if;
  select homeroom_staff_id into old_staff from classes where id = p_class;
  if old_staff is not distinct from p_staff then return; end if;
  update classes set homeroom_staff_id = p_staff where id = p_class;
  if p_staff is null then return; end if;
  if old_staff is not null and exists (select 1 from assignments where staff_id = old_staff and class_id = p_class) then
    insert into assignments (staff_id, class_id, area_code, level)
      select p_staff, class_id, area_code, level from assignments where staff_id = old_staff and class_id = p_class
      on conflict (staff_id, class_id, area_code) do update
        set level = case when excluded.level = 'edit' then 'edit' else assignments.level end;
    delete from assignments where staff_id = old_staff and class_id = p_class;
  else
    insert into assignments (staff_id, class_id, area_code, level)
      values (p_staff, p_class, 'diem_danh', 'edit'), (p_staff, p_class, 'phieu_phep', 'edit'), (p_staff, p_class, 'the_qr', 'edit'),
             (p_staff, p_class, 'gio_an', 'view'), (p_staff, p_class, 'vi_pham', 'view')
      on conflict (staff_id, class_id, area_code) do nothing;
  end if;
end $$;

-- Tổng hợp điểm danh toàn trường 1 ngày: lớp × buổi
create or replace function public.school_attendance(p_date date)
returns table (class_id uuid, session text, status text, skip_reason text, submitted_at timestamptz, off_reason text,
               total int, present int, excused int, unexcused int, pending int)
language sql stable set search_path = public as $$
  with cls as (select c.id from classes c join school_years y on y.id = c.school_year_id and y.is_current),
  ses as (select x ->> 'code' as code from settings, jsonb_array_elements(value) x where key = 'attendance_sessions'),
  stu as (select e.class_id, e.ma_hs from enrollments e join students s on s.ma_hs = e.ma_hs and s.status = 'dang_hoc'),
  grid as (select cls.id as class_id, ses.code as session from cls cross join ses),
  per as (
    select g.class_id, g.session, a.status, a.skip_reason, a.submitted_at, st.ma_hs, r.status as rs,
           exists (select 1 from leave_requests l where l.ma_hs = st.ma_hs and l.status = 'approved'
                   and p_date between l.from_date and l.to_date) as on_leave
    from grid g
    left join attendance_sessions a on a.class_id = g.class_id and a.date = p_date and a.session = g.session
    left join stu st on st.class_id = g.class_id
    left join attendance_records r on r.session_id = a.id and r.ma_hs = st.ma_hs)
  select p.class_id, p.session, coalesce(p.status, 'dang_lam'), p.skip_reason, p.submitted_at,
         (select o.reason from calendar_off o where o.date = p_date and (o.session is null or o.session = p.session)
            and (o.class_id is null or o.class_id = p.class_id) limit 1),
         count(p.ma_hs)::int,
         count(*) filter (where p.rs = 'present')::int,
         count(*) filter (where p.ma_hs is not null and p.rs is distinct from 'present' and (p.rs = 'excused' or p.on_leave))::int,
         count(*) filter (where p.rs = 'unexcused' and not p.on_leave)::int,
         count(*) filter (where p.ma_hs is not null and p.rs is null and not p.on_leave)::int
  from per p
  group by p.class_id, p.session, p.status, p.skip_reason, p.submitted_at
$$;

-- Tổng hợp giờ ăn toàn trường 1 ngày: lớp × bữa
create or replace function public.school_meals(p_date date)
returns table (class_id uuid, meal text, started boolean, closed boolean, off_reason text,
               total int, inside int, done int, skip int, pending int)
language sql stable set search_path = public as $$
  with cls as (select c.id from classes c join school_years y on y.id = c.school_year_id and y.is_current),
  mls as (select x ->> 'code' as code from settings, jsonb_array_elements(value) x where key = 'meals'),
  stu as (select e.class_id, e.ma_hs from enrollments e join students s on s.ma_hs = e.ma_hs and s.status = 'dang_hoc'),
  grid as (select cls.id as class_id, mls.code as meal from cls cross join mls),
  per as (
    select g.class_id, g.meal, m.id as ms, coalesce(m.closed, false) as closed, st.ma_hs, l.in_at, l.out_at, coalesce(l.skipped, false) as skipped,
           exists (select 1 from leave_requests lr where lr.ma_hs = st.ma_hs and lr.status = 'approved'
                   and p_date between lr.from_date and lr.to_date) as on_leave
    from grid g
    left join meal_sessions m on m.class_id = g.class_id and m.date = p_date and m.meal = g.meal
    left join stu st on st.class_id = g.class_id
    left join meal_logs l on l.meal_session_id = m.id and l.ma_hs = st.ma_hs)
  select p.class_id, p.meal, bool_or(p.ms is not null), bool_or(p.closed),
         (select o.reason from calendar_off o where o.date = p_date and o.session is null
            and (o.class_id is null or o.class_id = p.class_id) limit 1),
         count(p.ma_hs)::int,
         count(*) filter (where p.in_at is not null and p.out_at is null)::int,
         count(*) filter (where p.out_at is not null)::int,
         count(*) filter (where p.ma_hs is not null and p.in_at is null and (p.on_leave or p.skipped))::int,
         count(*) filter (where p.ma_hs is not null and p.in_at is null and not p.on_leave and not p.skipped)::int
  from per p
  group by p.class_id, p.meal
$$;

-- Danh bạ tên cán bộ (giáo viên cần tên người ghi biên bản, tên GVCN) — không lộ email/SĐT/CCCD
create view public.staff_directory as
  select id, full_name, staff_type, role from public.staff;

-- ---------- quyền cơ bản ----------
-- service_role (khoá secret, script nhập dữ liệu, Edge Function): toàn quyền.
-- Project Supabase mới không tự cấp quyền bảng cho các vai trò API nên phải cấp rõ ràng.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
grant select on public.staff_directory to authenticated;

-- Nhật ký chỉ ghi bằng trigger
revoke insert, update, delete on public.audit_log from authenticated;

-- ---------- RLS ----------
alter table public.school_years        enable row level security;
alter table public.areas               enable row level security;
alter table public.settings            enable row level security;
alter table public.staff               enable row level security;
alter table public.classes             enable row level security;
alter table public.students            enable row level security;
alter table public.enrollments         enable row level security;
alter table public.assignments         enable row level security;
alter table public.violation_types     enable row level security;
alter table public.calendar_off        enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_records  enable row level security;
alter table public.leave_requests      enable row level security;
alter table public.meal_sessions       enable row level security;
alter table public.meal_logs           enable row level security;
alter table public.violations          enable row level security;
alter table public.audit_log           enable row level security;

-- danh mục: ai đăng nhập cũng đọc được, chỉ Hiệu trưởng sửa
create policy read_all on public.school_years    for select to authenticated using (true);
create policy read_all on public.areas           for select to authenticated using (true);
create policy read_all on public.settings        for select to authenticated using (true);
create policy read_all on public.violation_types for select to authenticated using (true);
create policy read_all on public.calendar_off    for select to authenticated using (true);
create policy principal_write on public.school_years    for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy principal_write on public.areas           for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy principal_write on public.settings        for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy principal_write on public.violation_types for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy principal_write on public.calendar_off    for all to authenticated using (public.is_principal()) with check (public.is_principal());

-- cán bộ: mỗi người đọc hồ sơ của mình; Hiệu trưởng đọc/sửa tất cả
create policy own_or_principal on public.staff for select to authenticated using (user_id = auth.uid() or public.is_principal());
create policy principal_write on public.staff for all to authenticated using (public.is_principal()) with check (public.is_principal());

-- lớp, học sinh, ghi danh: theo phân công
create policy by_assignment on public.classes for select to authenticated using (public.can_see_class(id));
create policy principal_write on public.classes for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy by_assignment on public.enrollments for select to authenticated using (public.can_see_class(class_id));
create policy principal_write on public.enrollments for all to authenticated using (public.is_principal()) with check (public.is_principal());
create policy by_assignment on public.students for select to authenticated using (public.can_see_student(ma_hs));
create policy principal_write on public.students for all to authenticated using (public.is_principal()) with check (public.is_principal());

-- phân công: đọc của mình; Hiệu trưởng quản lý
create policy own_or_principal on public.assignments for select to authenticated
  using (public.is_principal() or staff_id = public.my_staff_id());
create policy principal_write on public.assignments for all to authenticated using (public.is_principal()) with check (public.is_principal());

-- điểm danh
create policy att_read on public.attendance_sessions for select to authenticated using (public.can('diem_danh', class_id));
create policy att_insert on public.attendance_sessions for insert to authenticated
  with check (public.can('diem_danh', class_id, true) and public.editable_day(date));
create policy att_update on public.attendance_sessions for update to authenticated
  using (public.can('diem_danh', class_id, true) and public.editable_day(date))
  with check (public.can('diem_danh', class_id, true) and public.editable_day(date));
create policy att_delete on public.attendance_sessions for delete to authenticated using (public.is_principal());

create policy rec_read on public.attendance_records for select to authenticated using (public.att_session_readable(session_id));
create policy rec_insert on public.attendance_records for insert to authenticated with check (public.att_session_writable(session_id));
create policy rec_update on public.attendance_records for update to authenticated
  using (public.att_session_writable(session_id)) with check (public.att_session_writable(session_id));
create policy rec_delete on public.attendance_records for delete to authenticated using (public.att_session_writable(session_id));

-- phiếu phép (người có bất kỳ lĩnh vực nào ở lớp đều đọc được: điểm danh và giờ ăn cần biết ai có phép)
create policy leave_read on public.leave_requests for select to authenticated using (public.can_see_class(class_id));
create policy leave_insert on public.leave_requests for insert to authenticated with check (public.can('phieu_phep', class_id, true));
create policy leave_update on public.leave_requests for update to authenticated
  using (public.can('phieu_phep', class_id, true)) with check (public.can('phieu_phep', class_id, true));
create policy leave_delete on public.leave_requests for delete to authenticated using (public.is_principal());

-- giờ ăn
create policy meal_read on public.meal_sessions for select to authenticated using (public.can('gio_an', class_id));
create policy meal_insert on public.meal_sessions for insert to authenticated
  with check (public.can('gio_an', class_id, true) and public.editable_day(date));
create policy meal_update on public.meal_sessions for update to authenticated
  using (public.can('gio_an', class_id, true) and public.editable_day(date))
  with check (public.can('gio_an', class_id, true) and public.editable_day(date));
create policy meal_delete on public.meal_sessions for delete to authenticated using (public.is_principal());

create policy log_read on public.meal_logs for select to authenticated using (public.meal_session_readable(meal_session_id));
create policy log_insert on public.meal_logs for insert to authenticated with check (public.meal_session_writable(meal_session_id));
create policy log_update on public.meal_logs for update to authenticated
  using (public.meal_session_writable(meal_session_id)) with check (public.meal_session_writable(meal_session_id));
create policy log_delete on public.meal_logs for delete to authenticated using (public.meal_session_writable(meal_session_id));

-- vi phạm
create policy vio_read on public.violations for select to authenticated using (public.can('vi_pham', class_id));
create policy vio_insert on public.violations for insert to authenticated with check (public.can('vi_pham', class_id, true));
create policy vio_update on public.violations for update to authenticated using (public.is_principal()) with check (public.is_principal());
create policy vio_delete on public.violations for delete to authenticated
  using (public.is_principal() or (public.can('vi_pham', class_id, true) and date = public.today_vn() and recorded_by = public.my_staff_id()));

-- nhật ký: chỉ Hiệu trưởng đọc
create policy principal_read on public.audit_log for select to authenticated using (public.is_principal());

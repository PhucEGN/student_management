-- =====================================================================
-- setup.sql — FILE TỰ SINH, đừng sửa trực tiếp. Gộp từ:
--   migrations/001_schema.sql … 014_home_by_gate.sql, seed/seed.sql
-- Tạo lại: bash supabase/build_setup.sh
-- Chạy 1 lần trên database trống (SQL Editor → dán → Run). Lỗi ở đâu cũng huỷ toàn bộ.
-- =====================================================================
begin;

-- =====================================================================
-- 001_schema.sql — Bảng dữ liệu (xem docs/DATABASE.md)
-- Dùng text + CHECK thay cho enum để dễ thêm giá trị sau này.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- danh mục & cấu hình ----------
create table public.school_years (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,                 -- '2026-2027'
  start_date  date,
  end_date    date,
  is_current  boolean not null default false
);
create unique index school_years_one_current on public.school_years (is_current) where is_current;

create table public.areas (                         -- lĩnh vực phân công
  code        text primary key,                     -- diem_danh, phieu_phep, the_qr, gio_an, vi_pham
  name        text not null,
  sort_order  int  not null default 0
);

create table public.settings (                      -- cấu hình Hiệu trưởng sửa trên web
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- ---------- con người & quyền ----------
create table public.staff (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid unique references auth.users(id) on delete set null,  -- null = chưa có tài khoản
  full_name             text not null,
  email                 text not null unique,
  phone                 text,
  cccd                  text,
  staff_type            text not null default 'giao_vien' check (staff_type in ('giao_vien', 'can_bo_quan_ly')),
  role                  text not null default 'teacher'   check (role in ('principal', 'teacher')),
  position              text,
  subjects              text,
  active                boolean not null default true,
  must_change_password  boolean not null default true,
  created_at            timestamptz not null default now()
);

create table public.classes (
  id                 uuid primary key default gen_random_uuid(),
  school_year_id     uuid not null references public.school_years(id),
  name               text not null,                 -- '6A1'
  grade              int  not null,                 -- 6
  level              text not null check (level in ('tieu_hoc', 'thcs', 'thpt')),
  homeroom_staff_id  uuid references public.staff(id) on delete set null,   -- GVCN (hiển thị)
  unique (school_year_id, name)
);

create table public.students (
  ma_hs         text primary key,
  full_name     text not null,
  gender        text,
  ethnicity     text,                               -- KHÔNG lưu số định danh: app không cần, dữ liệu gốc ở CSDL ngành
  card_version  int  not null default 1,
  status        text not null default 'dang_hoc' check (status in ('dang_hoc', 'da_nghi', 'chuyen_truong')),
  created_at    timestamptz not null default now()
);

create table public.enrollments (                   -- học sinh học lớp nào, năm nào
  id              uuid primary key default gen_random_uuid(),
  ma_hs           text not null references public.students(ma_hs) on update cascade,
  class_id        uuid not null references public.classes(id),
  school_year_id  uuid not null references public.school_years(id),
  unique (ma_hs, school_year_id)
);
create index enrollments_class on public.enrollments (class_id);

create table public.assignments (                   -- PHÂN QUYỀN: người × lớp × lĩnh vực
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references public.staff(id) on delete cascade,
  class_id    uuid not null references public.classes(id) on delete cascade,
  area_code   text not null references public.areas(code),
  level       text not null default 'edit' check (level in ('view', 'edit')),
  created_by  uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (staff_id, class_id, area_code)
);
create index assignments_class on public.assignments (class_id);

-- ---------- danh mục lỗi, lịch nghỉ ----------
create table public.violation_types (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  description  text not null default '',
  points       int,                                 -- để trống: dành cho thi đua sau này
  active       boolean not null default true,
  sort_order   int not null default 0
);

create table public.calendar_off (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  session     text,                                 -- null = cả ngày
  class_id    uuid references public.classes(id) on delete cascade,   -- null = toàn trường
  reason      text not null,
  created_by  uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index calendar_off_date on public.calendar_off (date);

-- ---------- điểm danh ----------
create table public.attendance_sessions (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes(id),
  date          date not null,
  session       text not null,                      -- sang | chieu | toi (theo settings)
  status        text not null default 'dang_lam' check (status in ('dang_lam', 'da_gui', 'khong_diem_danh')),
  skip_reason   text,
  submitted_by  uuid references public.staff(id) on delete set null,
  submitted_at  timestamptz,
  unique (class_id, date, session)
);
create index attendance_sessions_date on public.attendance_sessions (date);

create table public.attendance_records (
  session_id   uuid not null references public.attendance_sessions(id) on delete cascade,
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  status       text not null check (status in ('present', 'excused', 'unexcused')),
  scanned_at   timestamptz,
  method       text check (method in ('qr', 'tay')),
  recorded_by  uuid references public.staff(id) on delete set null,
  primary key (session_id, ma_hs)
);

-- ---------- phiếu phép ----------
create table public.leave_requests (
  id           uuid primary key default gen_random_uuid(),
  no           bigint generated always as identity unique,   -- số phiếu hiển thị (#12)
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  class_id     uuid not null references public.classes(id),
  from_date    date not null,
  to_date      date not null,
  reason       text not null,
  status       text not null default 'pending' check (status in ('approved', 'pending', 'rejected', 'cancelled')),
  created_by   uuid references public.staff(id) on delete set null,
  created_at   timestamptz not null default now(),
  approved_by  uuid references public.staff(id) on delete set null,
  approved_at  timestamptz,
  check (to_date >= from_date)
);
create index leave_requests_student on public.leave_requests (ma_hs);
create index leave_requests_class on public.leave_requests (class_id);

-- ---------- giờ ăn ----------
create table public.meal_sessions (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes(id),
  date       date not null,
  meal       text not null,                          -- sang | trua | toi (theo settings)
  closed     boolean not null default false,
  closed_by  uuid references public.staff(id) on delete set null,
  closed_at  timestamptz,
  unique (class_id, date, meal)
);
create index meal_sessions_date on public.meal_sessions (date);

create table public.meal_logs (
  meal_session_id  uuid not null references public.meal_sessions(id) on delete cascade,
  ma_hs            text not null references public.students(ma_hs) on update cascade,
  in_at            timestamptz,
  out_at           timestamptz,
  skipped          boolean not null default false,   -- báo cắt cơm
  recorded_by      uuid references public.staff(id) on delete set null,
  primary key (meal_session_id, ma_hs)
);

-- ---------- vi phạm ----------
create table public.violations (
  id           uuid primary key default gen_random_uuid(),
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  class_id     uuid not null references public.classes(id),   -- lớp tại thời điểm ghi
  type_id      uuid not null references public.violation_types(id),
  date         date not null,
  occurred_at  timestamptz not null default now(),
  note         text not null default '',
  photo_path   text,                                  -- Storage: violation-photos/<class_id>/<id>.jpg
  recorded_by  uuid references public.staff(id) on delete set null
);
create index violations_class_date on public.violations (class_id, date);

-- ---------- nhật ký sửa ----------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  table_name  text not null,
  record_id   text,
  action      text not null,
  old_data    jsonb,
  new_data    jsonb,
  actor       uuid,                                   -- staff.id
  at          timestamptz not null default now()
);
create index audit_log_at on public.audit_log (at desc);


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


-- =====================================================================
-- 003_storage.sql — Kho ảnh bằng chứng vi phạm (riêng tư)
-- Đường dẫn: violation-photos/<class_id>/<tên file>.jpg
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('violation-photos', 'violation-photos', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "violation photos: read" on storage.objects for select to authenticated
  using (bucket_id = 'violation-photos' and public.can('vi_pham', ((storage.foldername(name))[1])::uuid));

create policy "violation photos: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'violation-photos' and public.can('vi_pham', ((storage.foldername(name))[1])::uuid, true));

create policy "violation photos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'violation-photos' and (owner = auth.uid() or public.is_principal()));


-- =====================================================================
-- 004_rpc.sql — Gộp nhiều truy vấn thành 1 lần gọi để web phản hồi nhanh
--
-- Mỗi lần gọi từ trình duyệt tới Supabase mất ~200 ms đường truyền (database chỉ xử lý ~20 ms).
-- Trước đây 1 lượt quét thẻ cần 4–6 lần gọi nối tiếp; các hàm dưới đây làm trọn trong 1 lần.
--
-- Tất cả là SECURITY INVOKER (mặc định): chạy bằng quyền của người gọi, nên RLS ở 002
-- vẫn kiểm tra y như truy vấn thường. Các câu báo lỗi chỉ để người dùng hiểu rõ hơn.
-- =====================================================================

-- ---------- đọc ----------
-- Học sinh đang học của lớp (năm học hiện tại).
create or replace function public.class_roster(p_class uuid) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'ma_hs', s.ma_hs, 'full_name', s.full_name, 'gender', s.gender, 'ethnicity', s.ethnicity,
           'card_version', s.card_version, 'status', s.status) order by s.ma_hs), '[]'::jsonb)
  from enrollments e
  join school_years y on y.id = e.school_year_id and y.is_current
  join students s on s.ma_hs = e.ma_hs and s.status = 'dang_hoc'
  where e.class_id = p_class
$$;

-- Phép đã duyệt còn hiệu lực ngày p_date của học sinh lớp: { ma_hs: phiếu }
create or replace function public.class_leaves_on(p_class uuid, p_date date) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_object_agg(l.ma_hs, jsonb_build_object(
           'id', l.id, 'ma_hs', l.ma_hs, 'from_date', l.from_date, 'to_date', l.to_date, 'reason', l.reason)), '{}'::jsonb)
  from leave_requests l
  join enrollments e on e.ma_hs = l.ma_hs and e.class_id = p_class
  join school_years y on y.id = e.school_year_id and y.is_current
  where l.status = 'approved' and p_date between l.from_date and l.to_date
$$;

-- Lịch nghỉ áp dụng cho lớp. p_session = null: chỉ tính nghỉ CẢ NGÀY (dùng cho giờ ăn).
create or replace function public.class_off_on(p_class uuid, p_date date, p_session text) returns jsonb
language sql stable set search_path = public as $$
  select to_jsonb(o) from calendar_off o
  where o.date = p_date
    and (o.class_id is null or o.class_id = p_class)
    and (o.session is null or (p_session is not null and o.session = p_session))
  order by o.session nulls first
  limit 1
$$;

-- Toàn bộ dữ liệu 1 buổi điểm danh: học sinh, buổi, bản ghi, phép, lịch nghỉ
create or replace function public.att_day(p_class uuid, p_date date, p_session text) returns jsonb
language plpgsql stable set search_path = public as $$
declare s attendance_sessions;
begin
  if not public.can('diem_danh', p_class) then raise exception 'Bạn không có quyền xem điểm danh lớp này.'; end if;
  select * into s from attendance_sessions where class_id = p_class and date = p_date and session = p_session;
  return jsonb_build_object(
    'students', public.class_roster(p_class),
    'session',  case when s.id is null then null else to_jsonb(s) end,
    'records',  coalesce((select jsonb_object_agg(r.ma_hs, jsonb_build_object(
                  'ma_hs', r.ma_hs, 'status', r.status, 'scanned_at', r.scanned_at, 'method', r.method, 'recorded_by', r.recorded_by))
                from attendance_records r where r.session_id = s.id), '{}'::jsonb),
    'leaves',   public.class_leaves_on(p_class, p_date),
    'off',      public.class_off_on(p_class, p_date, p_session));
end $$;

-- Toàn bộ dữ liệu 1 bữa ăn
create or replace function public.meal_day(p_class uuid, p_date date, p_meal text) returns jsonb
language plpgsql stable set search_path = public as $$
declare m meal_sessions;
begin
  if not public.can('gio_an', p_class) then raise exception 'Bạn không có quyền xem giờ ăn lớp này.'; end if;
  select * into m from meal_sessions where class_id = p_class and date = p_date and meal = p_meal;
  return jsonb_build_object(
    'students', public.class_roster(p_class),
    'session',  case when m.id is null then null else to_jsonb(m) end,
    'logs',     coalesce((select jsonb_object_agg(l.ma_hs, jsonb_build_object(
                  'ma_hs', l.ma_hs, 'in_at', l.in_at, 'out_at', l.out_at, 'skipped', l.skipped, 'recorded_by', l.recorded_by))
                from meal_logs l where l.meal_session_id = m.id), '{}'::jsonb),
    'leaves',   public.class_leaves_on(p_class, p_date),
    'off',      public.class_off_on(p_class, p_date, null));
end $$;

-- ---------- ghi ----------
-- Kiểm tra chung trước khi ghi: quyền sửa, khoá cuối ngày, học sinh thuộc lớp
create or replace function public.assert_can_write(p_area text, p_class uuid, p_date date, p_ma text) returns void
language plpgsql stable set search_path = public as $$
begin
  if not public.can(p_area, p_class, true) then raise exception 'Bạn không có quyền thực hiện thao tác này.'; end if;
  if not public.editable_day(p_date) then
    raise exception 'Dữ liệu ngày % đã khoá. Liên hệ Hiệu trưởng nếu cần sửa.', to_char(p_date, 'DD/MM/YYYY');
  end if;
  if p_ma is not null and not exists (
       select 1 from enrollments e join school_years y on y.id = e.school_year_id and y.is_current
       where e.ma_hs = p_ma and e.class_id = p_class) then
    raise exception 'Học sinh % không thuộc lớp này.', p_ma;
  end if;
end $$;

-- Điểm danh 1 học sinh. p_status: 'present' | 'excused' | 'unexcused' | null (xoá đánh dấu / huỷ lượt quét)
-- Trả về { time } khi vừa ghi có mặt, { already } nếu đã có mặt từ trước, {} cho các trường hợp khác.
create or replace function public.att_set(p_class uuid, p_date date, p_session text, p_ma text, p_status text, p_method text default 'tay')
returns jsonb language plpgsql volatile set search_path = public as $$
declare s attendance_sessions; cur attendance_records;
begin
  perform public.assert_can_write('diem_danh', p_class, p_date, p_ma);
  if p_status is not null and p_status not in ('present', 'excused', 'unexcused') then raise exception 'Trạng thái không hợp lệ.'; end if;
  if p_status is not null then
    insert into attendance_sessions (class_id, date, session) values (p_class, p_date, p_session)
      on conflict (class_id, date, session) do nothing;
  end if;
  select * into s from attendance_sessions where class_id = p_class and date = p_date and session = p_session;
  if s.id is null then return '{}'::jsonb; end if;
  if s.status = 'da_gui' then raise exception 'Buổi này đã gửi báo cáo. Bấm “Mở lại” nếu cần sửa.'; end if;
  if s.status = 'khong_diem_danh' then raise exception 'Buổi này đã báo không điểm danh.'; end if;

  if p_status is null then
    delete from attendance_records where session_id = s.id and ma_hs = p_ma;
    return '{}'::jsonb;
  end if;
  if p_status = 'present' then
    select * into cur from attendance_records where session_id = s.id and ma_hs = p_ma;
    if cur.status = 'present' then return jsonb_build_object('already', cur.scanned_at); end if;
    insert into attendance_records (session_id, ma_hs, status, scanned_at, method)
      values (s.id, p_ma, 'present', now(), coalesce(p_method, 'qr'))
      on conflict (session_id, ma_hs) do update set status = 'present', scanned_at = now(), method = excluded.method;
    return jsonb_build_object('time', now());
  end if;
  insert into attendance_records (session_id, ma_hs, status, scanned_at, method)
    values (s.id, p_ma, p_status, null, 'tay')
    on conflict (session_id, ma_hs) do update set status = excluded.status, scanned_at = null, method = 'tay';
  return '{}'::jsonb;
end $$;

-- Giờ ăn 1 học sinh. p_action:
--   'scan' : lần 1 = vào, lần 2 = ra → { dir:'in', time } | { dir:'out', time, in } | { warn:'recent', in } | { warn:'done', in, out }
--   'out'  : cho ra không cần quét (quên thẻ) → { time, in } hoặc {}
--   'undo' : huỷ lượt vào
--   'skip' : bật/tắt cắt cơm
create or replace function public.meal_act(p_class uuid, p_date date, p_meal text, p_ma text, p_action text, p_ignore_recent boolean default false)
returns jsonb language plpgsql volatile set search_path = public as $$
declare m meal_sessions; g meal_logs; found_log boolean; t timestamptz := now();
begin
  perform public.assert_can_write('gio_an', p_class, p_date, p_ma);
  if p_action not in ('scan', 'out', 'undo', 'skip') then raise exception 'Thao tác không hợp lệ.'; end if;
  if p_action in ('scan', 'skip') then
    insert into meal_sessions (class_id, date, meal) values (p_class, p_date, p_meal)
      on conflict (class_id, date, meal) do nothing;
  end if;
  select * into m from meal_sessions where class_id = p_class and date = p_date and meal = p_meal;
  if m.id is null then return '{}'::jsonb; end if;
  if m.closed then raise exception 'Bữa này đã chốt. Bấm “Mở lại” nếu cần sửa.'; end if;
  select * into g from meal_logs where meal_session_id = m.id and ma_hs = p_ma;
  found_log := found;

  if p_action = 'scan' then
    if g.in_at is null then
      insert into meal_logs (meal_session_id, ma_hs, in_at, out_at, skipped) values (m.id, p_ma, t, null, false)
        on conflict (meal_session_id, ma_hs) do update set in_at = t, out_at = null, skipped = false;
      return jsonb_build_object('dir', 'in', 'time', t);
    elsif g.out_at is null then
      if not p_ignore_recent and t - g.in_at < interval '60 seconds' then
        return jsonb_build_object('warn', 'recent', 'in', g.in_at);
      end if;
      update meal_logs set out_at = t where meal_session_id = m.id and ma_hs = p_ma;
      return jsonb_build_object('dir', 'out', 'time', t, 'in', g.in_at);
    end if;
    return jsonb_build_object('warn', 'done', 'in', g.in_at, 'out', g.out_at);
  elsif p_action = 'out' then
    if g.in_at is null or g.out_at is not null then return '{}'::jsonb; end if;
    update meal_logs set out_at = t where meal_session_id = m.id and ma_hs = p_ma;
    return jsonb_build_object('time', t, 'in', g.in_at);
  elsif p_action = 'undo' then
    delete from meal_logs where meal_session_id = m.id and ma_hs = p_ma;
  else -- skip
    if g.in_at is not null then raise exception 'Học sinh đã vào phòng ăn.'; end if;
    if found_log then delete from meal_logs where meal_session_id = m.id and ma_hs = p_ma;
    else insert into meal_logs (meal_session_id, ma_hs, skipped) values (m.id, p_ma, true);
    end if;
  end if;
  return '{}'::jsonb;
end $$;

grant execute on function public.class_roster(uuid), public.class_leaves_on(uuid, date), public.class_off_on(uuid, date, text),
  public.att_day(uuid, date, text), public.meal_day(uuid, date, text), public.assert_can_write(text, uuid, date, text),
  public.att_set(uuid, date, text, text, text, text), public.meal_act(uuid, date, text, text, text, boolean)
  to authenticated, service_role;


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


-- =====================================================================
-- 006_audit_more.sql — Nhật ký đầy đủ hơn + hàm đọc nhật ký cho trang "Nhật ký" của Hiệu trưởng
--
-- Trước đây (002): bảng hoạt động hằng ngày chỉ ghi nhật ký khi XOÁ hoặc khi Hiệu trưởng thao tác.
-- Nay ghi thêm mọi lần SỬA có ý nghĩa của giáo viên, nhưng vẫn bỏ qua thao tác thường lệ để nhật ký
-- không phình to (mỗi ngày ~3.000 lượt quét):
--   attendance_records : đổi trạng thái (có mặt ↔ vắng có phép ↔ vắng không phép)
--   attendance_sessions: mọi đổi trạng thái TRỪ "gửi báo cáo" thường lệ (mở lại, báo/bỏ không điểm danh...)
--   meal_sessions      : mở lại bữa đã chốt
--   meal_logs          : sửa giờ đã ghi (ghi giờ ra lần đầu là thường lệ, không ghi)
--   violations         : mọi lần sửa biên bản
-- Thêm mới bởi giáo viên vẫn không ghi (người ghi, giờ ghi đã lưu ngay trên bản ghi).
-- =====================================================================

create or replace function public.trg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  daily boolean := tg_table_name in ('attendance_sessions', 'attendance_records', 'meal_sessions', 'meal_logs', 'violations');
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  worth boolean := true;
begin
  if daily and not public.is_principal() then
    if tg_op = 'INSERT' then
      worth := false;
    elsif tg_op = 'UPDATE' then
      worth := case tg_table_name
        when 'attendance_records'  then o ->> 'status' is distinct from n ->> 'status'
        when 'attendance_sessions' then o ->> 'status' is distinct from n ->> 'status'
                                        and not (o ->> 'status' = 'dang_lam' and n ->> 'status' = 'da_gui')
        when 'meal_sessions'       then (o ->> 'closed')::boolean and not (n ->> 'closed')::boolean
        when 'meal_logs'           then o ->> 'in_at' is distinct from n ->> 'in_at'
                                        or (o ->> 'out_at' is not null and o ->> 'out_at' is distinct from n ->> 'out_at')
                                        or o ->> 'skipped' is distinct from n ->> 'skipped'
        else true                  -- violations: mọi lần sửa
      end;
    end if;
  end if;
  if not worth then return coalesce(new, old); end if;

  insert into audit_log (table_name, record_id, action, old_data, new_data, actor)
  values (tg_table_name,
          coalesce(n ->> 'id', o ->> 'id', n ->> 'ma_hs', o ->> 'ma_hs', n ->> 'key', o ->> 'key',
                   n ->> 'session_id', o ->> 'session_id', n ->> 'meal_session_id', o ->> 'meal_session_id'),
          lower(tg_op), o, n, public.my_staff_id());
  return coalesce(new, old);
end $$;

-- Lọc nhật ký theo người làm / lớp / học sinh nhanh hơn
create index if not exists audit_log_actor on public.audit_log (actor, at desc);
create index if not exists audit_log_table on public.audit_log (table_name, at desc);

-- ---------- đọc nhật ký (chỉ Hiệu trưởng) ----------
-- Trả kèm ngữ cảnh đã tra sẵn: tên người làm, lớp, học sinh, ngày & buổi/bữa (bản ghi điểm danh / giờ ăn
-- chỉ lưu mã buổi nên phải tra bảng buổi). Phân trang bằng p_before = id nhỏ nhất của trang trước.
create or replace function public.audit_feed(
  p_from date, p_to date,
  p_actor uuid default null, p_tables text[] default null, p_class uuid default null,
  p_before bigint default null, p_limit int default 100)
returns table (id bigint, at timestamptz, table_name text, action text, actor uuid, actor_name text,
               class_id uuid, class_name text, ma_hs text, student_name text, ctx_date date, ctx_slot text,
               old_data jsonb, new_data jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_principal() then raise exception 'Chỉ Hiệu trưởng xem được nhật ký.'; end if;
  return query
  with a as (
    select l.*, coalesce(l.new_data, l.old_data) as d
    from audit_log l
    where l.at >= (p_from::timestamp at time zone 'Asia/Ho_Chi_Minh')
      and l.at <  ((p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
      and (p_actor is null or l.actor = p_actor)
      and (p_tables is null or l.table_name = any (p_tables))
      and (p_before is null or l.id < p_before)
  ),
  x as (
    select a.*,
           coalesce(ats.class_id, ms.class_id,
                    case when a.table_name = 'classes' then (a.d ->> 'id')::uuid else (a.d ->> 'class_id')::uuid end) as cid,
           coalesce(ats.date, ms.date, (a.d ->> 'date')::date, (a.d ->> 'from_date')::date) as dt,
           coalesce(ats.session, ms.meal, a.d ->> 'session', a.d ->> 'meal') as slot
    from a
    left join attendance_sessions ats on a.table_name = 'attendance_records' and ats.id = (a.d ->> 'session_id')::uuid
    left join meal_sessions ms        on a.table_name = 'meal_logs'          and ms.id  = (a.d ->> 'meal_session_id')::uuid
  )
  select x.id, x.at, x.table_name, x.action, x.actor, sf.full_name,
         x.cid, c.name, x.d ->> 'ma_hs', st.full_name, x.dt, x.slot, x.old_data, x.new_data
  from x
  left join staff sf    on sf.id = x.actor
  left join classes c   on c.id = x.cid
  left join students st on st.ma_hs = x.d ->> 'ma_hs'
  where p_class is null or x.cid = p_class
  order by x.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 5000);
end $$;

grant execute on function public.audit_feed(date, date, uuid, text[], uuid, bigint, int) to authenticated;


-- =====================================================================
-- 007_reports.sql — Tính báo cáo ngay trong database (trang "Báo cáo & Excel" của Hiệu trưởng)
--
-- Một tháng điểm danh ~95.000 dòng (1.064 học sinh × 3 buổi × 30 ngày): tải hết về trình duyệt
-- sẽ rất chậm, nên database tính sẵn rồi chỉ trả phần cần thiết.
-- Tất cả là SECURITY INVOKER: chạy bằng quyền người gọi, RLS ở 002 vẫn lọc như truy vấn thường
-- (Hiệu trưởng thấy toàn trường; người khác chỉ thấy lớp được phân công).
--
-- Quy tắc trạng thái giống hệt trên web (statusOf trong js/services/attendance.js):
--   có mặt > có phiếu phép đã duyệt hoặc đánh "có phép" > "không phép" > chưa xác nhận.
-- Không tính: buổi "không điểm danh", buổi / ngày trong lịch nghỉ.
-- =====================================================================

-- Từng học sinh × từng buổi điểm danh đã mở trong khoảng ngày
create or replace function public.report_att_rows(p_from date, p_to date)
returns table (date date, session text, class_id uuid, ma_hs text, status text, leave_no bigint, leave_reason text)
language sql stable set search_path = public as $$
  with ses as (
    select s.id, s.date, s.session, s.class_id
    from attendance_sessions s
    where s.date between p_from and p_to and s.status <> 'khong_diem_danh'
      and not exists (select 1 from calendar_off o
                      where o.date = s.date and (o.session is null or o.session = s.session)
                        and (o.class_id is null or o.class_id = s.class_id))),
  pop as (   -- học sinh đang học của lớp + học sinh đã có bản ghi ở buổi đó (vd đã chuyển lớp sau này)
    select ses.id as sid, e.ma_hs
    from ses
    join enrollments e on e.class_id = ses.class_id
    join school_years y on y.id = e.school_year_id and y.is_current
    join students st on st.ma_hs = e.ma_hs and st.status = 'dang_hoc'
    union
    select r.session_id, r.ma_hs from attendance_records r join ses on ses.id = r.session_id)
  select ses.date, ses.session, ses.class_id, p.ma_hs,
         case when r.status = 'present' then 'present'
              when lv.no is not null or r.status = 'excused' then 'excused'
              when r.status = 'unexcused' then 'unexcused'
              else 'pending' end,
         lv.no, lv.reason
  from pop p
  join ses on ses.id = p.sid
  left join attendance_records r on r.session_id = p.sid and r.ma_hs = p.ma_hs
  left join lateral (
    select l.no, l.reason from leave_requests l
    where l.ma_hs = p.ma_hs and l.status = 'approved' and ses.date between l.from_date and l.to_date
    order by l.from_date limit 1) lv on r.status is distinct from 'present'
$$;

-- Các lượt vắng (có phép / không phép / chưa xác nhận) kèm tên lớp, tên học sinh, phiếu phép
create or replace function public.report_absences(p_from date, p_to date)
returns table (date date, session text, class_name text, grade int, ma_hs text, full_name text,
               status text, leave_no bigint, leave_reason text)
language sql stable set search_path = public as $$
  select a.date, a.session, c.name, c.grade, a.ma_hs, s.full_name, a.status, a.leave_no, a.leave_reason
  from public.report_att_rows(p_from, p_to) a
  join classes c on c.id = a.class_id
  join students s on s.ma_hs = a.ma_hs
  where a.status <> 'present'
$$;

-- Chuyên cần theo lớp: số buổi theo trạng thái báo cáo + số lượt có mặt / vắng
create or replace function public.report_attendance_classes(p_from date, p_to date)
returns table (class_id uuid, class_name text, grade int, homeroom_staff_id uuid,
               sent int, open int, skipped int, present int, excused int, unexcused int, pending int)
language sql stable set search_path = public as $$
  with r as (
    select a.class_id,
           count(*) filter (where a.status = 'present')   as present,
           count(*) filter (where a.status = 'excused')   as excused,
           count(*) filter (where a.status = 'unexcused') as unexcused,
           count(*) filter (where a.status = 'pending')   as pending
    from public.report_att_rows(p_from, p_to) a group by a.class_id),
  s as (
    select x.class_id,
           count(*) filter (where x.status = 'da_gui')          as sent,
           count(*) filter (where x.status = 'dang_lam')        as open,
           count(*) filter (where x.status = 'khong_diem_danh') as skipped
    from attendance_sessions x where x.date between p_from and p_to group by x.class_id)
  select c.id, c.name, c.grade, c.homeroom_staff_id,
         coalesce(s.sent, 0)::int, coalesce(s.open, 0)::int, coalesce(s.skipped, 0)::int,
         coalesce(r.present, 0)::int, coalesce(r.excused, 0)::int, coalesce(r.unexcused, 0)::int, coalesce(r.pending, 0)::int
  from classes c
  join school_years y on y.id = c.school_year_id and y.is_current
  left join s on s.class_id = c.id
  left join r on r.class_id = c.id
$$;

-- Suất ăn: lớp × ngày × bữa → sĩ số, đã ăn, cắt cơm / nghỉ phép, không đến
create or replace function public.report_meals(p_from date, p_to date)
returns table (date date, meal text, class_id uuid, class_name text, grade int,
               total int, ate int, skipped int, absent int, closed boolean)
language sql stable set search_path = public as $$
  with ms as (
    select m.* from meal_sessions m
    where m.date between p_from and p_to
      and not exists (select 1 from calendar_off o
                      where o.date = m.date and o.session is null and (o.class_id is null or o.class_id = m.class_id))),
  pop as (
    select ms.id as mid, e.ma_hs
    from ms
    join enrollments e on e.class_id = ms.class_id
    join school_years y on y.id = e.school_year_id and y.is_current
    join students st on st.ma_hs = e.ma_hs and st.status = 'dang_hoc'
    union
    select l.meal_session_id, l.ma_hs from meal_logs l join ms on ms.id = l.meal_session_id),
  per as (
    select p.mid, p.ma_hs, g.in_at, coalesce(g.skipped, false) as skipped,
           exists (select 1 from leave_requests lr join ms m2 on m2.id = p.mid
                   where lr.ma_hs = p.ma_hs and lr.status = 'approved'
                     and m2.date between lr.from_date and lr.to_date) as on_leave
    from pop p
    left join meal_logs g on g.meal_session_id = p.mid and g.ma_hs = p.ma_hs)
  select ms.date, ms.meal, ms.class_id, c.name, c.grade,
         count(per.ma_hs)::int,
         count(*) filter (where per.in_at is not null)::int,
         count(*) filter (where per.ma_hs is not null and per.in_at is null and (per.skipped or per.on_leave))::int,
         count(*) filter (where per.ma_hs is not null and per.in_at is null and not per.skipped and not per.on_leave)::int,
         ms.closed
  from ms
  join classes c on c.id = ms.class_id
  left join per on per.mid = ms.id
  group by ms.id, ms.date, ms.meal, ms.class_id, c.name, c.grade, ms.closed
$$;

grant execute on function public.report_att_rows(date, date), public.report_absences(date, date),
  public.report_attendance_classes(date, date), public.report_meals(date, date) to authenticated;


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


-- =====================================================================
-- 010_home_visits.sql — VỀ NHÀ CUỐI TUẦN
--
-- Học sinh liên hệ cán bộ quản lý; cán bộ tick tên để xác nhận em đó về nhà vào cuối tuần.
-- Đăng ký được bất cứ ngày nào trong tuần, cho cuối tuần này hoặc cuối tuần sau.
-- 1 dòng home_visits = 1 học sinh về nhà 1 cuối tuần (bỏ tick = xoá dòng).
-- Cuối tuần được gọi theo ngày THỨ BẢY của nó (cột weekend).
--
-- Quyền: lĩnh vực mới 've_nha' trong bảng phân công (nhánh "Về nhà" ở trang Phân công).
--   * Cán bộ quản lý đang phụ trách giờ ăn của lớp nào → được quyền SỬA về nhà ở lớp đó.
--   * GVCN → quyền XEM (giống giờ ăn, vi phạm).
--   * Hiệu trưởng / Phó hiệu trưởng: xem, sửa mọi lớp, mọi cuối tuần.
-- Khoá: giáo viên chỉ sửa cuối tuần này và cuối tuần sau; cuối tuần đã qua chỉ Hiệu trưởng sửa.
-- =====================================================================

insert into public.areas (code, name, sort_order) values ('ve_nha', 'Về nhà cuối tuần', 6)
on conflict (code) do nothing;

-- Thứ bảy của cuối tuần chứa / sắp tới ngày p (T2–T7 → thứ bảy tuần đó; CN → thứ bảy hôm qua)
create or replace function public.weekend_of(p date) returns date
language sql immutable as $$ select p + (6 - extract(isodow from p))::int $$;

create table if not exists public.home_visits (
  id            uuid primary key default gen_random_uuid(),
  weekend       date not null check (extract(isodow from weekend) = 6),   -- thứ bảy
  ma_hs         text not null references public.students(ma_hs) on update cascade,
  class_id      uuid not null references public.classes(id),             -- lớp lúc đăng ký
  confirmed_by  uuid references public.staff(id) on delete set null,
  confirmed_at  timestamptz not null default now(),
  unique (weekend, ma_hs)
);
create index if not exists home_visits_class on public.home_visits (class_id, weekend);
create index if not exists home_visits_weekend on public.home_visits (weekend);

-- cuối tuần còn sửa được không
create or replace function public.home_visit_editable(p_weekend date) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_principal()
      or p_weekend between public.weekend_of(public.today_vn()) and public.weekend_of(public.today_vn()) + 7
$$;

-- tự ghi người xác nhận; học sinh phải đang học đúng lớp đó
create or replace function public.trg_home_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.confirmed_by := public.my_staff_id();
  new.confirmed_at := now();
  if not exists (select 1 from enrollments e join school_years y on y.id = e.school_year_id and y.is_current
                 where e.ma_hs = new.ma_hs and e.class_id = new.class_id) then
    raise exception 'Học sinh này không thuộc lớp đã chọn.';
  end if;
  return new;
end $$;
drop trigger if exists home_visit_stamp on public.home_visits;
create trigger home_visit_stamp before insert or update on public.home_visits
  for each row execute function public.trg_home_visit();

-- nhật ký: ghi mọi lần tick / bỏ tick (ít dòng, Hiệu trưởng cần biết ai xác nhận)
drop trigger if exists audit on public.home_visits;
create trigger audit after insert or update or delete on public.home_visits
  for each row execute function public.trg_audit();

-- ---------- RLS ----------
grant select, insert, update, delete on public.home_visits to authenticated;
grant all on public.home_visits to service_role;
alter table public.home_visits enable row level security;

drop policy if exists hv_read on public.home_visits;
create policy hv_read on public.home_visits for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids('ve_nha'))));
drop policy if exists hv_insert on public.home_visits;
create policy hv_insert on public.home_visits for insert to authenticated
  with check (public.can('ve_nha', class_id, true) and public.home_visit_editable(weekend));
drop policy if exists hv_delete on public.home_visits;
create policy hv_delete on public.home_visits for delete to authenticated
  using (public.can('ve_nha', class_id, true) and public.home_visit_editable(weekend));
drop policy if exists hv_update on public.home_visits;
create policy hv_update on public.home_visits for update to authenticated
  using ((select public.is_principal())) with check ((select public.is_principal()));

-- ---------- phân công ban đầu ----------
-- cán bộ quản lý phụ trách giờ ăn lớp nào → sửa về nhà lớp đó
insert into public.assignments (staff_id, class_id, area_code, level)
  select a.staff_id, a.class_id, 've_nha', 'edit'
  from public.assignments a join public.staff s on s.id = a.staff_id
  where s.staff_type = 'can_bo_quan_ly' and a.area_code = 'gio_an' and a.level = 'edit'
on conflict (staff_id, class_id, area_code) do nothing;
-- GVCN → xem
insert into public.assignments (staff_id, class_id, area_code, level)
  select c.homeroom_staff_id, c.id, 've_nha', 'view'
  from public.classes c join public.school_years y on y.id = c.school_year_id and y.is_current
  where c.homeroom_staff_id is not null
on conflict (staff_id, class_id, area_code) do nothing;

-- Đổi GVCN cho lớp chưa có GVCN: quyền mặc định có thêm "Về nhà" (xem). Phần còn lại giữ như 002.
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
             (p_staff, p_class, 'gio_an', 'view'), (p_staff, p_class, 'vi_pham', 'view'), (p_staff, p_class, 've_nha', 'view')
      on conflict (staff_id, class_id, area_code) do nothing;
  end if;
end $$;


-- =====================================================================
-- 011_home_away.sql — Học sinh VỀ NHÀ CUỐI TUẦN được tính như có phép ở điểm danh và giờ ăn
--
-- Học sinh được xác nhận về nhà cuối tuần W (thứ bảy) vắng từ CHIỀU THỨ SÁU đến hết chủ nhật:
--   * thứ sáu: từ buổi / bữa ghi trong settings.home_visit_start trở đi
--     (mặc định buổi chiều điểm danh, bữa tối giờ ăn) — Hiệu trưởng đổi được trong bảng settings;
--   * thứ bảy, chủ nhật: mọi buổi, mọi bữa.
-- Như phiếu phép: có mặt / đã vào ăn vẫn được ghi bình thường (em về trễ, trở lại sớm).
-- Thứ tự ưu tiên giữ nguyên: có mặt > có phép (phiếu phép, về nhà, đánh "có phép") > không phép > chưa xác nhận.
--
-- Ai điểm danh / quản lý giờ ăn lớp nào cũng cần biết em nào về nhà (kể cả lớp trưởng),
-- nên quyền ĐỌC home_visits mở cho mọi người có phân công ở lớp đó (giống phiếu phép).
-- Quyền SỬA vẫn chỉ theo lĩnh vực 've_nha'.
--
-- Sửa kèm: class_leaves_on trả thêm số phiếu ("no") — trước đây web hiện "Phiếu phép #undefined".
-- =====================================================================

insert into public.settings (key, value) values ('home_visit_start', '{"diem_danh":"chieu","gio_an":"toi"}')
on conflict (key) do nothing;

drop policy if exists hv_read on public.home_visits;
create policy hv_read on public.home_visits for select to authenticated
  using ((select public.is_principal()) or class_id in (select unnest(public.my_class_ids())));

-- Vị trí (1, 2, 3...) của buổi / bữa trong cấu hình. p_kind: 'diem_danh' | 'gio_an'
create or replace function public.slot_ord(p_kind text, p_code text) returns int
language sql stable security definer set search_path = public as $$
  select x.ord::int from settings s, jsonb_array_elements(s.value) with ordinality x(v, ord)
  where s.key = case p_kind when 'diem_danh' then 'attendance_sessions' else 'meals' end
    and x.v ->> 'code' = p_code
$$;

-- Buổi / bữa này có nằm trong thời gian về nhà cuối tuần không (chiều T6 → hết CN)
create or replace function public.home_covers(p_date date, p_kind text, p_slot text) returns boolean
language sql stable security definer set search_path = public as $$
  select case extract(isodow from p_date)::int
    when 6 then true
    when 7 then true
    when 5 then coalesce(public.slot_ord(p_kind, p_slot) >= public.slot_ord(p_kind,
                  coalesce((select value ->> p_kind from settings where key = 'home_visit_start'),
                           case p_kind when 'diem_danh' then 'chieu' else 'toi' end)), false)
    else false end
$$;

-- Học sinh p_ma có về nhà vào buổi / bữa đó không
create or replace function public.is_home(p_ma text, p_date date, p_kind text, p_slot text) returns boolean
language sql stable set search_path = public as $$
  select public.home_covers(p_date, p_kind, p_slot)
     and exists (select 1 from home_visits h where h.weekend = public.weekend_of(p_date) and h.ma_hs = p_ma)
$$;

-- Phép đã duyệt (kèm số phiếu)
create or replace function public.class_leaves_on(p_class uuid, p_date date) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_object_agg(l.ma_hs, jsonb_build_object(
           'id', l.id, 'no', l.no, 'ma_hs', l.ma_hs, 'from_date', l.from_date, 'to_date', l.to_date, 'reason', l.reason)), '{}'::jsonb)
  from leave_requests l
  join enrollments e on e.ma_hs = l.ma_hs and e.class_id = p_class
  join school_years y on y.id = e.school_year_id and y.is_current
  where l.status = 'approved' and p_date between l.from_date and l.to_date
$$;

-- Vắng có lý do của lớp vào 1 buổi / bữa: { ma_hs: phiếu phép | {home:true, reason:'Về nhà cuối tuần'} }
-- Có cả phiếu phép lẫn về nhà thì hiện phiếu phép.
create or replace function public.class_away_on(p_class uuid, p_date date, p_kind text, p_slot text) returns jsonb
language sql stable set search_path = public as $$
  select coalesce((
      select jsonb_object_agg(h.ma_hs, jsonb_build_object('ma_hs', h.ma_hs, 'home', true, 'weekend', h.weekend,
               'reason', 'Về nhà cuối tuần', 'confirmed_by', h.confirmed_by))
      from home_visits h
      join enrollments e on e.ma_hs = h.ma_hs and e.class_id = p_class
      join school_years y on y.id = e.school_year_id and y.is_current
      where public.home_covers(p_date, p_kind, p_slot) and h.weekend = public.weekend_of(p_date)), '{}'::jsonb)
    || public.class_leaves_on(p_class, p_date)
$$;

-- ---------- 1 buổi điểm danh / 1 bữa ăn (như 004, "leaves" nay gồm cả về nhà) ----------
create or replace function public.att_day(p_class uuid, p_date date, p_session text) returns jsonb
language plpgsql stable set search_path = public as $$
declare s attendance_sessions;
begin
  if not public.can('diem_danh', p_class) then raise exception 'Bạn không có quyền xem điểm danh lớp này.'; end if;
  select * into s from attendance_sessions where class_id = p_class and date = p_date and session = p_session;
  return jsonb_build_object(
    'students', public.class_roster(p_class),
    'session',  case when s.id is null then null else to_jsonb(s) end,
    'records',  coalesce((select jsonb_object_agg(r.ma_hs, jsonb_build_object(
                  'ma_hs', r.ma_hs, 'status', r.status, 'scanned_at', r.scanned_at, 'method', r.method, 'recorded_by', r.recorded_by))
                from attendance_records r where r.session_id = s.id), '{}'::jsonb),
    'leaves',   public.class_away_on(p_class, p_date, 'diem_danh', p_session),
    'off',      public.class_off_on(p_class, p_date, p_session));
end $$;

create or replace function public.meal_day(p_class uuid, p_date date, p_meal text) returns jsonb
language plpgsql stable set search_path = public as $$
declare m meal_sessions;
begin
  if not public.can('gio_an', p_class) then raise exception 'Bạn không có quyền xem giờ ăn lớp này.'; end if;
  select * into m from meal_sessions where class_id = p_class and date = p_date and meal = p_meal;
  return jsonb_build_object(
    'students', public.class_roster(p_class),
    'session',  case when m.id is null then null else to_jsonb(m) end,
    'logs',     coalesce((select jsonb_object_agg(l.ma_hs, jsonb_build_object(
                  'ma_hs', l.ma_hs, 'in_at', l.in_at, 'out_at', l.out_at, 'skipped', l.skipped, 'recorded_by', l.recorded_by))
                from meal_logs l where l.meal_session_id = m.id), '{}'::jsonb),
    'leaves',   public.class_away_on(p_class, p_date, 'gio_an', p_meal),
    'off',      public.class_off_on(p_class, p_date, null));
end $$;

-- ---------- tổng hợp toàn trường 1 ngày (như 002, có phép gồm cả về nhà) ----------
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
           (exists (select 1 from leave_requests l where l.ma_hs = st.ma_hs and l.status = 'approved'
                    and p_date between l.from_date and l.to_date)
            or public.is_home(st.ma_hs, p_date, 'diem_danh', g.session)) as on_leave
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
           (exists (select 1 from leave_requests lr where lr.ma_hs = st.ma_hs and lr.status = 'approved'
                    and p_date between lr.from_date and lr.to_date)
            or public.is_home(st.ma_hs, p_date, 'gio_an', g.meal)) as on_leave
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

-- ---------- báo cáo (như 007, có phép gồm cả về nhà) ----------
create or replace function public.report_att_rows(p_from date, p_to date)
returns table (date date, session text, class_id uuid, ma_hs text, status text, leave_no bigint, leave_reason text)
language sql stable set search_path = public as $$
  with ses as (
    select s.id, s.date, s.session, s.class_id
    from attendance_sessions s
    where s.date between p_from and p_to and s.status <> 'khong_diem_danh'
      and not exists (select 1 from calendar_off o
                      where o.date = s.date and (o.session is null or o.session = s.session)
                        and (o.class_id is null or o.class_id = s.class_id))),
  pop as (
    select ses.id as sid, e.ma_hs
    from ses
    join enrollments e on e.class_id = ses.class_id
    join school_years y on y.id = e.school_year_id and y.is_current
    join students st on st.ma_hs = e.ma_hs and st.status = 'dang_hoc'
    union
    select r.session_id, r.ma_hs from attendance_records r join ses on ses.id = r.session_id),
  x as (
    select ses.date, ses.session, ses.class_id, p.ma_hs, r.status as rs, lv.no, lv.reason,
           r.status is distinct from 'present' and public.is_home(p.ma_hs, ses.date, 'diem_danh', ses.session) as home
    from pop p
    join ses on ses.id = p.sid
    left join attendance_records r on r.session_id = p.sid and r.ma_hs = p.ma_hs
    left join lateral (
      select l.no, l.reason from leave_requests l
      where l.ma_hs = p.ma_hs and l.status = 'approved' and ses.date between l.from_date and l.to_date
      order by l.from_date limit 1) lv on r.status is distinct from 'present')
  select x.date, x.session, x.class_id, x.ma_hs,
         case when x.rs = 'present' then 'present'
              when x.no is not null or x.home or x.rs = 'excused' then 'excused'
              when x.rs = 'unexcused' then 'unexcused'
              else 'pending' end,
         x.no, coalesce(x.reason, case when x.home then 'Về nhà cuối tuần' end)
  from x
$$;

create or replace function public.report_meals(p_from date, p_to date)
returns table (date date, meal text, class_id uuid, class_name text, grade int,
               total int, ate int, skipped int, absent int, closed boolean)
language sql stable set search_path = public as $$
  with ms as (
    select m.* from meal_sessions m
    where m.date between p_from and p_to
      and not exists (select 1 from calendar_off o
                      where o.date = m.date and o.session is null and (o.class_id is null or o.class_id = m.class_id))),
  pop as (
    select ms.id as mid, e.ma_hs
    from ms
    join enrollments e on e.class_id = ms.class_id
    join school_years y on y.id = e.school_year_id and y.is_current
    join students st on st.ma_hs = e.ma_hs and st.status = 'dang_hoc'
    union
    select l.meal_session_id, l.ma_hs from meal_logs l join ms on ms.id = l.meal_session_id),
  per as (
    select p.mid, p.ma_hs, g.in_at, coalesce(g.skipped, false) as skipped,
           exists (select 1 from leave_requests lr join ms m2 on m2.id = p.mid
                   where lr.ma_hs = p.ma_hs and lr.status = 'approved'
                     and m2.date between lr.from_date and lr.to_date)
           or exists (select 1 from ms m3 where m3.id = p.mid and public.is_home(p.ma_hs, m3.date, 'gio_an', m3.meal)) as on_leave
    from pop p
    left join meal_logs g on g.meal_session_id = p.mid and g.ma_hs = p.ma_hs)
  select ms.date, ms.meal, ms.class_id, c.name, c.grade,
         count(per.ma_hs)::int,
         count(*) filter (where per.in_at is not null)::int,
         count(*) filter (where per.ma_hs is not null and per.in_at is null and (per.skipped or per.on_leave))::int,
         count(*) filter (where per.ma_hs is not null and per.in_at is null and not per.skipped and not per.on_leave)::int,
         ms.closed
  from ms
  join classes c on c.id = ms.class_id
  left join per on per.mid = ms.id
  group by ms.id, ms.date, ms.meal, ms.class_id, c.name, c.grade, ms.closed
$$;

grant execute on function public.slot_ord(text, text), public.home_covers(date, text, text), public.is_home(text, date, text, text),
  public.class_away_on(uuid, date, text, text) to authenticated, service_role;


-- =====================================================================
-- 012_gate.sql — BẢO VỆ quét thẻ học sinh RA / VÀO CỔNG
--
-- Bảo vệ: staff.staff_type = 'bao_ve'. KHÔNG có phân công lớp nào (database chặn), chỉ làm được
-- 1 việc qua hàm gate_scan: quét lần 1 = học sinh ra cổng, quét lần 2 = học sinh đã trở lại trường.
--   * Học sinh có trong danh sách về nhà cuối tuần này (T6–CN) hoặc có phiếu phép hôm nay → ra luôn.
--   * Không có trong danh sách → báo cho bảo vệ; bảo vệ ghi lý do để cho ra, hoặc không cho ra (không ghi gì).
-- Học sinh đã quét trở lại thì từ buổi / bữa sau giờ trở lại KHÔNG còn tính "về nhà" (có phép, cắt cơm):
-- em là học sinh bình thường. Giờ bắt đầu các buổi / bữa: settings.slot_start (mặc định bên dưới).
-- =====================================================================

alter table public.staff drop constraint staff_staff_type_check;
alter table public.staff add constraint staff_staff_type_check
  check (staff_type in ('giao_vien', 'can_bo_quan_ly', 'lop_truong', 'bao_ve'));
alter table public.staff add constraint staff_guard_check check (staff_type <> 'bao_ve' or role = 'teacher');

insert into public.settings (key, value) values ('slot_start',
  '{"diem_danh":{"sang":"06:00","chieu":"13:00","toi":"18:00"},"gio_an":{"sang":"06:00","trua":"10:30","toi":"16:30"}}')
on conflict (key) do nothing;

create or replace function public.is_guard() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid() and active and staff_type = 'bao_ve')
$$;

-- bảo vệ không nhận phân công lớp / lĩnh vực nào
create or replace function public.trg_guard_assignment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from staff where id = new.staff_id and staff_type = 'bao_ve') then
    raise exception 'Bảo vệ chỉ quét thẻ ra vào cổng, không nhận phân công lớp.';
  end if;
  return new;
end $$;
drop trigger if exists guard_assignment on public.assignments;
create trigger guard_assignment before insert or update on public.assignments
  for each row execute function public.trg_guard_assignment();

-- ---------- lượt ra / vào cổng ----------
create table if not exists public.gate_trips (
  id         uuid primary key default gen_random_uuid(),
  ma_hs      text not null references public.students(ma_hs) on update cascade,
  class_id   uuid not null references public.classes(id),            -- lớp lúc ra cổng
  out_at     timestamptz not null default now(),
  out_by     uuid references public.staff(id) on delete set null,
  basis      text check (basis in ('home', 'leave')),               -- null = ngoài danh sách, xem reason
  reason     text,
  in_at      timestamptz,
  in_by      uuid references public.staff(id) on delete set null,
  check (basis is not null or coalesce(reason, '') <> ''),
  check (in_at is null or in_at >= out_at)
);
create unique index if not exists gate_trips_one_open on public.gate_trips (ma_hs) where in_at is null;
create index if not exists gate_trips_student on public.gate_trips (ma_hs, out_at desc);
create index if not exists gate_trips_out on public.gate_trips (out_at desc);
create index if not exists gate_trips_in on public.gate_trips (in_at desc) where in_at is not null;

grant select, insert, update, delete on public.gate_trips to authenticated;
grant all on public.gate_trips to service_role;
alter table public.gate_trips enable row level security;
-- đọc: BGH, bảo vệ, người có phân công ở lớp. Ghi: chỉ qua hàm gate_scan / gate_undo (hoặc BGH sửa tay).
drop policy if exists gate_read on public.gate_trips;
create policy gate_read on public.gate_trips for select to authenticated
  using ((select public.is_principal()) or (select public.is_guard()) or class_id in (select unnest(public.my_class_ids())));
drop policy if exists gate_write on public.gate_trips;
create policy gate_write on public.gate_trips for all to authenticated
  using ((select public.is_principal())) with check ((select public.is_principal()));

-- nhật ký: chỉ ghi khi huỷ / BGH sửa (lượt quét thường đã có người & giờ trên bản ghi)
drop trigger if exists audit on public.gate_trips;
create trigger audit after update or delete on public.gate_trips
  for each row execute function public.trg_audit();

-- ---------- thời điểm ----------
-- 0h thứ sáu của cuối tuần W (giờ VN)
create or replace function public.weekend_start(p_weekend date) returns timestamptz
language sql immutable as $$ select ((p_weekend - 1)::timestamp at time zone 'Asia/Ho_Chi_Minh') $$;

-- giờ bắt đầu 1 buổi / bữa
create or replace function public.slot_start(p_date date, p_kind text, p_slot text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select (p_date + coalesce(
            (select (value -> p_kind ->> p_slot)::time from settings where key = 'slot_start'),
            case p_slot when 'sang' then time '06:00' when 'trua' then time '10:30' when 'chieu' then time '13:00'
                        else case p_kind when 'gio_an' then time '16:30' else time '18:00' end end)
         )::timestamp at time zone 'Asia/Ho_Chi_Minh'
$$;

-- Về nhà ở buổi / bữa đó? = đã đăng ký về nhà, trong khung chiều T6 → CN,
-- và CHƯA quét trở lại cổng trước giờ bắt đầu buổi / bữa đó.
create or replace function public.is_home(p_ma text, p_date date, p_kind text, p_slot text) returns boolean
language sql stable set search_path = public as $$
  select public.home_covers(p_date, p_kind, p_slot)
     and exists (select 1 from home_visits h where h.weekend = public.weekend_of(p_date) and h.ma_hs = p_ma)
     and not coalesce((
       select t.in_at is not null and t.in_at < public.slot_start(p_date, p_kind, p_slot)
       from gate_trips t
       where t.ma_hs = p_ma
         and t.out_at >= public.weekend_start(public.weekend_of(p_date))
         and t.out_at < public.slot_start(p_date, p_kind, p_slot)
       order by t.out_at desc limit 1), false)
$$;

-- như 011, nhưng dùng is_home (tính cả lúc học sinh đã trở lại)
create or replace function public.class_away_on(p_class uuid, p_date date, p_kind text, p_slot text) returns jsonb
language sql stable set search_path = public as $$
  select coalesce((
      select jsonb_object_agg(h.ma_hs, jsonb_build_object('ma_hs', h.ma_hs, 'home', true, 'weekend', h.weekend,
               'reason', 'Về nhà cuối tuần', 'confirmed_by', h.confirmed_by))
      from home_visits h
      join enrollments e on e.ma_hs = h.ma_hs and e.class_id = p_class
      join school_years y on y.id = e.school_year_id and y.is_current
      where h.weekend = public.weekend_of(p_date) and public.is_home(h.ma_hs, p_date, p_kind, p_slot)), '{}'::jsonb)
    || public.class_leaves_on(p_class, p_date)
$$;

-- học sinh của lớp đang ở ngoài cổng: { ma_hs: {out_at, basis, reason} } (điểm danh hiện "đã ra cổng")
create or replace function public.class_gate_out(p_class uuid) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_object_agg(t.ma_hs, jsonb_build_object('out_at', t.out_at, 'basis', t.basis, 'reason', t.reason)), '{}'::jsonb)
  from gate_trips t
  join enrollments e on e.ma_hs = t.ma_hs and e.class_id = p_class
  join school_years y on y.id = e.school_year_id and y.is_current
  where t.in_at is null
$$;

create or replace function public.att_day(p_class uuid, p_date date, p_session text) returns jsonb
language plpgsql stable set search_path = public as $$
declare s attendance_sessions;
begin
  if not public.can('diem_danh', p_class) then raise exception 'Bạn không có quyền xem điểm danh lớp này.'; end if;
  select * into s from attendance_sessions where class_id = p_class and date = p_date and session = p_session;
  return jsonb_build_object(
    'students', public.class_roster(p_class),
    'session',  case when s.id is null then null else to_jsonb(s) end,
    'records',  coalesce((select jsonb_object_agg(r.ma_hs, jsonb_build_object(
                  'ma_hs', r.ma_hs, 'status', r.status, 'scanned_at', r.scanned_at, 'method', r.method, 'recorded_by', r.recorded_by))
                from attendance_records r where r.session_id = s.id), '{}'::jsonb),
    'leaves',   public.class_away_on(p_class, p_date, 'diem_danh', p_session),
    'gate',     case when p_date = public.today_vn() then public.class_gate_out(p_class) else '{}'::jsonb end,
    'off',      public.class_off_on(p_class, p_date, p_session));
end $$;

-- ---------- quét cổng ----------
create or replace function public.gate_student(p_ma text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ma_hs', s.ma_hs, 'full_name', s.full_name, 'card_version', s.card_version,
                            'status', s.status, 'class_id', c.id, 'class_name', c.name)
  from students s
  join enrollments e on e.ma_hs = s.ma_hs
  join school_years y on y.id = e.school_year_id and y.is_current
  join classes c on c.id = e.class_id
  where s.ma_hs = p_ma
$$;

/*
 * Quét 1 thẻ ở cổng. p_version: phiên bản trên thẻ QR (null = nhập tay mã HS).
 * p_reason: lý do khi học sinh không có trong danh sách. p_force: bỏ qua cảnh báo "vừa quét".
 * Trả về:
 *   {dir:'out', student, basis, reason, at}   ra cổng
 *   {dir:'in',  student, out_at, at}          trở lại trường
 *   {warn:'not_listed', student}              không có trong danh sách → cần lý do
 *   {warn:'recent', student, out_at}          vừa ra cổng chưa tới 2 phút → hỏi lại cho chắc
 *   {warn:'old_card', student}                thẻ cũ đã khoá
 */
create or replace function public.gate_scan(p_ma text, p_version int default null, p_reason text default null, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := public.my_staff_id();
  st jsonb := public.gate_student(trim(p_ma));
  t gate_trips;
  today date := public.today_vn();
  b text;
begin
  if not (public.is_guard() or public.is_principal()) then raise exception 'Chỉ bảo vệ / Ban giám hiệu được quét thẻ ở cổng.'; end if;
  if st is null then raise exception 'Không tìm thấy học sinh có mã %.', trim(p_ma); end if;
  if st ->> 'status' <> 'dang_hoc' then raise exception '% không còn học ở trường.', st ->> 'full_name'; end if;
  if p_version is not null and p_version <> (st ->> 'card_version')::int then
    return jsonb_build_object('warn', 'old_card', 'student', st);
  end if;

  select * into t from gate_trips where ma_hs = st ->> 'ma_hs' and in_at is null;
  if t.id is not null then                                   -- đang ở ngoài → trở lại
    if not p_force and t.out_at > now() - interval '2 minutes' then
      return jsonb_build_object('warn', 'recent', 'student', st, 'out_at', t.out_at);
    end if;
    update gate_trips set in_at = now(), in_by = me where id = t.id returning * into t;
    return jsonb_build_object('dir', 'in', 'student', st, 'out_at', t.out_at, 'at', t.in_at, 'id', t.id);
  end if;

  b := case
    when extract(isodow from today) >= 5
         and exists (select 1 from home_visits h where h.ma_hs = st ->> 'ma_hs' and h.weekend = public.weekend_of(today)) then 'home'
    when exists (select 1 from leave_requests l where l.ma_hs = st ->> 'ma_hs' and l.status = 'approved'
                 and today between l.from_date and l.to_date) then 'leave'
  end;
  if b is null and coalesce(trim(p_reason), '') = '' then
    return jsonb_build_object('warn', 'not_listed', 'student', st);
  end if;
  insert into gate_trips (ma_hs, class_id, out_by, basis, reason)
    values (st ->> 'ma_hs', (st ->> 'class_id')::uuid, me, b, nullif(trim(p_reason), ''))
    returning * into t;
  return jsonb_build_object('dir', 'out', 'student', st, 'basis', b, 'reason', t.reason, 'at', t.out_at, 'id', t.id);
end $$;

-- Huỷ thao tác quét nhầm: bảo vệ huỷ được lượt do chính mình quét trong 10 phút; BGH huỷ mọi lượt.
-- Lượt đã trở lại → huỷ phần "trở lại"; lượt đang ở ngoài → xoá lượt ra.
create or replace function public.gate_undo(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare t gate_trips; me uuid := public.my_staff_id(); bgh boolean := public.is_principal();
begin
  if not (public.is_guard() or bgh) then raise exception 'Bạn không có quyền.'; end if;
  select * into t from gate_trips where id = p_id;
  if t.id is null then raise exception 'Không tìm thấy lượt ra cổng này.'; end if;
  if t.in_at is not null then
    if not bgh and (t.in_by is distinct from me or t.in_at < now() - interval '10 minutes') then
      raise exception 'Chỉ huỷ được lượt do chính bạn quét trong 10 phút. Liên hệ Ban giám hiệu.';
    end if;
    if exists (select 1 from gate_trips x where x.ma_hs = t.ma_hs and x.in_at is null) then
      raise exception 'Học sinh này đang có lượt ra cổng khác.';
    end if;
    update gate_trips set in_at = null, in_by = null where id = t.id;
  else
    if not bgh and (t.out_by is distinct from me or t.out_at < now() - interval '10 minutes') then
      raise exception 'Chỉ huỷ được lượt do chính bạn quét trong 10 phút. Liên hệ Ban giám hiệu.';
    end if;
    delete from gate_trips where id = t.id;
  end if;
end $$;

/*
 * Bảng theo dõi ở cổng (bảo vệ, BGH):
 *   out     — học sinh đang ở ngoài trường (mọi ngày)
 *   back    — đã trở lại kể từ đầu kỳ (T6 nếu hôm nay là T6–CN, còn lại từ 0h hôm nay)
 *   waiting — đăng ký về nhà cuối tuần này nhưng chưa ra cổng
 */
create or replace function public.gate_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.today_vn();
  w date := public.weekend_of(today);
  since timestamptz := least(today::timestamp at time zone 'Asia/Ho_Chi_Minh', public.weekend_start(w));
begin
  if not (public.is_guard() or public.is_principal()) then raise exception 'Bạn không có quyền.'; end if;
  return jsonb_build_object(
    'weekend', w,
    'out', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ma_hs', t.ma_hs, 'full_name', s.full_name, 'class_name', c.name,
              'out_at', t.out_at, 'out_by', t.out_by, 'basis', t.basis, 'reason', t.reason) order by t.out_at desc)
            from gate_trips t join students s on s.ma_hs = t.ma_hs join classes c on c.id = t.class_id
            where t.in_at is null), '[]'::jsonb),
    'back', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ma_hs', t.ma_hs, 'full_name', s.full_name, 'class_name', c.name,
              'out_at', t.out_at, 'in_at', t.in_at, 'in_by', t.in_by, 'basis', t.basis, 'reason', t.reason) order by t.in_at desc)
            from gate_trips t join students s on s.ma_hs = t.ma_hs join classes c on c.id = t.class_id
            where t.in_at >= since), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('ma_hs', h.ma_hs, 'full_name', s.full_name, 'class_name', c.name)
              order by c.grade, c.name, s.full_name)
            from home_visits h
            join students s on s.ma_hs = h.ma_hs
            join enrollments e on e.ma_hs = h.ma_hs join school_years y on y.id = e.school_year_id and y.is_current
            join classes c on c.id = e.class_id
            where h.weekend = w
              and not exists (select 1 from gate_trips t where t.ma_hs = h.ma_hs and t.out_at >= public.weekend_start(w))), '[]'::jsonb));
end $$;

grant execute on function public.is_guard(), public.weekend_start(date), public.slot_start(date, text, text),
  public.class_gate_out(uuid), public.gate_student(text), public.gate_scan(text, int, text, boolean),
  public.gate_undo(uuid), public.gate_board() to authenticated, service_role;
revoke execute on function public.gate_student(text) from public, anon, authenticated;   -- chỉ dùng bên trong gate_scan


-- =====================================================================
-- 013_gate_guard_only.sql — CHỈ BẢO VỆ được quét thẻ ra vào cổng (yêu cầu 2026-12-08).
-- Ban giám hiệu vẫn xem bảng cổng (gate_board) và huỷ lượt quét nhầm (gate_undo), nhưng không quét cho phép về.
-- Phần còn lại của gate_scan giữ nguyên như 012_gate.sql.
-- =====================================================================

create or replace function public.gate_scan(p_ma text, p_version int default null, p_reason text default null, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := public.my_staff_id();
  st jsonb := public.gate_student(trim(p_ma));
  t gate_trips;
  today date := public.today_vn();
  b text;
begin
  if not public.is_guard() then raise exception 'Chỉ bảo vệ được quét thẻ cho học sinh ra vào cổng.'; end if;
  if st is null then raise exception 'Không tìm thấy học sinh có mã %.', trim(p_ma); end if;
  if st ->> 'status' <> 'dang_hoc' then raise exception '% không còn học ở trường.', st ->> 'full_name'; end if;
  if p_version is not null and p_version <> (st ->> 'card_version')::int then
    return jsonb_build_object('warn', 'old_card', 'student', st);
  end if;

  select * into t from gate_trips where ma_hs = st ->> 'ma_hs' and in_at is null;
  if t.id is not null then                                   -- đang ở ngoài → trở lại
    if not p_force and t.out_at > now() - interval '2 minutes' then
      return jsonb_build_object('warn', 'recent', 'student', st, 'out_at', t.out_at);
    end if;
    update gate_trips set in_at = now(), in_by = me where id = t.id returning * into t;
    return jsonb_build_object('dir', 'in', 'student', st, 'out_at', t.out_at, 'at', t.in_at, 'id', t.id);
  end if;

  b := case
    when extract(isodow from today) >= 5
         and exists (select 1 from home_visits h where h.ma_hs = st ->> 'ma_hs' and h.weekend = public.weekend_of(today)) then 'home'
    when exists (select 1 from leave_requests l where l.ma_hs = st ->> 'ma_hs' and l.status = 'approved'
                 and today between l.from_date and l.to_date) then 'leave'
  end;
  if b is null and coalesce(trim(p_reason), '') = '' then
    return jsonb_build_object('warn', 'not_listed', 'student', st);
  end if;
  insert into gate_trips (ma_hs, class_id, out_by, basis, reason)
    values (st ->> 'ma_hs', (st ->> 'class_id')::uuid, me, b, nullif(trim(p_reason), ''))
    returning * into t;
  return jsonb_build_object('dir', 'out', 'student', st, 'basis', b, 'reason', t.reason, 'at', t.out_at, 'id', t.id);
end $$;


-- =====================================================================
-- 014_home_by_gate.sql — VỀ NHÀ chỉ được tính khi BẢO VỆ QUÉT THẺ (yêu cầu 2026-12-08).
--
-- * Cán bộ quản lý tick tên = học sinh ĐƯỢC PHÉP về (danh sách cho bảo vệ). Chỉ tick thì CHƯA tính là về nhà.
-- * Học sinh được tính "về nhà" (vắng có phép, tự cắt cơm) từ buổi / bữa lúc bảo vệ quét RA cổng
--   cho tới trước buổi / bữa lúc bảo vệ quét TRỞ LẠI (chậm nhất hết Chủ nhật của cuối tuần đó).
-- * Quét về nhà cuối tuần LUÔN MỞ: ngày nào trong tuần cũng quét được, nếu em có tên trong danh sách
--   cuối tuần này (weekend_of(hôm nay)).
-- Thay home_covers (khung chiều T6 → CN) bằng thời điểm quét thật. settings.home_visit_start không còn dùng.
-- =====================================================================

-- lượt ra cổng "về nhà" ghi luôn cuối tuần nào (để biết đi về sớm từ thứ mấy vẫn thuộc cuối tuần đó)
alter table public.gate_trips add column if not exists weekend date check (weekend is null or extract(isodow from weekend) = 6);
update public.gate_trips set weekend = public.weekend_of((out_at at time zone 'Asia/Ho_Chi_Minh')::date)
  where basis = 'home' and weekend is null;
alter table public.gate_trips drop constraint if exists gate_trips_home_weekend;
alter table public.gate_trips add constraint gate_trips_home_weekend check (basis is distinct from 'home' or weekend is not null);
create index if not exists gate_trips_home on public.gate_trips (ma_hs, weekend) where basis = 'home';

-- giờ kết thúc 1 buổi / bữa = giờ bắt đầu buổi / bữa kế tiếp trong ngày (buổi cuối: hết ngày)
create or replace function public.slot_end(p_date date, p_kind text, p_slot text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select coalesce((
      select public.slot_start(p_date, p_kind, x.v ->> 'code')
      from settings s, jsonb_array_elements(s.value) with ordinality x(v, ord)
      where s.key = case p_kind when 'diem_danh' then 'attendance_sessions' else 'meals' end
        and x.ord = public.slot_ord(p_kind, p_slot) + 1),
    ((p_date + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh'))
$$;

-- Ra cổng trước mốc này thì buổi / bữa đó tính về nhà:
--   điểm danh — trước khi buổi KẾT THÚC (ra giữa buổi vẫn là vắng có phép buổi đó);
--   giờ ăn    — trước khi bữa BẮT ĐẦU (ra sau giờ ăn thì bữa đó đã ăn / đã nấu, không cắt).
create or replace function public.home_cutoff(p_date date, p_kind text, p_slot text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case p_kind when 'gio_an' then public.slot_start(p_date, p_kind, p_slot) else public.slot_end(p_date, p_kind, p_slot) end
$$;

-- Về nhà ở buổi / bữa đó? = có lượt bảo vệ quét ra cổng "về nhà" trước mốc home_cutoff,
-- chưa quét trở lại trước khi buổi bắt đầu, và buổi đó chưa quá Chủ nhật của cuối tuần.
create or replace function public.is_home(p_ma text, p_date date, p_kind text, p_slot text) returns boolean
language sql stable set search_path = public as $$
  select exists (
    select 1 from gate_trips t
    where t.ma_hs = p_ma and t.basis = 'home'
      and p_date <= t.weekend + 1
      and t.out_at < public.home_cutoff(p_date, p_kind, p_slot)
      and (t.in_at is null or t.in_at > public.slot_start(p_date, p_kind, p_slot)))
$$;

-- vắng có phép của lớp: học sinh về nhà (theo lượt quét cổng) + phiếu phép
create or replace function public.class_away_on(p_class uuid, p_date date, p_kind text, p_slot text) returns jsonb
language sql stable set search_path = public as $$
  select coalesce((
      select jsonb_object_agg(t.ma_hs, jsonb_build_object('ma_hs', t.ma_hs, 'home', true, 'weekend', t.weekend,
               'reason', 'Về nhà cuối tuần', 'out_at', t.out_at, 'in_at', t.in_at))
      from gate_trips t
      join enrollments e on e.ma_hs = t.ma_hs and e.class_id = p_class
      join school_years y on y.id = e.school_year_id and y.is_current
      where t.basis = 'home' and p_date <= t.weekend + 1
        and t.out_at < public.home_cutoff(p_date, p_kind, p_slot)
        and (t.in_at is null or t.in_at > public.slot_start(p_date, p_kind, p_slot))), '{}'::jsonb)
    || public.class_leaves_on(p_class, p_date)
$$;

-- như 013 (chỉ bảo vệ quét), nhưng: về nhà cuối tuần quét được MỌI NGÀY, ghi kèm cuối tuần
create or replace function public.gate_scan(p_ma text, p_version int default null, p_reason text default null, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := public.my_staff_id();
  st jsonb := public.gate_student(trim(p_ma));
  t gate_trips;
  today date := public.today_vn();
  w date := public.weekend_of(public.today_vn());
  b text;
begin
  if not public.is_guard() then raise exception 'Chỉ bảo vệ được quét thẻ cho học sinh ra vào cổng.'; end if;
  if st is null then raise exception 'Không tìm thấy học sinh có mã %.', trim(p_ma); end if;
  if st ->> 'status' <> 'dang_hoc' then raise exception '% không còn học ở trường.', st ->> 'full_name'; end if;
  if p_version is not null and p_version <> (st ->> 'card_version')::int then
    return jsonb_build_object('warn', 'old_card', 'student', st);
  end if;

  select * into t from gate_trips where ma_hs = st ->> 'ma_hs' and in_at is null;
  if t.id is not null then                                   -- đang ở ngoài → trở lại
    if not p_force and t.out_at > now() - interval '2 minutes' then
      return jsonb_build_object('warn', 'recent', 'student', st, 'out_at', t.out_at);
    end if;
    update gate_trips set in_at = now(), in_by = me where id = t.id returning * into t;
    return jsonb_build_object('dir', 'in', 'student', st, 'out_at', t.out_at, 'at', t.in_at, 'id', t.id);
  end if;

  b := case
    when exists (select 1 from home_visits h where h.ma_hs = st ->> 'ma_hs' and h.weekend = w) then 'home'
    when exists (select 1 from leave_requests l where l.ma_hs = st ->> 'ma_hs' and l.status = 'approved'
                 and today between l.from_date and l.to_date) then 'leave'
  end;
  if b is null and coalesce(trim(p_reason), '') = '' then
    return jsonb_build_object('warn', 'not_listed', 'student', st);
  end if;
  insert into gate_trips (ma_hs, class_id, out_by, basis, reason, weekend)
    values (st ->> 'ma_hs', (st ->> 'class_id')::uuid, me, b, nullif(trim(p_reason), ''), case when b = 'home' then w end)
    returning * into t;
  return jsonb_build_object('dir', 'out', 'student', st, 'basis', b, 'reason', t.reason, 'at', t.out_at, 'id', t.id, 'weekend', t.weekend);
end $$;

-- như 012; "chờ ra cổng" = đã được tick cuối tuần này nhưng chưa quét ra (kể cả ra sớm từ đầu tuần)
create or replace function public.gate_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.today_vn();
  w date := public.weekend_of(today);
  since timestamptz := least(today::timestamp at time zone 'Asia/Ho_Chi_Minh', public.weekend_start(w));
begin
  if not (public.is_guard() or public.is_principal()) then raise exception 'Bạn không có quyền.'; end if;
  return jsonb_build_object(
    'weekend', w,
    'out', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ma_hs', t.ma_hs, 'full_name', s.full_name, 'class_name', c.name,
              'out_at', t.out_at, 'out_by', t.out_by, 'basis', t.basis, 'reason', t.reason) order by t.out_at desc)
            from gate_trips t join students s on s.ma_hs = t.ma_hs join classes c on c.id = t.class_id
            where t.in_at is null), '[]'::jsonb),
    'back', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ma_hs', t.ma_hs, 'full_name', s.full_name, 'class_name', c.name,
              'out_at', t.out_at, 'in_at', t.in_at, 'in_by', t.in_by, 'basis', t.basis, 'reason', t.reason) order by t.in_at desc)
            from gate_trips t join students s on s.ma_hs = t.ma_hs join classes c on c.id = t.class_id
            where t.in_at >= since), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('ma_hs', h.ma_hs, 'full_name', s.full_name, 'class_name', c.name)
              order by c.grade, c.name, s.full_name)
            from home_visits h
            join students s on s.ma_hs = h.ma_hs
            join enrollments e on e.ma_hs = h.ma_hs join school_years y on y.id = e.school_year_id and y.is_current
            join classes c on c.id = e.class_id
            where h.weekend = w
              and not exists (select 1 from gate_trips t where t.ma_hs = h.ma_hs
                              and (t.weekend = w or t.out_at >= public.weekend_start(w)))), '[]'::jsonb));
end $$;

grant execute on function public.slot_end(date, text, text), public.home_cutoff(date, text, text), public.is_home(text, date, text, text),
  public.class_away_on(uuid, date, text, text), public.gate_scan(text, int, text, boolean), public.gate_board()
  to authenticated, service_role;


-- =====================================================================
-- 015_card_manager.sql — Thẻ học sinh in tên + SĐT người quản lý học sinh (QLHS) của lớp (yêu cầu 2026-12-10).
--
-- * QLHS của lớp = cán bộ quản lý (staff_type 'can_bo_quan_ly') được phân công cho lớp đó
--   (mỗi lớp hiện có đúng 1 người; nếu nhiều người thì ưu tiên người có quyền sửa Giờ ăn, rồi theo tên).
-- * staff.phone vẫn chỉ Hiệu trưởng đọc được trên bảng staff. Hàm này chỉ trả tên + SĐT của QLHS,
--   và chỉ cho lớp mà người gọi được xem thẻ (Hiệu trưởng / Phó HT: mọi lớp; GVCN: lớp có quyền the_qr).
--   SĐT QLHS vốn được in công khai trên thẻ học sinh.
-- * Tên trường in trên thẻ: "Trường Văn hóa Công an Nhân dân III" (giá trị mẫu cũ "TRƯỜNG NỘI TRÚ").
-- =====================================================================

create or replace function public.card_managers(p_class uuid default null)
returns table (class_id uuid, full_name text, phone text)
language sql stable security definer set search_path = public as $$
  select distinct on (a.class_id) a.class_id, s.full_name, nullif(trim(s.phone), '')
  from assignments a join staff s on s.id = a.staff_id
  where s.staff_type = 'can_bo_quan_ly' and s.active
    and (p_class is null or a.class_id = p_class)
    and public.can('the_qr', a.class_id)
  order by a.class_id, (a.area_code = 'gio_an' and a.level = 'edit') desc, s.full_name
$$;

revoke execute on function public.card_managers(uuid) from public, anon;
grant execute on function public.card_managers(uuid) to authenticated, service_role;

update public.settings set value = '"Trường Văn hóa Công an Nhân dân III"'
where key = 'school_name' and value = '"TRƯỜNG NỘI TRÚ"';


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


commit;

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

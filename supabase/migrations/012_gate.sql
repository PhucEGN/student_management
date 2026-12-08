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

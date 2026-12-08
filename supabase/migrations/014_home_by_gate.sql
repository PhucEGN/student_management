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

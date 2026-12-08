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

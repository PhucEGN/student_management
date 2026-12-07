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

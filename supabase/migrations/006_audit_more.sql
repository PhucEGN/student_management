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

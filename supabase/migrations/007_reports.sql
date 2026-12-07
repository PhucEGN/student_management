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

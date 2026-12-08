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

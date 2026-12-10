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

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

-- Vá cho database đã chạy setup.sql bản đầu: cấp quyền bảng cho service_role (khoá secret).
-- (Bản setup.sql mới đã có sẵn đoạn này.) Chạy nhiều lần không sao.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

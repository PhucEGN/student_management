-- =====================================================================
-- 001_schema.sql — Bảng dữ liệu (xem docs/DATABASE.md)
-- Dùng text + CHECK thay cho enum để dễ thêm giá trị sau này.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- danh mục & cấu hình ----------
create table public.school_years (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,                 -- '2026-2027'
  start_date  date,
  end_date    date,
  is_current  boolean not null default false
);
create unique index school_years_one_current on public.school_years (is_current) where is_current;

create table public.areas (                         -- lĩnh vực phân công
  code        text primary key,                     -- diem_danh, phieu_phep, the_qr, gio_an, vi_pham
  name        text not null,
  sort_order  int  not null default 0
);

create table public.settings (                      -- cấu hình Hiệu trưởng sửa trên web
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- ---------- con người & quyền ----------
create table public.staff (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid unique references auth.users(id) on delete set null,  -- null = chưa có tài khoản
  full_name             text not null,
  email                 text not null unique,
  phone                 text,
  cccd                  text,
  staff_type            text not null default 'giao_vien' check (staff_type in ('giao_vien', 'can_bo_quan_ly')),
  role                  text not null default 'teacher'   check (role in ('principal', 'teacher')),
  position              text,
  subjects              text,
  active                boolean not null default true,
  must_change_password  boolean not null default true,
  created_at            timestamptz not null default now()
);

create table public.classes (
  id                 uuid primary key default gen_random_uuid(),
  school_year_id     uuid not null references public.school_years(id),
  name               text not null,                 -- '6A1'
  grade              int  not null,                 -- 6
  level              text not null check (level in ('tieu_hoc', 'thcs', 'thpt')),
  homeroom_staff_id  uuid references public.staff(id) on delete set null,   -- GVCN (hiển thị)
  unique (school_year_id, name)
);

create table public.students (
  ma_hs         text primary key,
  full_name     text not null,
  gender        text,
  ethnicity     text,                               -- KHÔNG lưu số định danh: app không cần, dữ liệu gốc ở CSDL ngành
  card_version  int  not null default 1,
  status        text not null default 'dang_hoc' check (status in ('dang_hoc', 'da_nghi', 'chuyen_truong')),
  created_at    timestamptz not null default now()
);

create table public.enrollments (                   -- học sinh học lớp nào, năm nào
  id              uuid primary key default gen_random_uuid(),
  ma_hs           text not null references public.students(ma_hs) on update cascade,
  class_id        uuid not null references public.classes(id),
  school_year_id  uuid not null references public.school_years(id),
  unique (ma_hs, school_year_id)
);
create index enrollments_class on public.enrollments (class_id);

create table public.assignments (                   -- PHÂN QUYỀN: người × lớp × lĩnh vực
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references public.staff(id) on delete cascade,
  class_id    uuid not null references public.classes(id) on delete cascade,
  area_code   text not null references public.areas(code),
  level       text not null default 'edit' check (level in ('view', 'edit')),
  created_by  uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (staff_id, class_id, area_code)
);
create index assignments_class on public.assignments (class_id);

-- ---------- danh mục lỗi, lịch nghỉ ----------
create table public.violation_types (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  description  text not null default '',
  points       int,                                 -- để trống: dành cho thi đua sau này
  active       boolean not null default true,
  sort_order   int not null default 0
);

create table public.calendar_off (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  session     text,                                 -- null = cả ngày
  class_id    uuid references public.classes(id) on delete cascade,   -- null = toàn trường
  reason      text not null,
  created_by  uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index calendar_off_date on public.calendar_off (date);

-- ---------- điểm danh ----------
create table public.attendance_sessions (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes(id),
  date          date not null,
  session       text not null,                      -- sang | chieu | toi (theo settings)
  status        text not null default 'dang_lam' check (status in ('dang_lam', 'da_gui', 'khong_diem_danh')),
  skip_reason   text,
  submitted_by  uuid references public.staff(id) on delete set null,
  submitted_at  timestamptz,
  unique (class_id, date, session)
);
create index attendance_sessions_date on public.attendance_sessions (date);

create table public.attendance_records (
  session_id   uuid not null references public.attendance_sessions(id) on delete cascade,
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  status       text not null check (status in ('present', 'excused', 'unexcused')),
  scanned_at   timestamptz,
  method       text check (method in ('qr', 'tay')),
  recorded_by  uuid references public.staff(id) on delete set null,
  primary key (session_id, ma_hs)
);

-- ---------- phiếu phép ----------
create table public.leave_requests (
  id           uuid primary key default gen_random_uuid(),
  no           bigint generated always as identity unique,   -- số phiếu hiển thị (#12)
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  class_id     uuid not null references public.classes(id),
  from_date    date not null,
  to_date      date not null,
  reason       text not null,
  status       text not null default 'pending' check (status in ('approved', 'pending', 'rejected', 'cancelled')),
  created_by   uuid references public.staff(id) on delete set null,
  created_at   timestamptz not null default now(),
  approved_by  uuid references public.staff(id) on delete set null,
  approved_at  timestamptz,
  check (to_date >= from_date)
);
create index leave_requests_student on public.leave_requests (ma_hs);
create index leave_requests_class on public.leave_requests (class_id);

-- ---------- giờ ăn ----------
create table public.meal_sessions (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes(id),
  date       date not null,
  meal       text not null,                          -- sang | trua | toi (theo settings)
  closed     boolean not null default false,
  closed_by  uuid references public.staff(id) on delete set null,
  closed_at  timestamptz,
  unique (class_id, date, meal)
);
create index meal_sessions_date on public.meal_sessions (date);

create table public.meal_logs (
  meal_session_id  uuid not null references public.meal_sessions(id) on delete cascade,
  ma_hs            text not null references public.students(ma_hs) on update cascade,
  in_at            timestamptz,
  out_at           timestamptz,
  skipped          boolean not null default false,   -- báo cắt cơm
  recorded_by      uuid references public.staff(id) on delete set null,
  primary key (meal_session_id, ma_hs)
);

-- ---------- vi phạm ----------
create table public.violations (
  id           uuid primary key default gen_random_uuid(),
  ma_hs        text not null references public.students(ma_hs) on update cascade,
  class_id     uuid not null references public.classes(id),   -- lớp tại thời điểm ghi
  type_id      uuid not null references public.violation_types(id),
  date         date not null,
  occurred_at  timestamptz not null default now(),
  note         text not null default '',
  photo_path   text,                                  -- Storage: violation-photos/<class_id>/<id>.jpg
  recorded_by  uuid references public.staff(id) on delete set null
);
create index violations_class_date on public.violations (class_id, date);

-- ---------- nhật ký sửa ----------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  table_name  text not null,
  record_id   text,
  action      text not null,
  old_data    jsonb,
  new_data    jsonb,
  actor       uuid,                                   -- staff.id
  at          timestamptz not null default now()
);
create index audit_log_at on public.audit_log (at desc);

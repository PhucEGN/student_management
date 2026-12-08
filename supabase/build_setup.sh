#!/usr/bin/env bash
# Gộp các file migration + seed thành supabase/setup.sql (chạy trong 1 transaction).
set -e
cd "$(dirname "$0")"
{
  printf -- "-- =====================================================================\n-- setup.sql — FILE TỰ SINH, đừng sửa trực tiếp. Gộp từ:\n--   migrations/001_schema.sql … 014_home_by_gate.sql, seed/seed.sql\n-- Tạo lại: bash supabase/build_setup.sh\n-- Chạy 1 lần trên database trống (SQL Editor → dán → Run). Lỗi ở đâu cũng huỷ toàn bộ.\n-- =====================================================================\nbegin;\n\n"
  for f in migrations/001_schema.sql migrations/002_security.sql migrations/003_storage.sql migrations/004_rpc.sql migrations/005_staff_only.sql migrations/006_audit_more.sql migrations/007_reports.sql migrations/008_rls_speed.sql migrations/009_class_monitors.sql migrations/010_home_visits.sql migrations/011_home_away.sql migrations/012_gate.sql migrations/013_gate_guard_only.sql migrations/014_home_by_gate.sql seed/seed.sql; do cat "$f"; printf "\n\n"; done
  printf "commit;\n"
} > setup.sql
echo "Đã tạo supabase/setup.sql"

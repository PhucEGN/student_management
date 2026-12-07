/**
 * Điểm truy cập dữ liệu duy nhất cho các service.
 * View KHÔNG BAO GIỜ import file này, chỉ gọi qua services.
 *
 * Bản mock (dữ liệu giả trong trình duyệt) của bước 1 đã được thay bằng Supabase.
 */
export { sb, q, rpc, all, friendly } from './supabase.js';

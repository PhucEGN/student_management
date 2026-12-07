// Chạy 1 hoặc nhiều file SQL thẳng vào database Supabase (thay cho việc dán vào SQL Editor).
//
//   npm run sql -- supabase/migrations/004_rpc.sql
//
// Cần SUPABASE_DB_URL trong scripts/.env: Supabase → nút "Connect" → Session pooler → URI,
// thay [YOUR-PASSWORD] bằng mật khẩu database.
// Mỗi file chạy trong 1 transaction: lỗi ở đâu thì huỷ toàn bộ file đó, database giữ nguyên.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { ROOT, env } from '../tests/_lib.mjs';

const files = process.argv.slice(2);
if (!files.length) { console.error('Cách dùng: npm run sql -- <file.sql> [file2.sql ...]'); process.exit(1); }
const url = env.SUPABASE_DB_URL;
if (!url || url.includes('[YOUR-PASSWORD]')) {
  console.error('Thiếu SUPABASE_DB_URL trong scripts/.env (xem scripts/.env.example).');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await client.connect();
try {
  for (const f of files) {
    const file = path.resolve(ROOT, f);
    const sql = fs.readFileSync(file, 'utf8');
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('commit');
      console.log('✓', path.relative(ROOT, file));
    } catch (e) {
      await client.query('rollback').catch(() => {});
      console.error('✗', path.relative(ROOT, file) + ':', e.message);
      process.exitCode = 1;
      break;
    }
  }
  await client.query("notify pgrst, 'reload schema'"); // API nạp lại danh sách hàm/bảng mới
} finally {
  await client.end();
}

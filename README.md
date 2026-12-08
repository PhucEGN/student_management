# Quản lý học sinh nội trú

Web giúp giáo viên quản lý học sinh nội trú (điểm danh, phiếu phép, thẻ QR, giờ ăn, vi phạm) và giúp Hiệu trưởng nắm tình hình toàn trường.
HTML/CSS/JS thuần, không cần bước build. Đặt trên GitHub Pages, dữ liệu lưu trên Supabase.

- Đặc tả: [docs/SPEC.md](docs/SPEC.md)
- Thiết kế database: [docs/DATABASE.md](docs/DATABASE.md)

## Chạy thử trên máy

Web dùng ES modules nên **không mở trực tiếp file `index.html`** được. Phải chạy qua một máy chủ web:

```bash
python -m http.server 8000
```

Mở http://localhost:8000 và đăng nhập bằng tài khoản Hiệu trưởng cấp. Camera quét QR chạy được trên `localhost` và trên `https` (GitHub Pages).
Web dùng **dữ liệu thật** trên Supabase. Mọi thao tác khi chạy thử đều ghi thẳng vào database.

## Cài đặt Supabase (làm một lần)

| Bước | Việc | Cách làm |
|---|---|---|
| 1 | Tạo bảng, quyền, kho ảnh, dữ liệu danh mục | Dán [supabase/setup.sql](supabase/setup.sql) vào **SQL Editor** rồi bấm Run |
| 2 | Nhập học sinh, cán bộ, lớp, tạo tài khoản | `python scripts/import_excel.py` (cần `scripts/.env`, xem [scripts/.env.example](scripts/.env.example)) |
| 3 | Bật chức năng quản lý tài khoản trên web | Triển khai Edge Function [supabase/functions/admin-users](supabase/functions/admin-users/index.ts) (xem bên dưới) |

Bước 2 xuất danh sách mật khẩu ban đầu vào `scripts/output/tai-khoan-*.csv`. Gửi riêng cho từng người, xong thì xoá file. Mỗi người phải đổi mật khẩu ở lần đăng nhập đầu.

### Triển khai Edge Function `admin-users`

Trang **Tài khoản** của Hiệu trưởng (tạo tài khoản, đặt lại mật khẩu, đổi email, khoá) cần chức năng này vì việc quản lý tài khoản đăng nhập bắt buộc dùng khoá secret, mà khoá đó chỉ được nằm trên máy chủ.

1. Supabase Dashboard → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Đặt tên `admin-users`, dán nội dung file `supabase/functions/admin-users/index.ts`, bấm **Deploy**.
3. Vào phần cài đặt của function, **tắt "Verify JWT"** (function tự kiểm tra người gọi có phải Hiệu trưởng hay không).

Chưa làm bước này thì web vẫn chạy bình thường, chỉ các nút trên trang Tài khoản báo "Chưa cài chức năng quản lý tài khoản".

## Kiểm thử

```bash
npm install     # một lần: cài supabase-js cho Node (chỉ dùng khi test)
npm test        # chạy các service của web bằng tài khoản thật: GVCN, cán bộ quản lý, Hiệu trưởng
npm run test:rls  # gọi thẳng API để thử luật phân quyền của database
npm run test:ui   # mở web trong trình duyệt giả lập, đăng nhập và bấm nút thật
npm run test:reports  # nhật ký + báo cáo: số liệu đúng, file .xlsx tạo được và đọc lại được
npm run test:cards    # thẻ QR: thẻ toàn trường / từng cấp, cấp lại thẻ, dựng PDF bằng dữ liệu thật
npm run test:monitors # lớp trưởng: chỉ điểm danh được lớp mình, mọi thứ khác bị chặn
```

Cả hai bộ test chạy trên **Supabase thật** và cần `scripts/.env` cùng file `scripts/output/tai-khoan-*.csv` (để biết email từng vai trò). Test đăng nhập bằng mã dùng 1 lần tạo từ khoá secret nên **không cần mật khẩu** và không đổi mật khẩu của ai. Test ghi dữ liệu thử vào hôm nay ở lớp 5A1 và tự dọn sạch khi chạy xong.

## Thay đổi database

Viết file mới trong `supabase/migrations/` (đánh số tiếp theo), rồi chạy thẳng vào database:

```bash
npm run sql -- supabase/migrations/005_ten_file.sql
```

Cần `SUPABASE_DB_URL` trong `scripts/.env` (xem `scripts/.env.example`). Mỗi file chạy trong 1 transaction, lỗi thì không thay đổi gì. Sau đó chạy `bash supabase/build_setup.sh` để cập nhật `setup.sql` (dùng khi dựng database mới từ đầu).

## Cấu trúc

```
index.html              khung trang + thư viện (supabase-js, QR) qua CDN
css/                    base (biến màu) · layout · components · print (in thẻ A4)
  fonts/                font Be Vietnam Pro (giấy phép OFL) cho file PDF thẻ học sinh
js/
  config.js             địa chỉ Supabase, khoá publishable, tiền tố mã QR
  main.js               khởi động, điều hướng #hash, chọn chế độ theo vai trò, gom sự kiện
  core/                 session (quyền) · state · utils (giờ VN) · icons · toast
  data/                 supabase.js: nơi DUY NHẤT tạo kết nối, đổi lỗi sang tiếng Việt
  services/             nghiệp vụ, mỗi lĩnh vực 1 file (điểm danh, giờ ăn, phép, vi phạm…)
  components/           khung trang, khung quét camera, bộ nút quét, mẩu HTML dùng chung
  lib/                  vẽ QR, đọc QR từ ảnh, nén ảnh, xuất Excel, xuất PDF thẻ (cardPdf.js)
  views/
    shared/             đăng nhập, đổi mật khẩu
    teacher/            chế độ Giáo viên (GVCN + Cán bộ quản lý)
    admin/              chế độ Hiệu trưởng
supabase/
  migrations/           001 bảng · 002 quyền (RLS, trigger, hàm) · 003 kho ảnh · 004 hàm gộp truy vấn
                        005 chặn tài khoản tự đăng ký · 006 nhật ký · 007 báo cáo
                        008 tăng tốc RLS (giữ nguyên quyền) · 009 tài khoản lớp trưởng (chỉ điểm danh)
  seed/                 danh mục lỗi, cấu hình mặc định
  setup.sql             gộp tất cả để chạy 1 lần (tạo bằng build_setup.sh)
  functions/admin-users Edge Function quản lý tài khoản
scripts/import_excel.py nhập dữ liệu Excel vào Supabase (chạy 1 lần)
tests/                  test chạy trên Supabase thật
docs/                   đặc tả, thiết kế database
demo/                   bản demo gốc (tham khảo)
```

**Nguyên tắc:** view → services → data. View không bao giờ gọi thẳng Supabase.
Luật quan trọng (ai được làm gì, khoá cuối ngày, tự duyệt phép, ai ghi, giờ ghi) nằm **trong database**. Service JS chỉ kiểm tra trước để báo lỗi dễ hiểu, nên dù có ai sửa code trên trình duyệt thì cũng không vượt quyền được.

### Thêm một trang mới

1. Tạo `js/views/teacher/ten-trang.js` (hoặc `admin/`), export object:
   ```js
   export default {
     id: 'ten-trang', title: 'Tên trên menu', icon: 'list', area: 'ma_linh_vuc', // area: chỉ trang giáo viên
     async render(ctx) { return '<h1>…</h1>'; },
     actions: { 'ten-nut'(el, ctx) {} },   // <button data-act="ten-nut">
     submit:  { formId(form, ctx) {} },    // <form id="formId">
     change:  { 'ten'(el, ctx) {} },       // data-change="ten"
     input:   { 'ten'(el, ctx) {} },       // data-input="ten"
     mount(ctx) {}, unmount() {},
   };
   ```
2. Thêm vào mảng trong `js/views/teacher/index.js` (hoặc `admin/index.js`).
3. Lĩnh vực mới: thêm mã vào `AREAS` (`js/core/session.js`) và bảng `areas` trong database.

## Bảo mật

- Thư mục `data/` (Excel thật), `scripts/.env` (khoá secret) và `scripts/output/` (mật khẩu) đã có trong `.gitignore`. **Không đưa lên GitHub.**
- Web chỉ dùng khoá **publishable**, được phép công khai. Khoá **secret** không bao giờ được nằm trong code web.
- Quyền thật được kiểm tra ở database (RLS). Giáo viên không đọc được SĐT/CCCD của cán bộ khác. Database không lưu số định danh học sinh.

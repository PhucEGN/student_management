# Đặc tả hệ thống Quản lý học sinh nội trú

Cập nhật: 05/12/2026 · Trạng thái: đã chốt, chờ triển khai

## 1. Mục tiêu

Web giúp giáo viên quản lý học sinh nội trú hằng ngày (điểm danh, phiếu phép, thẻ QR, giờ ăn, vi phạm) và giúp Hiệu trưởng nắm tình hình toàn trường theo thời gian thực.

- Áp dụng giống nhau cho 3 cấp: Tiểu học (khối 5), THCS (khối 6–9), THPT (khối 10–11). 32 lớp, khoảng 1.064 học sinh.
- Giao diện lấy từ `demo/index.html`. Dùng tốt trên điện thoại (có thanh tab dưới) và máy tính (có thanh bên).
- Năm học hiện tại: 2026–2027.

## 2. Vai trò và quyền

Sau khi đăng nhập, web chuyển sang 1 trong 2 chế độ theo vai trò của tài khoản.

| Vai trò | Chế độ | Ghi chú |
|---|---|---|
| Hiệu trưởng | Hiệu trưởng | Toàn quyền. Mọi chỉnh sửa quan trọng đều do Hiệu trưởng làm. |
| GVCN | Giáo viên | Mặc định được giao: Điểm danh, Phiếu phép, Thẻ QR cho lớp mình chủ nhiệm (sửa); Giờ ăn, Vi phạm, Về nhà (xem) |
| Cán bộ quản lý | Giáo viên | Mặc định được giao: Giờ ăn, Vi phạm, Về nhà cuối tuần cho các lớp ghi trong file phân công |
| Phó hiệu trưởng | Phó hiệu trưởng | Quyền như Hiệu trưởng (cùng `role = 'principal'`). Web chỉ đổi tên chức danh khi cột `position` của cán bộ bắt đầu bằng "Phó hiệu trưởng". |
| Lớp trưởng (học sinh) | Lớp trưởng | Chỉ điểm danh lớp mình (xem "Lớp trưởng" ở mục 4). Ban giám hiệu chọn và cấp ở trang **Lớp trưởng**. |
| Bảo vệ | Bảo vệ | Chỉ quét thẻ ra vào cổng (toàn trường), không phân công lớp. Đăng nhập bằng TÊN ("Lê Văn Khôi" hoặc "levankhoi"), mật khẩu = số điện thoại; không bắt đổi mật khẩu. Tạo bằng `node scripts/tao_bao_ve.mjs "Họ tên|SĐT"`. |
| Giáo viên bộ môn | không có | Không tạo tài khoản |

**Phân công theo người × lớp × lĩnh vực.** Có 6 lĩnh vực: `diem_danh`, `phieu_phep`, `the_qr`, `gio_an`, `vi_pham`, `ve_nha` (Về nhà cuối tuần, thêm 2026-12-08).

- Lần nhập dữ liệu đầu tiên tự tạo phân công mặc định như bảng trên.
- Hiệu trưởng thêm hoặc bớt lĩnh vực, lớp cho từng người trên web.
- Ở chế độ giáo viên, menu chỉ hiện các lĩnh vực người đó được giao. Người có nhiều lớp sẽ có ô chọn lớp.
- Quyền được kiểm tra ở database (Supabase RLS), không chỉ ẩn nút trên giao diện.
- Chỉ tạo tài khoản đăng nhập cho người có phân công.

## 3. Chế độ giáo viên

### 3.1 Điểm danh (GVCN)
- Có 3 buổi mỗi ngày (sáng, chiều, tối), áp dụng cả 7 ngày trong tuần.
- Quét thẻ QR bằng camera, hoặc nhập tay mã HS.
- Học sinh chưa quét được đánh dấu: **Có phép** / **Không lý do**. Học sinh có phiếu phép hợp lệ tự động là Có phép.
- **Gửi báo cáo**: lưu lên Supabase để Hiệu trưởng xem. Không gửi Zalo.
- Nút **Không điểm danh**: áp dụng cho buổi hoặc cả ngày, bắt buộc nhập lý do, Hiệu trưởng nhìn thấy. Ngày nằm trong lịch nghỉ toàn trường thì tự động bỏ qua.

### 3.2 Phiếu phép (GVCN)
- GVCN lập phiếu thay học sinh. Chỉ được lập từ **hôm nay trở đi**.
- Phép ≤ 3 ngày: tự động duyệt. Phép > 3 ngày: chờ Hiệu trưởng duyệt.
- Phép đã duyệt sẽ tự động: Có phép khi điểm danh, cắt cơm khi đến bữa.

### 3.3 Thẻ QR (GVCN, Hiệu trưởng, Phó hiệu trưởng)
- Mã trên thẻ gồm mã HS và phiên bản thẻ.
- **Xuất PDF** (A4 dọc, 10 thẻ/trang, thẻ 8,6 × 5,4 cm theo mẫu thẻ ra vào cổng của trường: logo, ảnh trường, chân thẻ in "QLHS: HỌ TÊN - SĐT: …" = cán bộ quản lý được phân công cho lớp (SĐT nhập ở trang Tài khoản, lấy qua RPC card_managers), phiên bản thẻ v1/v2…; cắt theo viền): cả lớp, các em đang lọc theo ô tìm, hoặc 1 em (nút PDF trên từng thẻ, dùng khi in lại thẻ mất).
- **Báo mất và cấp lại**: tăng phiên bản. Từ đó quét thẻ cũ sẽ báo lỗi. Cấp lại xong web hỏi có tải luôn PDF thẻ mới không.
- Ban giám hiệu có trang Thẻ QR riêng: xem / cấp lại thẻ của mọi lớp, và **in hàng loạt**: 1 file PDF toàn trường hoặc 1 cấp (Tiểu học / THCS / THPT), xếp theo lớp rồi tên. Toàn trường ~1.060 thẻ ≈ 107 trang, ~1 MB, tạo trong ~2 giây.
- PDF tạo ngay trong trình duyệt: jsPDF tải từ CDN khi bấm lần đầu (có SRI), font Be Vietnam Pro để ở `css/fonts/` (giấy phép OFL), mã QR vẽ dạng vector.

### 3.4 Giờ ăn (Cán bộ quản lý)
- Có 3 bữa: sáng, trưa, tối. **Chỉ quét học sinh của lớp được phân công.**
- Quét lần 1 là vào, lần 2 là ra. Cảnh báo khi ở trong phòng ăn quá 30 phút.
- Báo cắt cơm. Học sinh có phép tự động cắt cơm.
- **Chốt bữa**: lưu báo cáo lên Supabase.
- Ngày hoặc buổi nghỉ thì bỏ qua bữa ăn tương ứng.

### 3.5 Vi phạm (Cán bộ quản lý)
- Chọn học sinh (quét thẻ hoặc chọn trong danh sách), chọn loại lỗi, chụp ảnh bằng chứng (nén khoảng 50 KB), ghi chú.
- **Không tính điểm thi đua.** Chỉ ghi nhận và báo cáo vi phạm theo lớp.
- Danh mục lỗi ban đầu nằm trong `supabase/seed/violation_types.sql`. Sau khi nạp, Hiệu trưởng sửa trên web. Lỗi đã có lịch sử thì chỉ "ngừng dùng", không xoá.

### 3.6 Về nhà cuối tuần (Cán bộ quản lý)
- Học sinh được về nhà vào cuối tuần. Học sinh liên hệ cán bộ quản lý; cán bộ tick tên để xác nhận em đó về nhà.
- Đăng ký được **mọi ngày trong tuần**, cho cuối tuần này hoặc cuối tuần sau. Cuối tuần đã qua thì khoá (chỉ Ban giám hiệu sửa).
- Không cần bấm gửi: tick xong là Ban giám hiệu thấy ngay. Có nút chọn / bỏ chọn cả lớp.
- Cuối tuần được gọi theo ngày thứ bảy (T2–T7 → thứ bảy tuần đó; CN → thứ bảy hôm qua).
- Tick tên = **được phép** về; chỉ tick thì **chưa** tính về nhà. Học sinh được tính **vắng có phép** và **tự động cắt cơm** chỉ khi **bảo vệ quét thẻ ra cổng** (014_home_by_gate.sql): điểm danh — từ buổi đang diễn ra lúc quét ra; giờ ăn — từ bữa bắt đầu sau lúc quét ra; tới trước buổi / bữa lúc quét trở lại, chậm nhất hết Chủ nhật. Có mặt / đã vào ăn vẫn ghi bình thường.

### 3.7 Ra vào cổng (Bảo vệ, 012_gate.sql)
- Quét thẻ QR (hoặc chụp ảnh / nhập mã HS): **lần 1 = ra cổng, lần 2 = trở lại trường**.
- Có trong danh sách về nhà cuối tuần này hoặc có phiếu phép hôm nay → quét là ghi ra cổng. Quét về nhà cuối tuần **luôn mở**: ngày nào trong tuần cũng quét được (014), lượt ghi kèm cuối tuần.
- Không có trong danh sách → báo "chưa có trong danh sách được phép về"; bảo vệ chọn / ghi lý do để cho ra, hoặc "Không cho ra" (không ghi gì).
- Đã quét trở lại → từ buổi / bữa bắt đầu sau giờ trở lại không còn tính về nhà (có phép, cắt cơm). Giờ bắt đầu buổi / bữa: settings `slot_start`.
- Thẻ cũ bị khoá; quét lại trong 2 phút phải xác nhận; bảo vệ huỷ được lượt mình quét trong 10 phút (Ban giám hiệu huỷ mọi lượt).
- Camera mở liên tục như giờ ăn; học sinh ngoài danh sách thì chọn lý do / không cho ra ngay trong khung camera.
- Trang theo dõi (theo diễn biến): đăng ký về mà chưa ra cổng → đang ở ngoài → đã trở lại. GVCN thấy "đã ra cổng" khi điểm danh.
- **Chỉ bảo vệ được quét** (013). Ban giám hiệu có trang Ra vào cổng để XEM và huỷ lượt quét nhầm, không quét cho phép về. Trang Về nhà + Excel có giờ ra / trở lại và danh sách ra cổng ngoài danh sách.

### 3.8 Tài khoản cá nhân
- Bắt đổi mật khẩu ở lần đăng nhập đầu tiên. Sau đó tự đổi được bất cứ lúc nào.

## 4. Chế độ Hiệu trưởng

- **Tổng quan hôm nay**: từng lớp × từng buổi đã gửi hay chưa, số có mặt / có phép / không lý do. Tình hình các bữa ăn. Vi phạm mới. Phiếu phép chờ duyệt.
- **Báo cáo vi phạm theo lớp**: lọc theo khoảng ngày, lớp, loại lỗi, học sinh.
- **Duyệt phiếu phép** trên 3 ngày. Lập phép cho ngày đã qua (quyền chỉ Hiệu trưởng có).
- **Sửa dữ liệu ngày cũ.** Mọi lần sửa đều ghi nhật ký: ai, lúc nào, giá trị trước và sau.
- **Lịch nghỉ toàn trường** theo ngày hoặc buổi.
- **Quản lý học sinh**: thêm (nhập mã HS, chặn trùng), sửa, chuyển lớp, đánh dấu đã nghỉ (không xoá).
- **Quản lý lớp, GVCN**.
- **Phân công**: người × lớp × lĩnh vực.
- **Về nhà cuối tuần**: số học sinh về nhà theo từng lớp, danh sách từng lớp, sửa được mọi cuối tuần. Xuất Excel: 1 lớp = chi tiết tên học sinh (về nhà + ở lại); 1 khối hoặc toàn trường = tên lớp kèm số lượng. Cũng có ở trang Báo cáo & Excel.
- **Lớp trưởng**: mỗi lớp chọn 1 học sinh, cấp tài khoản và bật/tắt quyền điểm danh. Lớp trưởng:
  - chỉ có trang Điểm danh của lớp mình đang học: quét QR, đánh dấu vắng có phép / không lý do, gửi báo cáo, mở lại trong ngày;
  - không xem được giờ ăn, phiếu phép, vi phạm, thẻ QR; không báo / huỷ "không điểm danh" (việc của GVCN);
  - GVCN vẫn giữ quyền điểm danh như cũ.
  - Database tự chặn (009): lớp trưởng không nhận được lĩnh vực khác hay lớp khác; học sinh làm lớp trưởng chuyển lớp thì mất quyền lớp cũ.
  - Đổi lớp trưởng: chọn em khác, tài khoản giữ email, nên đặt lại mật khẩu cho em mới. Email tạm `loptruong.<lớp>@demo.local`.
  - Ban đầu (08/12/2026) mỗi lớp được chọn ngẫu nhiên 1 em; mật khẩu ở `scripts/output/lop-truong-*.csv`.
- **Tài khoản**: tạo, đổi email, đặt lại mật khẩu, khoá hoặc mở. Chạy qua Supabase Edge Function.
- **Danh mục lỗi vi phạm**.
- **Xuất Excel** (tạo ngay trên trình duyệt):
  1. Điểm danh theo lớp, theo tháng
  2. Vi phạm
  3. Phiếu phép
  4. Giờ ăn

## 5. Quy tắc nghiệp vụ

1. Học sinh được nhận diện bằng **mã HS**, dùng làm khoá chính. Cấp học suy ra từ khối/lớp, không suy ra từ mã HS.
2. **Khoá cuối ngày** theo giờ Việt Nam (Asia/Ho_Chi_Minh), kiểm tra ở database. Áp dụng cho điểm danh, giờ ăn, vi phạm. Trong ngày giáo viên được sửa. Qua ngày chỉ Hiệu trưởng sửa được.
3. Học sinh đã nghỉ học vẫn giữ lịch sử, không hiện trong danh sách hằng ngày.
4. Không cần chế độ offline (wifi trường ổn định).

## 6. Dữ liệu nguồn và nhập ban đầu

- Các file trong `data/` là dữ liệu thô, **nhập một lần** vào Supabase bằng `scripts/import_excel.py` chạy trên máy cá nhân. Từ đó mọi chỉnh sửa đều làm trên web.
- **`data/` không bao giờ được đưa lên GitHub** (có CCCD, SĐT, số định danh của trẻ vị thành niên).
- Làm sạch khi nhập:
  - Chuẩn hoá dân tộc: `kinh` → `Kinh`, `khmer` → `Khmer`, `hoa` → `Hoa`.
  - Bỏ khoảng trắng thừa trong tên.
  - GVCN gán theo lớp (học sinh thiếu tên GVCN trong file vẫn nhận GVCN của lớp).
  - Bỏ qua cột "Ghi chú" trong file phân công.
- 15 cán bộ quản lý chưa có email: tạo email demo `tenkhongdau@demo.local`. Hiệu trưởng đổi sang email thật trên web khi có.
- Mật khẩu mặc định tạo ngẫu nhiên, khác nhau cho mỗi người. Script xuất ra file danh sách (không đưa lên GitHub) để phát tay.
- **Không nhập số định danh học sinh** (quyết định 2026-12-06): app không cần, dữ liệu gốc đã có trên CSDL ngành.

## 7. Kiến trúc kỹ thuật

- HTML/CSS/JS thuần, chia file bằng ES modules, không cần bước build. Đặt trên **GitHub Pages**, điều hướng bằng `#hash`.
- Backend: **Supabase** (Postgres, Auth, Storage, Edge Functions).
  - Khoá `anon` nằm trong `js/config.js` (được phép công khai).
  - Khoá `service_role` chỉ có trong Edge Function và trong file `.env` cục bộ của script nhập dữ liệu.
- Thư viện qua CDN:
  - `@supabase/supabase-js`
  - `qrcode-generator` (vẽ QR)
  - `jsQR` hoặc BarcodeDetector (đọc QR)
  - SheetJS (xuất Excel)

```
index.html
css/          base.css · layout.css · components.css · print.css
js/
  config.js   main.js
  core/       router · auth · supabase · store · toast · icons · utils
  services/   students · classes · assignments · attendance · leaves · cards · meals · violations · staff · calendar · audit · export
  components/ statCard · studentRow · qrScanner · classPicker · ...
  views/
    teacher/  dashboard · attendance · leaves · cards · meals · violations
    admin/    dashboard · violationsReport · leaves · students · classes · assignments · accounts · violationTypes · calendar · audit
    shared/   login · changePassword
supabase/
  migrations/ 001_schema.sql · 002_rls.sql · 003_functions.sql
  functions/  admin-users/    (Edge Function quản lý tài khoản)
  seed/       violation_types.sql
scripts/      import_excel.py · .env.example
docs/         SPEC.md
```

Nguyên tắc: view không gọi Supabase trực tiếp mà đi qua `services/`. Thêm một lĩnh vực mới gồm 1 service, 1 view, 1 dòng trong router và 1 mã lĩnh vực trong bảng phân công.

## 8. Các bảng dữ liệu chính

> Thiết kế đầy đủ (cột, quan hệ, phân quyền, kịch bản thay đổi) xem tại [DATABASE.md](DATABASE.md). Bảng dưới đây chỉ là tóm tắt.

| Bảng | Nội dung |
|---|---|
| `staff` | id (= auth user), họ tên, email, SĐT, CCCD, role (`principal`/`teacher`), active, must_change_password |
| `classes` | id, tên (6A1), khối, cấp, năm học |
| `students` | ma_hs (PK), họ tên, giới tính, dân tộc, card_version, status |
| `enrollments` | ma_hs, class_id, năm học (học sinh thuộc lớp nào trong năm nào) |
| `assignments` | staff_id, class_id, area (5 lĩnh vực), level (`edit`/`view`) |
| `calendar_off` | ngày, buổi (hoặc cả ngày), phạm vi (toàn trường / lớp), lý do, người tạo |
| `attendance_sessions` | class_id, ngày, buổi, trạng thái (đang làm / đã gửi / không điểm danh), lý do, người gửi, giờ gửi |
| `attendance_records` | session_id, ma_hs, status (`present`/`excused`/`unexcused`), giờ quét, người quét |
| `leave_requests` | ma_hs, từ ngày, đến ngày, lý do, status (`approved`/`pending`/`rejected`/`cancelled`), người tạo, người duyệt |
| `meal_sessions` | class_id, ngày, bữa, đã chốt, người chốt |
| `meal_logs` | meal_session_id, ma_hs, giờ vào, giờ ra, cắt cơm |
| `violation_types` | tên, active, thứ tự (có cột `points` để trống, dành cho nâng cấp sau) |
| `violations` | ma_hs, class_id (lưu lại tại thời điểm ghi), type_id, ngày giờ, ghi chú, đường dẫn ảnh, người ghi |
| `audit_log` | bảng, id bản ghi, hành động, dữ liệu trước/sau, người sửa, thời điểm |

## 9. Lộ trình

1. ✅ Tách demo thành cấu trúc mới, chạy bằng dữ liệu giả, giao diện giữ y như demo. Có 2 chế độ. (Xong 05/12/2026. Đã có sẵn các trang Hiệu trưởng: tổng quan, duyệt phép, báo cáo vi phạm, học sinh, phân công, tài khoản, danh mục lỗi, lịch nghỉ.)
2. ✅ Schema, RLS, danh mục lỗi. Chạy script nhập Excel và tạo tài khoản. (Xong 05/12/2026: 47 cán bộ, 32 lớp, 1064 học sinh, 224 phân công. 48 test phân quyền đạt.)
3. ✅ Đăng nhập thật, đổi mật khẩu, phân công, chọn lớp.
4. ✅ Chuyển từng module sang Supabase: điểm danh → phiếu phép → thẻ QR → giờ ăn → vi phạm. (Xong 05/12/2026, bỏ dữ liệu giả. 70 test chạy service trên Supabase thật đạt. Còn chờ triển khai Edge Function `admin-users` cho trang Tài khoản.)
5. Chế độ Hiệu trưởng: nhật ký, xuất Excel, cấu hình. Triển khai lên GitHub Pages.

## 10. Để sau

Thi đua (theo lớp hoặc phòng), quyền cho Phó Hiệu trưởng, phòng ở, lên lớp và chuyển năm học, chế độ offline, tự xoá ảnh vi phạm cũ.

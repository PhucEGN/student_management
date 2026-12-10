// Test Thẻ QR + xuất PDF trên Supabase THẬT: `npm run test:cards`
// - Hiệu trưởng / Phó hiệu trưởng: lấy thẻ toàn trường + từng cấp, cấp lại thẻ ở lớp bất kỳ, dựng PDF bằng dữ liệu thật.
// - GVCN: không lấy được thẻ toàn trường.
// - jsPDF tải từ CDN đúng như trình duyệt và phải khớp mã SRI trong js/lib/cardPdf.js.
// Tự dọn: trả phiên bản thẻ về như cũ, xoá dòng nhật ký của lần cấp lại thử.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import * as supabaseLib from '@supabase/supabase-js';
import { ROOT, svc, loginToken, loadAccounts, findAccount, tally } from './_lib.mjs';

globalThis.supabase = supabaseLib;
const { session } = await import('../js/core/session.js');
const auth = await import('../js/services/auth.js');
const st = await import('../js/services/students.js');
const cards = await import('../js/services/cards.js');
const { buildCardsPdf, pdfName, PER_PAGE } = await import('../js/lib/cardPdf.js');
const { sb } = await import('../js/data/supabase.js');

async function loginAs(email) {
  const { error } = await sb.auth.verifyOtp({ token_hash: await loginToken(email), type: 'magiclink' });
  if (error) throw error;
  await auth.restore();
}

/** Tải thư viện UMD từ CDN, kiểm tra SRI (nếu có), lưu tạm rồi require → module.exports. */
async function loadUmd(url, sri) {
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  if (sri) {
    const got = 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');
    t.ok(got === sri, 'Mã SRI khớp file trên CDN: ' + url, got);
  }
  const file = path.join(os.tmpdir(), 'sm-test-' + crypto.randomUUID() + '.cjs');
  fs.writeFileSync(file, buf);
  try { return createRequire(import.meta.url)(file); } finally { fs.rmSync(file, { force: true }); }
}

const accounts = loadAccounts();
const t = tally(), ok = t.ok;
const started = new Date().toISOString();
const SRC = fs.readFileSync(path.join(ROOT, 'js/lib/cardPdf.js'), 'utf8');
const [, JSPDF_URL] = SRC.match(/const SRC = '([^']+)'/), [, JSPDF_SRI] = SRC.match(/const SRI = '([^']+)'/);
const QR_URL = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/src="([^"]*qrcode-generator[^"]*)"/)[1];

const principals = (await svc.get('staff?select=email,position&role=eq.principal&active=eq.true&user_id=not.is.null')).data;
const vp = principals.find(p => /^phó hiệu trưởng/i.test(p.position || '')) || principals[0];
const classRow = (await svc.get('classes?select=id,name&name=eq.5A1')).data[0];
let reissued = null;

try {
  const { jsPDF } = await loadUmd(JSPDF_URL, JSPDF_SRI);
  const qrcode = await loadUmd(QR_URL);
  const fonts = Object.fromEntries(['normal:Regular', 'bold:Bold'].map(s => {
    const [style, file] = s.split(':');
    return [style, fs.readFileSync(path.join(ROOT, 'css/fonts/BeVietnamPro-' + file + '.ttf')).toString('base64')];
  }));
  const img = { logo: new Uint8Array(fs.readFileSync(path.join(ROOT, 'css/img/logo-truong.png'))),
    bg: new Uint8Array(fs.readFileSync(path.join(ROOT, 'css/img/nen-the.jpg'))) };

  /* ================= GVCN ================= */
  await loginAs(findAccount(accounts, /^GVCN 5A1$/).email);
  await t.rejects(() => cards.schoolCards(), /Hiệu trưởng/, 'GVCN không lấy được thẻ toàn trường');
  // QLHS in trên thẻ: cán bộ quản lý của lớp (lấy qua RPC, vì GVCN không đọc được SĐT trên bảng staff)
  const ids = (await svc.get(`assignments?select=staff_id&class_id=eq.${classRow.id}`)).data.map(r => r.staff_id);
  const cbql = (await svc.get(`staff?select=full_name,phone&staff_type=eq.can_bo_quan_ly&active=eq.true&id=in.(${ids.join(',')})`)).data[0];
  const mine = await cards.classManager(classRow.id);
  ok(cbql && mine?.full_name === cbql.full_name && (mine.phone || null) === (cbql.phone?.trim() || null), 'GVCN thấy QLHS lớp mình: ' + (mine?.full_name || '(chưa có)'));
  const notMine = (await svc.get('classes?select=id,name&name=neq.' + classRow.name + '&limit=1')).data[0];
  ok(!(await cards.classManager(notMine.id)), 'GVCN không xem được QLHS lớp khác (' + notMine.name + ')');
  ok(cards.qlhsLine(cards.cardData({ ma_hs: '1', card_version: 1, full_name: 'A' }, '5A1', { full_name: 'Huỳnh Minh Chánh', phone: '0939374545' }))
    === 'QLHS: HUỲNH MINH CHÁNH - SĐT: 0939374545', 'Dòng QLHS: "QLHS: HỌ TÊN - SĐT: ..."');
  ok(cards.qlhsLine(cards.cardData({ ma_hs: '1', card_version: 1, full_name: 'A' }, '5A1', null)) === '', 'Lớp chưa có QLHS: để trống');
  await auth.logout();

  /* ================= Phó hiệu trưởng / Hiệu trưởng ================= */
  await loginAs(vp.email);
  console.log('Đăng nhập:', vp.position, '·', session.classes.length, 'lớp');
  const all = await cards.schoolCards();
  let expected = 0;   // API trả tối đa 1000 dòng/lần → đếm theo từng trang
  for (let off = 0, n = 1000; n === 1000; off += 1000) {
    n = (await svc.get('enrollments?select=ma_hs,students!inner(status),school_years!inner(is_current)&students.status=eq.dang_hoc&school_years.is_current=eq.true&order=id&limit=1000&offset=' + off)).data.length;
    expected += n;
  }
  ok(all.length === expected, 'Thẻ toàn trường = số học sinh đang học', [all.length, expected]);
  ok(new Set(all.map(c => c.ma_hs)).size === all.length, 'Không trùng học sinh');
  const order = session.classes.map(c => c.name);
  ok(all.every((c, i) => !i || order.indexOf(all[i - 1].class_name) <= order.indexOf(c.class_name)), 'Xếp theo thứ tự lớp');
  ok(all.every(c => cards.parseCard(c.payload, [{ ma_hs: c.ma_hs, card_version: c.card_version }]).student), 'Mọi mã QR trong PDF quét lại đúng học sinh');

  let sum = 0;
  for (const lv of ['tieu_hoc', 'thcs', 'thpt']) {
    const part = await cards.schoolCards(lv);
    const names = new Set(session.classes.filter(c => c.level === lv).map(c => c.name));
    ok(part.every(c => names.has(c.class_name)), 'Cấp ' + lv + ': chỉ gồm lớp của cấp đó');
    sum += part.length;
  }
  ok(sum === all.length, 'Tổng 3 cấp = toàn trường', [sum, all.length]);
  const noQlhs = [...new Set(all.filter(c => !c.qlhs).map(c => c.class_name))];
  ok(!noQlhs.length, 'Thẻ toàn trường: lớp nào cũng có QLHS', noQlhs);
  console.log('Lớp có SĐT QLHS:', new Set(all.filter(c => c.qlhs_phone).map(c => c.class_name)).size, '/', new Set(all.map(c => c.class_name)).size);

  // xem được lớp không được phân công + cấp lại thẻ
  const list = await st.listByClass(classRow.id);
  ok(list.length > 0, 'Xem được học sinh lớp ' + classRow.name);
  const s = list[0];
  const v = await cards.reissue(s.ma_hs, classRow.id);
  reissued = { ma: s.ma_hs, version: s.card_version };
  ok(v === s.card_version + 1, 'Cấp lại thẻ: phiên bản tăng 1', [s.card_version, v]);
  const after = (await cards.schoolCards()).find(c => c.ma_hs === s.ma_hs);
  ok(after.card_version === v && after.payload.endsWith('|v' + v), 'Thẻ toàn trường dùng phiên bản mới');
  ok(cards.parseCard(cards.qrPayload(s), [{ ...s, card_version: v }]).err, 'Mã QR của thẻ cũ bị từ chối');

  // dựng PDF bằng dữ liệu thật
  const t0 = Date.now();
  const doc = buildCardsPdf(jsPDF, qrcode, fonts, all, cards.cardMeta('Thẻ học sinh toàn trường'), img);
  const bytes = Buffer.from(doc.output('arraybuffer'));
  ok(doc.getNumberOfPages() === Math.ceil(all.length / PER_PAGE), 'Số trang PDF = số thẻ / ' + PER_PAGE, doc.getNumberOfPages());
  ok(bytes.subarray(0, 5).toString() === '%PDF-', 'File là PDF hợp lệ');
  ok(bytes.length < 5e6, 'File PDF toàn trường nhỏ hơn 5 MB', bytes.length);
  const pdfText = bytes.toString('latin1');
  ok(pdfText.includes('/Width 1012'), 'Ảnh nền nhúng đúng kích thước (jsPDF đọc được file JPEG)');
  ok((pdfText.match(/\/Subtype \/Image/g) || []).length <= 3, 'Logo + ảnh nền chỉ nhúng 1 lần cho cả file', (pdfText.match(/\/Subtype \/Image/g) || []).length);
  console.log('PDF toàn trường:', all.length, 'thẻ,', doc.getNumberOfPages(), 'trang,', (bytes.length / 1024).toFixed(0), 'KB,', Date.now() - t0, 'ms');
  const one = buildCardsPdf(jsPDF, qrcode, fonts, [after], cards.cardMeta('1 thẻ'));  // không có ảnh: vẫn dựng được
  ok(one.getNumberOfPages() === 1, 'PDF 1 học sinh: 1 trang');
  ok(pdfName('the-qr', 'Nguyễn Thị Đào', '123') === 'the-qr-Nguyen-Thi-Dao-123.pdf', 'Tên file bỏ dấu');
  await auth.logout();
} finally {
  // chỉ hoàn tác đúng thứ test này đổi: phiên bản thẻ + dòng nhật ký của lần cấp lại
  if (reissued) {
    await svc.patch(`students?ma_hs=eq.${reissued.ma}`, { card_version: reissued.version });
    await svc.del(`audit_log?table_name=eq.students&at=gte.${encodeURIComponent(started)}`);
  }
}
t.done();

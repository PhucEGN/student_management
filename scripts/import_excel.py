"""
Nhập dữ liệu thô từ các file Excel trong data/ vào Supabase (chạy MỘT LẦN, trên máy cá nhân).

    python scripts/import_excel.py --dry-run     # chỉ đọc & kiểm tra, không ghi gì
    python scripts/import_excel.py               # ghi vào Supabase + tạo tài khoản

- Cần scripts/.env (SUPABASE_URL, SUPABASE_SECRET_KEY) và đã chạy supabase/setup.sql.
- Chỉ THÊM bản ghi mới, không ghi đè dữ liệu đã có (chạy lại an toàn).
- Tạo hồ sơ + tài khoản cho: Hiệu trưởng, GVCN, Cán bộ quản lý (theo file phân công).
  Giáo viên bộ môn không được tạo. Cán bộ quản lý chưa có email → email demo @demo.local.
- Mật khẩu mặc định (ngẫu nhiên, mỗi người một mật khẩu) được ghi ra scripts/output/tai-khoan-*.csv
  (thư mục này nằm trong .gitignore). Người dùng phải đổi mật khẩu ở lần đăng nhập đầu.

Chỉ dùng thư viện chuẩn của Python 3.9+.
"""
import argparse, collections, csv, datetime, glob, json, os, re, secrets, sys, unicodedata, zipfile
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}

GVCN_AREAS = {'diem_danh': 'edit', 'phieu_phep': 'edit', 'the_qr': 'edit', 'gio_an': 'view', 'vi_pham': 'view'}
CBQL_AREAS = {'gio_an': 'edit', 'vi_pham': 'edit'}
DEMO_DOMAIN = 'demo.local'


# ---------------------------------------------------------------- tiện ích
def nfc(s):
    return ' '.join(unicodedata.normalize('NFC', str(s or '')).split())


def no_accent(s):
    s = unicodedata.normalize('NFD', s).replace('đ', 'd').replace('Đ', 'D')
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')


def title_word(s):
    s = nfc(s)
    return ' '.join(w[:1].upper() + w[1:].lower() for w in s.split()) if s else None


def digits(s, length=None):
    """Chuỗi số (CCCD, SĐT, số định danh). Bù số 0 đầu nếu Excel làm mất."""
    s = nfc(s)
    if s.endswith('.0'):
        s = s[:-2]
    if not s:
        return None
    if length and s.isdigit() and len(s) == length - 1:
        s = '0' + s
    return s


def password(n=10):
    chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
    return ''.join(secrets.choice(chars) for _ in range(n))


# ---------------------------------------------------------------- đọc xlsx (không cần openpyxl)
def read_xlsx(path):
    z = zipfile.ZipFile(path)
    shared = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
            shared.append(''.join(t.text or '' for t in si.iter('{%s}t' % NS['m'])))
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    sheet = wb.find('m:sheets', NS)[0]
    target = rels[sheet.get('{%s}id' % NS['r'])].lstrip('/')
    target = target if target.startswith('xl/') else 'xl/' + target
    rows = []
    for row in ET.fromstring(z.read(target)).findall('.//m:sheetData/m:row', NS):
        vals = {}
        for c in row.findall('m:c', NS):
            col = 0
            for ch in re.match(r'[A-Z]+', c.get('r')).group():
                col = col * 26 + ord(ch) - 64
            v, t = c.find('m:v', NS), c.get('t')
            if t == 's' and v is not None:
                val = shared[int(v.text)]
            elif t == 'inlineStr':
                val = ''.join(x.text or '' for x in c.iter('{%s}t' % NS['m']))
            else:
                val = v.text if v is not None else ''
            vals[col - 1] = val
        rows.append([vals.get(i, '') for i in range(max(vals) + 1)] if vals else [])
    return rows


def as_dicts(rows, header_row=0):
    head = [nfc(h) for h in rows[header_row]]
    return [dict(zip(head, r)) for r in rows[header_row + 1:] if any(nfc(x) for x in r)]


# ---------------------------------------------------------------- đọc & làm sạch dữ liệu
def load(data_dir):
    def one(pattern):
        files = glob.glob(os.path.join(data_dir, pattern))
        if not files:
            sys.exit(f'Không tìm thấy file {pattern} trong {data_dir}')
        return sorted(files)[-1]

    warnings = []

    # giáo viên
    teachers = {}
    for r in as_dicts(read_xlsx(one('danh_sach_giao_vien*.xlsx'))):
        name = nfc(r.get('Họ và tên'))
        if name:
            teachers[name] = r

    # học sinh
    students, classes = {}, {}
    for f in sorted(glob.glob(os.path.join(data_dir, 'DS Học sinh*.xlsx'))):
        for r in as_dicts(read_xlsx(f)):
            ma = digits(r.get('Mã HS'))
            cls = nfc(r.get('Lớp')).upper()
            if not ma or not cls:
                warnings.append(f'{os.path.basename(f)}: bỏ qua dòng thiếu mã HS/lớp: {r}')
                continue
            if ma in students:
                warnings.append(f'Mã HS {ma} bị trùng, giữ dòng đầu tiên')
                continue
            m = re.search(r'\d+', nfc(r.get('Khối')) or cls)
            grade = int(m.group()) if m else int(re.match(r'\d+', cls).group())
            students[ma] = {
                'ma_hs': ma, 'full_name': nfc(r.get('Học sinh')), 'gender': nfc(r.get('Giới tính')) or None,
                'ethnicity': title_word(r.get('Dân tộc')),   # cố ý KHÔNG đọc cột "Số định danh"
                'class': cls,
            }
            c = classes.setdefault(cls, {'name': cls, 'grade': grade, 'gvcn': collections.Counter()})
            g = nfc(r.get('GVCN'))
            if g:
                c['gvcn'][g] += 1

    for c in classes.values():
        c['level'] = 'tieu_hoc' if c['grade'] <= 5 else 'thcs' if c['grade'] <= 9 else 'thpt'
        c['homeroom'] = c['gvcn'].most_common(1)[0][0] if c['gvcn'] else None
        if not c['homeroom']:
            warnings.append(f'Lớp {c["name"]} không có GVCN')
        elif c['homeroom'] not in teachers:
            warnings.append(f'GVCN "{c["homeroom"]}" của lớp {c["name"]} không có trong danh sách giáo viên')

    # phân công cán bộ quản lý
    rows = read_xlsx(one('danh-sach-phan-cong*.xlsx'))
    hdr = next(i for i, r in enumerate(rows) if r and nfc(r[0]).upper() == 'TT')
    managers = collections.OrderedDict()
    for r in rows[hdr + 1:]:
        if len(r) < 3 or not nfc(r[1]):
            continue
        cls, name = nfc(r[1]).upper(), nfc(r[2])
        if cls not in classes:
            warnings.append(f'Phân công: lớp {cls} không có học sinh')
            continue
        managers.setdefault(name, []).append(cls)

    # ---- danh sách cán bộ cần tạo ----
    staff = collections.OrderedDict()   # email -> row
    used = set()

    def add(row):
        if row['email'] in staff:
            return staff[row['email']]
        staff[row['email']] = row
        used.add(row['email'])
        return row

    def from_teacher(name, role='teacher'):
        t = teachers[name]
        email = nfc(t.get('Email')).lower()
        if not email:
            email = demo_email(name)
            warnings.append(f'{name} không có email trong file, dùng email demo {email}')
        return add({
            'full_name': name, 'email': email, 'phone': digits(t.get('Số điện thoại'), 10), 'cccd': digits(t.get('Mã định danh (CCCD)'), 12),
            'staff_type': 'giao_vien', 'role': role, 'position': nfc(t.get('Chức vụ')) or None,
            'subjects': nfc(t.get('Môn học giảng dạy')) or None, 'classes': [],
        })

    def demo_email(name):
        base = '.'.join(no_accent(name).lower().split())
        email, i = f'{base}@{DEMO_DOMAIN}', 2
        while email in used:
            email, i = f'{base}{i}@{DEMO_DOMAIN}', i + 1
        return email

    principals = [n for n, t in teachers.items() if no_accent(nfc(t.get('Chức vụ'))).lower() == 'hieu truong']
    if len(principals) != 1:
        warnings.append(f'Tìm thấy {len(principals)} Hiệu trưởng trong file giáo viên: {principals}')
    for n in principals:
        from_teacher(n, 'principal')['label'] = 'Hiệu trưởng'

    for c in sorted(classes.values(), key=lambda c: (c['grade'], c['name'])):
        if c['homeroom'] in teachers:
            row = from_teacher(c['homeroom'])
            row['classes'].append(c['name'])
            row['label'] = 'GVCN ' + ', '.join(row['classes'])

    for name, cls_list in managers.items():
        t = teachers.get(name)
        row = from_teacher(name) if t else add({
            'full_name': name, 'email': demo_email(name), 'phone': None, 'cccd': None,
            'staff_type': 'can_bo_quan_ly', 'role': 'teacher', 'position': None, 'subjects': None, 'classes': [],
        })
        row['manages'] = cls_list
        row['label'] = (row.get('label', '') + ' · ' if row.get('label') else '') + 'Quản lý ' + ', '.join(cls_list)

    return {'teachers': teachers, 'students': students, 'classes': classes, 'staff': staff, 'warnings': warnings}


# ---------------------------------------------------------------- Supabase REST
class Supa:
    def __init__(self, url, key):
        self.url, self.key = url.rstrip('/'), key

    def call(self, method, path, body=None, params=None, prefer=None):
        q = ('?' + urllib.parse.urlencode(params, safe=',.()*')) if params else ''
        headers = {'apikey': self.key, 'Authorization': 'Bearer ' + self.key, 'Content-Type': 'application/json'}
        if prefer:
            headers['Prefer'] = prefer
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.url + path + q, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                txt = resp.read().decode()
                return json.loads(txt) if txt else None
        except urllib.error.HTTPError as e:
            sys.exit(f'\nLỖI {method} {path} → HTTP {e.code}: {e.read().decode()}')

    def select(self, table, params):
        return self.call('GET', f'/rest/v1/{table}', params=params)

    def insert_new(self, table, rows, on_conflict, batch=500):
        """Chỉ thêm dòng mới, bỏ qua dòng đã tồn tại."""
        for i in range(0, len(rows), batch):
            self.call('POST', f'/rest/v1/{table}', rows[i:i + batch], {'on_conflict': on_conflict},
                      'resolution=ignore-duplicates,return=minimal')

    def update(self, table, match, patch):
        self.call('PATCH', f'/rest/v1/{table}', patch, match, 'return=minimal')

    def auth_users(self):
        users, page = {}, 1
        while True:
            r = self.call('GET', '/auth/v1/admin/users', params={'page': page, 'per_page': 1000})
            for u in r.get('users', []):
                users[(u.get('email') or '').lower()] = u
            if len(r.get('users', [])) < 1000:
                return users
            page += 1

    def create_user(self, email, pw, name):
        return self.call('POST', '/auth/v1/admin/users', {'email': email, 'password': pw, 'email_confirm': True, 'user_metadata': {'full_name': name}})


def env():
    path = os.path.join(ROOT, 'scripts', '.env')
    if not os.path.exists(path):
        sys.exit('Thiếu scripts/.env (xem scripts/.env.example)')
    vals = {}
    for line in open(path, encoding='utf-8'):
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            vals[k.strip()] = v.strip()
    return vals


# ---------------------------------------------------------------- chạy
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', default=os.path.join(ROOT, 'data'), help='thư mục chứa file Excel')
    ap.add_argument('--dry-run', action='store_true', help='chỉ đọc và kiểm tra, không ghi gì')
    ap.add_argument('--skip-accounts', action='store_true', help='không tạo tài khoản đăng nhập')
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')

    d = load(a.data)
    st, cl, sf = d['students'], d['classes'], d['staff']
    lv = collections.Counter(c['level'] for c in cl.values())
    print(f'Học sinh: {len(st)} · Lớp: {len(cl)} (tiểu học {lv["tieu_hoc"]}, THCS {lv["thcs"]}, THPT {lv["thpt"]})')
    print(f'Cán bộ sẽ tạo: {len(sf)} (Hiệu trưởng {sum(r["role"] == "principal" for r in sf.values())}, '
          f'GVCN {sum(bool(r["classes"]) for r in sf.values())}, '
          f'cán bộ quản lý {sum(bool(r.get("manages")) for r in sf.values())})')
    print(f'Dân tộc sau chuẩn hoá: {dict(collections.Counter(s["ethnicity"] for s in st.values()))}')
    for w in d['warnings']:
        print('  ! ' + w)
    if a.dry_run:
        print('\n--dry-run: không ghi gì. Danh sách cán bộ:')
        for r in sf.values():
            print(f'  {r["full_name"]:<28} {r["email"]:<45} {r.get("label", "")}')
        return

    e = env()
    db = Supa(e['SUPABASE_URL'], e['SUPABASE_SECRET_KEY'])
    year = db.select('school_years', {'select': 'id,name', 'is_current': 'eq.true'})
    if not year:
        sys.exit('Chưa có năm học hiện tại. Hãy chạy supabase/setup.sql trước.')
    year_id = year[0]['id']
    print(f'\nNăm học: {year[0]["name"]}')

    # 1. cán bộ
    db.insert_new('staff', [{k: r[k] for k in ('full_name', 'email', 'phone', 'cccd', 'staff_type', 'role', 'position', 'subjects')}
                            for r in sf.values()], 'email')
    staff_ids = {s['email']: s for s in db.select('staff', {'select': 'id,email,user_id,full_name'})}
    print(f'✓ cán bộ: {len(staff_ids)}')

    # 2. lớp
    name_to_email = {r['full_name']: em for em, r in sf.items()}
    db.insert_new('classes', [{
        'school_year_id': year_id, 'name': c['name'], 'grade': c['grade'], 'level': c['level'],
        'homeroom_staff_id': staff_ids[name_to_email[c['homeroom']]]['id'] if c['homeroom'] in name_to_email else None,
    } for c in cl.values()], 'school_year_id,name')
    class_ids = {c['name']: c['id'] for c in db.select('classes', {'select': 'id,name', 'school_year_id': f'eq.{year_id}'})}
    print(f'✓ lớp: {len(class_ids)}')

    # 3. học sinh + ghi danh
    db.insert_new('students', [{k: s[k] for k in ('ma_hs', 'full_name', 'gender', 'ethnicity')} for s in st.values()], 'ma_hs')
    db.insert_new('enrollments', [{'ma_hs': s['ma_hs'], 'class_id': class_ids[s['class']], 'school_year_id': year_id} for s in st.values()],
                  'ma_hs,school_year_id')
    print(f'✓ học sinh: {len(st)}')

    # 4. phân công mặc định
    asg = []
    for em, r in sf.items():
        sid = staff_ids[em]['id']
        for c in r['classes']:
            asg += [{'staff_id': sid, 'class_id': class_ids[c], 'area_code': k, 'level': v} for k, v in GVCN_AREAS.items()]
        for c in r.get('manages', []):
            asg += [{'staff_id': sid, 'class_id': class_ids[c], 'area_code': k, 'level': v} for k, v in CBQL_AREAS.items()]
    # cùng người × lớp × lĩnh vực: giữ quyền cao hơn
    best = {}
    for x in asg:
        key = (x['staff_id'], x['class_id'], x['area_code'])
        if key not in best or x['level'] == 'edit':
            best[key] = x
    db.insert_new('assignments', list(best.values()), 'staff_id,class_id,area_code')
    print(f'✓ phân công: {len(best)}')

    # 5. tài khoản đăng nhập
    if a.skip_accounts:
        return print('Bỏ qua tạo tài khoản (--skip-accounts).')
    existing = db.auth_users()
    created = []
    for em, r in sf.items():
        s = staff_ids[em]
        if s['user_id']:
            continue
        u = existing.get(em)
        pw = None
        if not u:
            pw = password()
            u = db.create_user(em, pw, r['full_name'])
        db.update('staff', {'id': f'eq.{s["id"]}'}, {'user_id': u['id'], 'must_change_password': True})
        created.append((r['full_name'], r.get('label', ''), em, pw or '(tài khoản đã có, giữ mật khẩu cũ)'))
    print(f'✓ tài khoản mới: {len(created)}')

    if created:
        out_dir = os.path.join(ROOT, 'scripts', 'output')
        os.makedirs(out_dir, exist_ok=True)
        out = os.path.join(out_dir, 'tai-khoan-' + datetime.datetime.now().strftime('%Y%m%d-%H%M') + '.csv')
        with open(out, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f)
            w.writerow(['Họ tên', 'Vai trò', 'Email đăng nhập', 'Mật khẩu mặc định'])
            w.writerows(created)
        print(f'\nDanh sách mật khẩu: {out}\n(KHÔNG đưa lên GitHub. Phát riêng cho từng người, họ sẽ phải đổi ở lần đăng nhập đầu.)')


if __name__ == '__main__':
    main()

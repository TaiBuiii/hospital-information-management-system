# HIS – Hồ sơ bệnh án điện tử ngoại trú

Ứng dụng quản lý khám ngoại trú: tiếp đón → đo sinh hiệu → khám, chẩn đoán → cận lâm sàng → kê đơn → xử trí → báo cáo.
Giao diện tiếng Việt và tiếng Anh, 5 vai trò: quản trị, lễ tân, điều dưỡng, bác sĩ, kỹ thuật viên cận lâm sàng.

> Chỉ dùng cho demo và học tập. **Không nhập dữ liệu bệnh nhân thật.**

## Chạy bằng Docker

Cần Docker Desktop.

```bash
docker compose up -d --build
```

Mở http://127.0.0.1:8090. Lần đầu chạy sẽ tự tạo bảng, danh mục và dữ liệu demo.

| Tài khoản | Vai trò | Mật khẩu |
|---|---|---|
| `admin` | Quản trị | `admin123` |
| `letan` | Lễ tân | `demo123` |
| `dieuduong` | Điều dưỡng | `demo123` |
| `bsnoi`, `bstim`, `bsnhi` | Bác sĩ khoa Nội, Tim mạch, Nhi | `demo123` |
| `ktvxn` | Kỹ thuật viên xét nghiệm | `demo123` |
| `ktvcdha` | Kỹ thuật viên chẩn đoán hình ảnh | `demo123` |

Các mật khẩu này chỉ dành cho máy cá nhân. Muốn đổi thì sao chép `.env.example` thành `.env` rồi sửa.

Dừng: `docker compose down`. Thêm `-v` nếu muốn **xóa luôn dữ liệu**.

## Chạy để phát triển

Cần [uv](https://docs.astral.sh/uv/) và Node.js 22.

```bash
docker compose up -d db
```

```bash
cd backend
uv run alembic upgrade head
uv run python -m app.seed all      # danh mục + admin
uv run python -m app.seed demo     # dữ liệu demo
uv run uvicorn app.main:app --reload
```

```bash
cd frontend
npm install
npm run dev                        # http://localhost:5173, /api được chuyển tới cổng 8000
```

## Kiểm thử

```bash
cd backend && uv run pytest && uv run ruff check . && uv run alembic check
cd frontend && npm run lint && npm run check:i18n && npm run build
cd e2e && npm install && npx playwright install chromium && npm test
```

Chạy E2E trên engine khác: `BROWSER=firefox` hoặc `BROWSER=webkit` (cần `npx playwright install firefox webkit`).
Bộ test case có ghi input/kết quả và tự chụp ảnh cho chương 4 báo cáo nằm ở `e2e/chapter4`
(`npx playwright test -c chapter4/playwright.config.ts`); ảnh và kết quả được ghi vào `docs/chapter4/` (chương 4 viết bằng LaTeX, xem `docs/chapter4/HUONG_DAN.md`).

- `pytest` tạo database riêng tên `<db>_test`, cần database đang chạy.
- E2E chạy trên stack đang mở (mặc định cổng 8090, đổi bằng `E2E_BASE_URL`) và **ghi thêm dữ liệu** vào đó.
  Muốn chạy trên stack riêng:

```bash
DB_PORT=5434 WEB_PORT=8091 docker compose -p his-e2e up -d --build
cd e2e && E2E_BASE_URL=http://localhost:8091 npm test
docker compose -p his-e2e down -v
```

## Đưa lên Render + Supabase

`Dockerfile` ở thư mục gốc đóng gói frontend và API vào một web service; database là Postgres của Supabase.

1. Tạo project Supabase (chọn region gần người dùng, ví dụ Singapore).
2. Lấy chuỗi kết nối **Session pooler** (cổng 5432). Không dùng Transaction pooler (6543); kết nối trực tiếp chỉ có IPv6 nên Render không dùng được.
3. Tạo Web Service trên Render từ repo này: runtime Docker, health check path `/api/health`.
4. Khai báo biến môi trường:

| Biến | Giá trị |
|---|---|
| `DATABASE_URL` | chuỗi Session pooler (chấp nhận cả `postgresql://`) |
| `JWT_SECRET` | chuỗi ngẫu nhiên từ 32 ký tự |
| `ADMIN_PASSWORD` | mật khẩu mạnh cho `admin` |
| `SEED_DEMO` | `1` nếu muốn có dữ liệu demo |
| `DEMO_PASSWORD` | mật khẩu cho các tài khoản demo |

URL trên Render là công khai, nên **đừng để mật khẩu mặc định**. `ADMIN_PASSWORD` và `DEMO_PASSWORD` chỉ có tác dụng
khi tài khoản được tạo lần đầu; sau đó đổi mật khẩu trong màn hình Tài khoản.

Trên bản hosted, ảnh chẩn đoán được lưu trong database (Render gói free không có ổ đĩa bền vững), và mọi bảng đã bật
Row Level Security để API công khai của Supabase không đọc được. Gói free của Render ngủ sau 15 phút không có truy cập
(lần mở đầu sẽ chậm), còn Supabase free tạm dừng project sau khoảng một tuần không hoạt động.

## Cấu trúc

```
backend/    FastAPI + SQLAlchemy + Alembic + PostgreSQL
frontend/   React + TypeScript + Mantine
e2e/        Playwright (tests/: luồng nghiệp vụ, chapter4/: test case và ảnh cho báo cáo)
docs/       TASKS.md, DATABASE.md, chapter4/ (file PDF đặc tả chỉ để ở máy, không commit)
```

Quy tắc nghiệp vụ và các quyết định thiết kế nằm trong [docs/TASKS.md](docs/TASKS.md). Lược đồ cơ sở dữ liệu (sơ đồ ER, từng bảng và cột, ràng buộc, trigger) nằm trong [docs/DATABASE.md](docs/DATABASE.md); tài liệu này được sinh từ DB đã migrate bằng `backend/scripts/gen_schema_doc.py`.

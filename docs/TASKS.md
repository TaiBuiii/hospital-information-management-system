# HIS – Kế hoạch thực thi end-to-end

File này là kế hoạch làm việc của Claude. Spec gốc là [EMR_Management_System__Copy___2_ (1).pdf](EMR_Management_System__Copy___2_%20(1).pdf), trong file này gọi tắt là **SPEC** và trích dẫn theo số trang của báo cáo.

## Quy ước làm việc

- Làm theo đúng thứ tự task. Một task chỉ được đánh `[x]` khi mọi lệnh ở mục "Xong khi" đều chạy xanh.
- Mỗi task backend phải có migration Alembic và test pytest. Mỗi task frontend phải build được, và có chuỗi i18n cho cả `vi` lẫn `en`.
- Mọi luật nghiệp vụ (BMI, flag kết quả xét nghiệm, chuyển trạng thái, khóa hồ sơ) phải được kiểm tra ở backend hoặc DB. Kiểm tra ở frontend chỉ để hỗ trợ người dùng.
- Không commit, push hay xóa file của user trừ khi user yêu cầu.
- Khi gặp chỗ SPEC mơ hồ mà mục "Quyết định" bên dưới chưa trả lời: chọn phương án đơn giản nhất, ghi vào mục "Nhật ký quyết định" ở cuối file, rồi làm tiếp.

## Quyết định đã chốt

Đây là giả định của Claude. User có thể sửa bất kỳ dòng nào.

| # | Chủ đề | Quyết định |
|---|---|---|
| Q1 | Stack | Backend: FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL 16 + pytest, quản lý bằng uv. Frontend: React + Vite + TypeScript + Mantine (gồm @mantine/charts) + TanStack Query + react-i18next. Chạy bằng docker compose. E2E bằng Playwright. |
| Q2 | Role | Mỗi account có đúng 1 role thuộc `ADMIN, RECEPTIONIST, NURSE, DOCTOR, PARACLINICAL`. Trạng thái account là `ACTIVE` hoặc `LOCKED`. Không làm assign/unassign nhiều role (bỏ hình 3.46/3.47). |
| Q3 | Trạng thái encounter | `REGISTERED` → `WAITING_EXAM` (khi lưu bộ sinh hiệu đầu tiên) → `IN_PROGRESS` (khi bác sĩ bấm "Bắt đầu khám") → `WAITING_RESULTS` (khi có order chưa xong) → `RESULTS_REVIEW` (khi mọi order đã `COMPLETED` hoặc `CANCELLED`) → `COMPLETED` (khi confirm disposition). Từ `RESULTS_REVIEW`, nếu bác sĩ tạo order mới thì quay lại `WAITING_RESULTS`. Mọi chuyển trạng thái đi qua một service duy nhất. |
| Q4 | Trạng thái order | `ORDERED` → `RECEIVED` (KTV bấm nhận) → `IN_PROGRESS` (KTV lưu nháp kết quả) → `COMPLETED` (KTV submit kết quả, do DB trigger set). Bác sĩ chỉ hủy (`CANCELLED`) được khi order đang `ORDERED` hoặc `RECEIVED`. KTV lab thấy mọi order lab, KTV imaging thấy mọi order imaging. Mỗi KTV có field `paraclinical_type` (`LAB`/`IMAGING`). |
| Q5 | Sinh hiệu | Chỉ lưu `systolic_bp` và `diastolic_bp`, không có cột "blood pressure" riêng. BMI là generated column trong DB. |
| Q6 | Khóa hồ sơ | Khi encounter `COMPLETED`, mọi dữ liệu lâm sàng của nó chỉ được sửa bởi bác sĩ phụ trách encounter (`attending_doctor`), và mỗi lần sửa đều ghi audit. Disposition đã confirm thì không ai sửa được (DB trigger chặn). |
| Q7 | Audit | Ghi bảng `audit_log` cho mọi create/update/delete trên bảng lâm sàng và bảng account. Không có màn hình riêng; admin xem được qua API (có thể làm UI ở giai đoạn sau). |
| Q8 | Ảnh chẩn đoán hình ảnh | Lưu file trên volume `uploads/`, DB chỉ lưu metadata. Chỉ nhận jpg/png/pdf, tối đa 10 MB mỗi file. |
| Q9 | Danh mục | Seed bằng CSV tự soạn trong `backend/seeds/`: khoảng 200 mã ICD-10 thường gặp, khoảng 50 thuốc và hoạt chất, khoảng 40 LOINC, khoảng 30 dịch vụ lab/imaging, 6 khoa. Không import toàn bộ danh mục của Bộ Y tế. |
| Q10 | Ngôn ngữ | UI có `vi` (mặc định) và `en`. API trả mã lỗi (`error.code`), frontend dịch mã đó sang văn bản. |

## Cấu trúc thư mục đích

```
backend/              # uv project (pyproject chuyển từ root vào đây)
  app/
    core/             # config, db, security, rbac, audit, errors
    modules/<module>/ # models.py, schemas.py, service.py, router.py
    main.py
  alembic/
  seeds/              # CSV danh mục + script seed
  tests/
frontend/
  src/{api,components,features/<module>,i18n,layouts,routes}
e2e/                  # Playwright
docker-compose.yml
.env.example
docs/
```

## Mô hình dữ liệu (tham chiếu cho mọi task)

Mọi bảng đều có `id`, `created_at` và `updated_at`. Bảng nghiệp vụ có thêm `created_by` và `version` (dùng cho optimistic lock).

- **account**(username unique, password_hash, full_name, role, paraclinical_type?, department_id?, status)
- **department**(code unique, name, description)
- **patient**(pid unique tự sinh, cccd unique 12 số, surname, forename, dob, gender, address, phone, insurance_number?, insurance_expiry?, private_insurance?). Tuổi tính khi trả API, không lưu.
- **encounter**(code unique, patient_id, department_id, attending_doctor_id?, room?, registered_at, queue_number, status, chief_complaint, is_priority, insurance_used). Ràng buộc unique (department_id, ngày đăng ký, queue_number).
- **vital_signs**(encounter_id, measured_at, pulse, systolic_bp, diastolic_bp, temperature, respiratory_rate, height_cm, weight_kg, bmi GENERATED)
- **examination**(encounter_id unique, symptoms, findings, treatment_plan)
- **icd10**(code PK, name_vi, name_en, category, description)
- **diagnosis**(encounter_id, icd10_code, type PROVISIONAL|FINAL, is_primary, note, diagnosed_at, doctor_id)
- **active_ingredient**(code PK, name)
- **drug**(code PK, name, strength, form, unit); **drug_ingredient**(drug_code, ingredient_code)
- **medical_history**(patient_id, category PERSONAL|ALLERGY|HABIT|FAMILY, name, icd10_code?, ingredient_code?, status ACTIVE|RESOLVED, occurred_on, note). Ràng buộc CHECK: HABIT thì không có mã; ALLERGY thì có ingredient hoặc icd10; PERSONAL và FAMILY thì có icd10.
- **prescription**(encounter_id, doctor_id, diagnosis_id, prescribed_at, status DRAFT|ISSUED, note)
- **prescription_item**(prescription_id, drug_code, strength, dosage, route, frequency, duration_days, quantity, instructions)
- **loinc**(internal_code PK, loinc_code, name, specimen, unit, ref_low, ref_high)
- **medical_service**(code PK, name, type LAB|IMAGING, description); **service_loinc**(service_code, loinc_internal_code)
- **paraclinical_order**(encounter_id, service_code, type, ordering_doctor_id, ordered_at, status, clinical_note, received_by?)
- **lab_result**(order_id unique, conclusion, performed_by, submitted_at?); **lab_result_item**(lab_result_id, loinc_internal_code, value numeric, unit, ref_low, ref_high, flag L|N|H tính bằng trigger)
- **imaging_result**(order_id unique, conclusion, performed_by, submitted_at?); **imaging_result_image**(imaging_result_id, file_path, mime, size, uploaded_at)
- **encounter_disposition**(encounter_id, type DISCHARGED_WITH_RX|FOLLOW_UP|TRANSFER|ADMISSION|DEATH, follow_up_date?, target_department_id?, note, doctor_id, confirmed_at). Trigger chặn UPDATE và DELETE.
- **audit_log**(entity, entity_id, action, actor_id, at, changes jsonb)

## Ma trận quyền

R = xem, W = tạo/sửa.

| Chức năng | ADMIN | RECEPTIONIST | NURSE | DOCTOR | PARACLINICAL |
|---|---|---|---|---|---|
| Patient | – | RW | R | R | – |
| Encounter | – | RW | R | R + bắt đầu khám | R (qua order) |
| Vital signs | – | – | RW | R | – |
| Medical history | – | – | RW | RW | – |
| Examination | – | – | – | RW | – |
| Diagnosis | – | – | – | RW | – |
| Prescription | – | – | – | RW | – |
| Paraclinical order | – | – | – | RW | R + nhận order |
| Lab/Imaging result | – | – | – | R | RW (đúng loại của mình) |
| Disposition | – | – | – | RW | – |
| Account | RW | – | – | – | – |
| Reports (UC55–58) | R | – | – | – | – |
| Patient statistics (UC59–63) | – | – | – | R | – |
| Catalog search | R | R | R | R | R |

---

## Phase 1 – Nền móng

- [x] **T01 – Khung repo và Docker**
  - Chuyển `pyproject.toml`, `.python-version` và `main.py` (placeholder của `uv init`) vào `backend/`. Tạo `frontend/` và `e2e/` rỗng.
  - Viết `docker-compose.yml` với các service `db` (postgres:16, có volume và healthcheck), `backend` và `frontend`.
  - Tạo `.env.example`, `.gitignore` (bỏ qua `.env`, `uploads/`, `node_modules`, `.venv`) và README phần chạy local.
  - Xong khi: `docker compose up -d db` chạy healthy.

- [x] **T02 – Khung backend**
  - Cài FastAPI, uvicorn, SQLAlchemy 2, psycopg, alembic, pydantic-settings, argon2-cffi, pyjwt, ruff, pytest, httpx.
  - Viết `app/main.py` có `/api/health`, cấu hình CORS, `core/config.py` đọc từ env.
  - Xong khi: `uv run uvicorn app.main:app` chạy được, `GET /api/health` trả 200, `uv run ruff check` sạch.

- [x] **T03 – Tầng DB và test harness**
  - Viết `core/db.py` (engine, session dependency) và base model kèm mixin timestamp/created_by/version.
  - Khởi tạo Alembic với autogenerate.
  - Fixture pytest: tạo DB test riêng, chạy migration, mỗi test bọc trong transaction và rollback.
  - Xong khi: `uv run pytest` chạy được 1 test thao tác DB.

- [x] **T04 – Lỗi và phân trang**
  - Định dạng lỗi chung `{error: {code, message, fields}}`. Map lỗi IntegrityError sang mã `CONFLICT`/`DUPLICATE`, lỗi validation sang `VALIDATION_ERROR`, lỗi optimistic lock sang `STALE_VERSION`.
  - Kiểu phân trang dùng chung `Page[T]`.
  - Xong khi: có test cho từng mã lỗi.

- [x] **T05 – Đăng nhập (UC01)**
  - Bảng `account`, hash bằng argon2, endpoint `POST /api/auth/login` trả JWT, `GET /api/auth/me`.
  - Account LOCKED thì trả 401. Sai username hoặc password đều trả cùng mã `INVALID_CREDENTIALS`.
  - Script tạo admin ban đầu lấy thông tin từ env.
  - Xong khi: có test cho login đúng, sai mật khẩu, account bị khóa, token hết hạn.

- [x] **T06 – RBAC**
  - Định nghĩa permission theo đúng ma trận ở trên, dạng enum kèm map `role → set[permission]`.
  - Dependency `require(perm)` cho router.
  - Xong khi: có test tham số hóa role × permission khớp với ma trận.

- [x] **T07 – Audit log**
  - Bảng `audit_log` và listener SQLAlchemy (`before_flush`) ghi thay đổi dạng diff cho các model gắn mixin `Audited`. Actor lấy từ context của request.
  - API `GET /api/admin/audit?entity=&entity_id=` cho ADMIN.
  - Xong khi: có test cho thấy sửa 1 bản ghi sinh ra đúng 1 dòng audit với diff chính xác.

- [x] **T08 – Danh mục, seed và API tìm kiếm (UC19, UC27, UC32, UC46)**
  - Tạo model và migration cho department, icd10, active_ingredient, drug, drug_ingredient, loinc, medical_service, service_loinc.
  - Viết CSV trong `backend/seeds/` và lệnh `uv run python -m app.seed catalogs` (chạy lại nhiều lần vẫn an toàn).
  - Các endpoint `GET /api/catalog/{icd10|drugs|ingredients|loinc|services|departments}?q=`: tìm theo mã hoặc tên, không phân biệt hoa thường và dấu (dùng extension `unaccent`).
  - Xong khi: test tìm "dai thao duong" ra E11, tìm "E11" ra đúng mã.

- [x] **T09 – Khung frontend**
  - Vite + React + TypeScript + Mantine + React Router + TanStack Query + react-i18next.
  - API client tự gắn JWT, tự logout khi nhận 401, dịch mã lỗi sang thông báo.
  - Trang login. Layout có menu theo role và nút chuyển ngôn ngữ vi/en. Hiển thị thông báo thành công/lỗi bằng toast.
  - Xong khi: `npm run build` và `npm run lint` sạch; login bằng admin seed thì vào đúng layout.

- [x] **T10 – CI**
  - `.github/workflows/ci.yml`: ruff, pytest (dùng postgres service), lint và build frontend.
  - Xong khi: file YAML hợp lệ và các lệnh bên trong chạy xanh ở local.

## Phase 2 – Các module (mỗi task gồm backend, frontend và test)

- [x] **T11 – Patient (UC02–05)**
  - CRUD, PID tự sinh, CCCD unique và đúng 12 chữ số, tìm theo CCCD hoặc họ tên, trả kèm tuổi đã tính.
  - UI: danh sách có ô tìm kiếm, form thêm/sửa. Báo lỗi rõ khi CCCD trùng.
  - Xong khi: có test trùng CCCD, CCCD sai định dạng, tính tuổi đúng, tìm kiếm.

- [x] **T12 – Encounter và state machine (UC06–09)**
  - Đăng ký khám từ trang bệnh nhân; số thứ tự cấp atomic theo khoa theo ngày (dùng `SELECT … FOR UPDATE` hoặc sequence).
  - Sửa encounter, tìm theo ngày.
  - Viết `encounter_status.transition(encounter, event)` theo đúng Q3, chuyển trái phép thì trả 409.
  - Hàng chờ: y tá thấy encounter `REGISTERED`; bác sĩ thấy encounter của khoa mình theo từng trạng thái, có nút "Bắt đầu khám".
  - Xong khi: test toàn bộ ma trận chuyển trạng thái, test 2 request đồng thời không bị trùng số thứ tự.

- [x] **T13 – Vital signs (UC10–13)**
  - Thêm, sửa, tìm theo ngày đo. Validate khoảng giá trị (mạch 20–250, nhiệt độ 30–45, …). BMI là generated column.
  - Lần đầu thêm sinh hiệu thì encounter chuyển sang `WAITING_EXAM`. Mỗi lần sửa đều ghi audit.
  - Xong khi: có test BMI đúng, giá trị ngoài khoảng bị từ chối, chuyển trạng thái đúng.

- [x] **T14 – Medical history (UC20–23)**
  - 4 loại; với HABIT thì UI bỏ qua bước chọn mã; ràng buộc CHECK như phần mô hình dữ liệu. Tìm theo ngày xảy ra.
  - Xong khi: có test CHECK cho từng loại, test phân quyền NURSE/DOCTOR.

- [x] **T15 – Examination và Diagnosis (UC14–19)**
  - Ghi triệu chứng, khám thực thể, hướng điều trị. Chẩn đoán dùng ICD-10, loại provisional hoặc final, có đánh dấu chẩn đoán chính.
  - Tìm theo mã hoặc tên bệnh.
  - Xong khi: có test thêm, sửa, tìm chẩn đoán.

- [x] **T16 – Prescription (UC24–29)**
  - Bắt buộc chọn 1 diagnosis của encounter làm chỉ định; nhiều dòng thuốc lấy từ danh mục; sửa đơn; tìm theo ngày kê.
  - Xem lịch sử dùng thuốc của bệnh nhân qua mọi encounter.
  - Xong khi: test tạo đơn khi chưa có chẩn đoán bị từ chối, test validate từng dòng thuốc, test lịch sử thuốc.

- [x] **T17 – Paraclinical order phía bác sĩ (UC30–34)**
  - Chọn loại (lab/imaging) rồi chọn dịch vụ; order tạo ra ở trạng thái `ORDERED`; encounter chuyển `WAITING_RESULTS`.
  - Sửa order, hủy theo đúng Q4.
  - Xem kết quả; nếu chưa có thì hiển thị "Chưa có kết quả".
  - Xong khi: có test cho order status, encounter status, quy tắc hủy.

- [x] **T18 – Hàng chờ cho KTV**
  - Danh sách order theo `paraclinical_type` của KTV, nút "Nhận" chuyển order sang `RECEIVED`.
  - Xong khi: test KTV lab không thấy order imaging.

- [x] **T19 – Lab result (UC42–46)**
  - Chọn LOINC (gợi ý trước các LOINC gắn với dịch vụ của order), nhập giá trị. Đơn vị và khoảng tham chiếu copy từ danh mục.
  - Trigger DB tính flag L/N/H. Lưu nháp thì order `IN_PROGRESS`; submit thì trigger set order `COMPLETED`.
  - Khi mọi order của encounter đã xong, encounter chuyển `RESULTS_REVIEW`.
  - UI tô màu giá trị bất thường.
  - Xong khi: test flag ở biên khoảng tham chiếu, test trigger order và encounter.

- [x] **T20 – Imaging result (UC38–39, kèm update/search)**
  - Upload nhiều ảnh theo Q8, nhập kết luận, submit thì trigger như T19. Có sửa mô tả và tìm kết quả.
  - Xong khi: test upload sai loại file hoặc quá dung lượng, test trigger.

- [x] **T21 – Disposition và khóa hồ sơ (UC65–66)**
  - Chọn một hoặc nhiều hướng xử trí. Bắt buộc đã có ít nhất 1 chẩn đoán FINAL và chính, và không còn order đang mở.
  - Confirm thì encounter chuyển `COMPLETED`. Trigger chặn UPDATE/DELETE trên disposition. Áp dụng Q6 cho mọi endpoint lâm sàng.
  - Xong khi: test confirm thiếu chẩn đoán final, test sửa disposition bị chặn ở tầng DB, test người không phải bác sĩ phụ trách sửa hồ sơ đã COMPLETED bị 403.

- [x] **T22 – Hồ sơ bệnh án tổng hợp (mục tiêu 1.3 của SPEC)**
  - Trang dành cho bác sĩ: thông tin hành chính, tiền sử, danh sách encounter; mỗi encounter gồm sinh hiệu, chẩn đoán, đơn thuốc, order và kết quả.
  - Xong khi: một endpoint trả đủ dữ liệu, có test.

- [x] **T23 – Account management (UC47–50)**
  - Thêm, sửa (đổi mật khẩu thì hash lại), khóa account và lọc theo role. Admin có thể tự khóa account; account đã khóa không đăng nhập hoặc được chỉnh sửa lại.
  - Xong khi: test username trùng, đổi mật khẩu, account bị khóa không login được.

- [x] **T24 – Báo cáo cho admin (UC55–58)**
  - Số encounter theo ngày, top dịch vụ được chỉ định nhiều nhất, số encounter theo khoa; lọc theo khoảng ngày. Hiển thị bằng bảng và biểu đồ.
  - Xong khi: test các query aggregate trên dữ liệu seed cố định; không có dữ liệu thì trả 0.

- [x] **T25 – Thống kê theo bệnh nhân cho bác sĩ (UC59–63)**
  - Tổng số encounter, order, đơn thuốc; line chart sinh hiệu theo thời gian.
  - Xong khi: có test và biểu đồ hiển thị được.

- [ ] **T26 – (Tùy chọn) In bệnh án (hình 3.48)**
  - Xuất PDF theo bố cục TT32/2023 ở mức cơ bản.

## Phase 3 – Tích hợp và yêu cầu phi chức năng

- [x] **T27 – Dữ liệu demo**
  - `uv run python -m app.seed demo`: mỗi role 1 account, 30 bệnh nhân, encounter rải trong 14 ngày ở đủ mọi trạng thái.
- [x] **T28 – E2E bằng Playwright**
  - Chạy trọn luồng ngoại trú: lễ tân → y tá → bác sĩ (chẩn đoán sơ bộ, chỉ định lab và imaging) → KTV lab → KTV imaging → bác sĩ (chẩn đoán final, kê đơn, disposition) → admin xem báo cáo.
  - Xong khi: `npx playwright test` xanh.
- [x] **T29 – Test phân quyền tự động**
  - Duyệt mọi route và mọi role; role không có quyền phải nhận 403 theo ma trận.
- [x] **T30 – Toàn vẹn dữ liệu khi đồng thời**
  - Test optimistic lock với `version` ở mọi endpoint update; test trùng CCCD và trùng số thứ tự khi 2 request chạy song song.
- [x] **T31 – Kiểm tra i18n**
  - Script so khớp key giữa `vi` và `en`; không còn chuỗi hardcode trong JSX.
- [x] **T32 – Compose bản chạy demo**
  - Build frontend tĩnh qua nginx, nginx proxy `/api`; backend tự chạy migration khi khởi động; README có hướng dẫn chạy demo 1 lệnh.

## Phase 4 – Tư liệu cho báo cáo (bổ sung chương 3.4–3.6, 4, 5)

- [ ] **T33** – Xuất ERD, sơ đồ quan hệ và state diagram (Encounter, Order, Account) sang `docs/diagrams/` (Mermaid và PNG) để dán vào mục 3.5–3.6. Ghi chú: hình 3.48 hiện đang nằm nhầm dưới mục "3.4.1 Login".
- [x] **T34** – Viết nội dung chương 4: môi trường triển khai, ảnh chụp UI (Playwright tự chụp), bảng test case sinh từ lần chạy thật. Nằm ở `docs/chapter4/` (LaTeX, đã đưa lên repo theo yêu cầu của nhóm); bộ test sinh ảnh và kết quả ở `e2e/chapter4/`.
- [ ] **T35** – Viết nháp chương 5 và kịch bản demo.

## Nhật ký quyết định

Ghi lại mọi quyết định phát sinh trong lúc làm, mỗi quyết định một dòng, kèm task liên quan.

- (T01–T03) Cấu trúc thực tế: `backend/app/{api,core,services}` + `models.py`, `schemas.py`; frontend là `src/{api,components,features,i18n,layouts,routes}`. Không tách `modules/<module>/`.
- (T07) Audit API là `GET /api/audit`; diff được ghi ở `after_flush` (cần id của bản ghi mới). Thay đổi do trigger DB tạo ra cũng được ghi.
- (T09) `npm run lint` thoát mã 0 nhưng còn 21 cảnh báo (fast-refresh, purity, tham số bỏ qua); không có lỗi.
- (T10) CI đã kiểm tra cú pháp YAML và chạy từng lệnh ở máy local; **chưa chạy trên GitHub** vì code chưa được push.
- (T12) Bác sĩ chỉ bắt đầu khám được encounter ở `WAITING_EXAM`.
- (T19, T20) Kết quả đã gửi vẫn sửa được cho tới khi encounter `COMPLETED`. Phiếu kết quả có `version` (chưa lưu lần nào = 1) để hai KTV không ghi đè nhau.
- (T20, T32) Bản hosted không có ổ đĩa bền vững nên ảnh được lưu trong DB (`FILE_STORAGE=db`); bản local lưu file trên volume như Q8.
- (T21) `DISCHARGED_WITH_RX` bắt buộc encounter đã có đơn thuốc.
- (T06, T22) Chỉ bác sĩ đọc được disposition; hồ sơ tổng hợp ẩn phần mà role không được đọc ở nơi khác.
- (T24) "Hôm nay" và ngày trong báo cáo tính theo `Asia/Ho_Chi_Minh`.
- (Triển khai) Một web service Render (Docker, `Dockerfile` ở gốc) + Postgres Supabase qua session pooler. Mọi bảng bật RLS; **migration thêm bảng mới phải bật RLS cho bảng đó**.
- (T26) In bệnh án là tùy chọn, chưa làm. (T33, T35) Tư liệu báo cáo chưa làm.
- (Spec 20/12/2026) Tài khoản: bỏ tìm kiếm ở màn quản lý, lọc theo role; admin được tự khóa và bị đưa về đăng nhập, nhưng không được tự đổi role. `LOCKED` là trạng thái cuối – không mở khóa hoặc sửa account đã khóa (409 `ACCOUNT_LOCKED_READONLY`).
- (Spec 19/12/2026) Đơn thuốc không gắn chẩn đoán nữa (bỏ `prescription.diagnosis_id`). Trạng thái `ORDERED` → `CANCELLED` (`POST /prescriptions/{id}/cancel`, cuối cùng, không sửa được nữa: 409 `PRESCRIPTION_CANCELLED`). Khi khám đang diễn ra bác sĩ nào cũng sửa/hủy được; sau `COMPLETED` chỉ bác sĩ phụ trách. Mỗi dòng bắt buộc thuốc, liều, số lượng và hướng dẫn sử dụng; đường dùng, tần suất, số ngày là tùy chọn. Thống kê chỉ đếm đơn `ORDERED`.
- (Spec 19/12/2026) Sinh hiệu có thêm SpO2 (tùy chọn, 50–100, DB có CHECK) và biểu đồ SpO2 ở tab Thống kê.
- (Spec 19/12/2026) `patient.status` = `ALIVE` | `DECEASED`. Disposition `DEATH` chuyển bệnh nhân sang `DECEASED` (cả dữ liệu cũ khi migrate); đăng ký khám cho bệnh nhân đã mất bị từ chối (409 `PATIENT_DECEASED`).
- (Spec 19/12/2026) Order theo đúng sơ đồ trạng thái: chỉ sửa khi `ORDERED`, nhận (`RECEIVED`), lưu nháp → `IN_PROGRESS`, gửi → `COMPLETED` do trigger DB, bác sĩ hủy khi `ORDERED`/`RECEIVED`. Lưu kết quả lần đầu tự nhận order nếu KTV chưa bấm Nhận. Kết quả đã `COMPLETED` vẫn sửa được (UC44), trạng thái giữ nguyên.
- (Spec 19/12/2026) Giữ các điều kiện chốt disposition nghiêm hơn UC65 (cần chẩn đoán cuối cùng chính, không còn order đang mở, ra về kèm đơn phải có đơn thuốc `ORDERED`) vì quy trình nghiệp vụ yêu cầu có chẩn đoán trước khi điều trị.
- (T34) `e2e/chapter4` là bộ test tiếng Anh, mỗi test là một test case có ghi input/expected/actual và tự chụp ảnh vào `docs/chapter4/images/`; `BROWSER=firefox|webkit` chạy trên engine khác (không chụp ảnh), `E2E_JSON=<đường dẫn>` ghi kết quả JSON cho `docs/chapter4/build.py`.

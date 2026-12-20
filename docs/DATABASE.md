# Tài liệu cơ sở dữ liệu

> Tệp này được sinh từ cơ sở dữ liệu đã migrate bằng `backend/scripts/gen_schema_doc.py`; kiểu, khóa và chỉ mục lấy từ PostgreSQL nên khớp với migration. Đừng sửa tay, hãy sửa mô tả trong script rồi chạy lại.

## 1. Tổng quan

- Hệ quản trị: PostgreSQL 16. Lược đồ tạo và nâng cấp bằng Alembic (`backend/alembic/versions`), phiên bản hiện tại `e5f6a7b8c9d0`.
- 24 bảng của ứng dụng (không kể `alembic_version`), 30 khóa ngoại, 62 chỉ mục, 18 sequence, 3 hàm và 4 trigger.
- Truy cập qua SQLAlchemy 2 (đồng bộ) với driver psycopg 3. Ứng dụng kết nối bằng tài khoản chủ sở hữu bảng.
- Số dòng danh mục khi sinh tài liệu: `department` 7, `icd10` 117, `active_ingredient` 49, `drug` 46, `medical_service` 24, `loinc` 32.

### Các nhóm bảng

| Nhóm | Bảng |
|---|---|
| Danh mục | `department`, `icd10`, `active_ingredient`, `drug`, `drug_ingredient`, `loinc`, `medical_service`, `service_loinc` |
| Tài khoản và nhật ký | `account`, `audit_log` |
| Bệnh nhân và lượt khám | `patient`, `encounter`, `vital_signs`, `examination`, `diagnosis`, `medical_history`, `encounter_disposition` |
| Đơn thuốc | `prescription`, `prescription_item` |
| Cận lâm sàng | `paraclinical_order`, `lab_result`, `lab_result_item`, `imaging_result`, `imaging_result_image` |

## 2. Quy ước chung

- **Khóa chính**: cột `id` kiểu `integer` tự tăng; bảng danh mục dùng mã chữ làm khóa (`code`, `internal_code`). Hai bảng nối nhiều–nhiều dùng khóa ghép.
- **Thời gian**: cột `timestamptz` lưu theo UTC; ngày của bệnh viện (`encounter.registered_date`, số thứ tự trong ngày) tính theo múi giờ `Asia/Ho_Chi_Minh`. Mỗi kết nối đặt `TimeZone` theo cấu hình này.
- **Khóa lạc quan**: các bảng có cột `version` chỉ được sửa khi gửi đúng số phiên bản đã đọc, câu lệnh UPDATE có điều kiện `WHERE version = <số đã đọc>`. Lệch phiên bản thì trả 409, không ghi đè.
- **Khóa dòng khi chuyển trạng thái**: thao tác đổi trạng thái lượt khám khóa dòng `encounter` (`SELECT … FOR UPDATE`); đăng ký khám khóa dòng `department` để hai lễ tân không nhận trùng số thứ tự.
- **Cột `created_by`, `measured_by`, `recorded_by`, `received_by`, `performed_by`** và `doctor_id` ở một số bảng chỉ lưu id tài khoản dưới dạng số nguyên, không có khóa ngoại (xem cột Mô tả của từng bảng).
- **Giá trị liệt kê** (vai trò, trạng thái, loại...) lưu dạng chữ; ứng dụng kiểm tra, cơ sở dữ liệu chỉ có CHECK ở những chỗ ghi rõ bên dưới.
- **Nhật ký kiểm toán**: mọi thêm, sửa, xóa trên các bảng nghiệp vụ (tài khoản, bệnh nhân, lượt khám, sinh hiệu, khám, chẩn đoán, tiền sử, đơn thuốc và dòng thuốc, chỉ định, kết quả, quyết định kết thúc khám) được ghi vào `audit_log` trong cùng giao dịch. `password_hash`, nội dung tệp, `created_at`, `updated_at` và `version` không đưa vào nhật ký.

## 3. Sơ đồ quan hệ (ER)

Mỗi sơ đồ chỉ vẽ khóa chính và khóa ngoại; cột đầy đủ có ở mục 4. `||--o{` là một–nhiều bắt buộc, `|o--o{` là một–nhiều có thể trống, `||--o|` là một–một.

### Danh mục và tài khoản

```mermaid
erDiagram
    department {
        integer id PK
    }
    account {
        integer id PK
        integer department_id FK
    }
    audit_log {
        integer id PK
    }
    drug {
        varchar code PK
    }
    active_ingredient {
        varchar code PK
    }
    drug_ingredient {
        varchar drug_code PK, FK
        varchar ingredient_code PK, FK
    }
    loinc {
        varchar internal_code PK
    }
    medical_service {
        varchar code PK
    }
    service_loinc {
        varchar service_code PK, FK
        varchar loinc_internal_code PK, FK
    }
    icd10 {
        varchar code PK
    }
    department |o--o{ account : "department_id"
    drug ||--o{ drug_ingredient : "drug_code"
    active_ingredient ||--o{ drug_ingredient : "ingredient_code"
    loinc ||--o{ service_loinc : "loinc_internal_code"
    medical_service ||--o{ service_loinc : "service_code"
```

### Bệnh nhân, lượt khám và ghi nhận lâm sàng

```mermaid
erDiagram
    patient {
        integer id PK
    }
    encounter {
        integer id PK
        integer patient_id FK
        integer department_id FK
        integer attending_doctor_id FK
    }
    department {
        integer id PK
    }
    account {
        integer id PK
        integer department_id FK
    }
    vital_signs {
        integer id PK
        integer encounter_id FK
    }
    examination {
        integer id PK
        integer encounter_id FK
    }
    diagnosis {
        integer id PK
        integer encounter_id FK
        varchar icd10_code FK
    }
    icd10 {
        varchar code PK
    }
    medical_history {
        integer id PK
        integer patient_id FK
        varchar icd10_code FK
        varchar ingredient_code FK
    }
    active_ingredient {
        varchar code PK
    }
    encounter_disposition {
        integer id PK
        integer encounter_id FK
        integer target_department_id FK
        integer doctor_id FK
    }
    account |o--o{ encounter : "attending_doctor_id"
    department ||--o{ encounter : "department_id"
    patient ||--o{ encounter : "patient_id"
    department |o--o{ account : "department_id"
    encounter ||--o{ vital_signs : "encounter_id"
    encounter ||--o| examination : "encounter_id"
    encounter ||--o{ diagnosis : "encounter_id"
    icd10 ||--o{ diagnosis : "icd10_code"
    icd10 |o--o{ medical_history : "icd10_code"
    active_ingredient |o--o{ medical_history : "ingredient_code"
    patient ||--o{ medical_history : "patient_id"
    account ||--o{ encounter_disposition : "doctor_id"
    encounter ||--o{ encounter_disposition : "encounter_id"
    department |o--o{ encounter_disposition : "target_department_id"
```

### Đơn thuốc và cận lâm sàng

```mermaid
erDiagram
    encounter {
        integer id PK
        integer patient_id FK
        integer department_id FK
        integer attending_doctor_id FK
    }
    account {
        integer id PK
        integer department_id FK
    }
    prescription {
        integer id PK
        integer encounter_id FK
        integer doctor_id FK
    }
    prescription_item {
        integer id PK
        integer prescription_id FK
        varchar drug_code FK
    }
    drug {
        varchar code PK
    }
    paraclinical_order {
        integer id PK
        integer encounter_id FK
        varchar service_code FK
        integer ordering_doctor_id FK
    }
    medical_service {
        varchar code PK
    }
    lab_result {
        integer id PK
        integer order_id FK
    }
    lab_result_item {
        integer id PK
        integer lab_result_id FK
        varchar loinc_internal_code FK
    }
    loinc {
        varchar internal_code PK
    }
    imaging_result {
        integer id PK
        integer order_id FK
    }
    imaging_result_image {
        integer id PK
        integer imaging_result_id FK
    }
    account |o--o{ encounter : "attending_doctor_id"
    account ||--o{ prescription : "doctor_id"
    encounter ||--o{ prescription : "encounter_id"
    drug ||--o{ prescription_item : "drug_code"
    prescription ||--o{ prescription_item : "prescription_id"
    encounter ||--o{ paraclinical_order : "encounter_id"
    account ||--o{ paraclinical_order : "ordering_doctor_id"
    medical_service ||--o{ paraclinical_order : "service_code"
    paraclinical_order ||--o| lab_result : "order_id"
    lab_result ||--o{ lab_result_item : "lab_result_id"
    loinc ||--o{ lab_result_item : "loinc_internal_code"
    paraclinical_order ||--o| imaging_result : "order_id"
    imaging_result ||--o{ imaging_result_image : "imaging_result_id"
```

## 4. Mô tả từng bảng

## 4.1. Danh mục

Dữ liệu tra cứu, nạp bằng `python -m app.seed catalogs`. Ứng dụng chỉ đọc (quyền `CATALOG_READ`), không có màn hình sửa.

### `department`

Khoa khám bệnh. Mỗi lượt khám thuộc một khoa; số thứ tự tính riêng theo khoa và theo ngày.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `code` | varchar(20) | không |  | Mã khoa, duy nhất (dùng trong mã lượt khám). |
| `name` | varchar(200) | không |  | Tên khoa. |
| `description` | text | có |  | Mô tả. |

- Khóa chính: `id`.
- Duy nhất: `code` (`department_code_key`).

### `icd10`

Danh mục bệnh theo ICD-10 (tên tiếng Việt và tiếng Anh). Dùng cho chẩn đoán và tiền sử.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `code` | varchar(10) | không |  | Mã ICD-10, khóa chính (ví dụ J03). |
| `name_vi` | varchar(300) | không |  | Tên bệnh tiếng Việt. |
| `name_en` | varchar(300) | không |  | Tên bệnh tiếng Anh. |
| `category` | varchar(200) | có |  | Nhóm bệnh. |
| `description` | text | có |  | Mô tả thêm. |

- Khóa chính: `code`.

### `active_ingredient`

Hoạt chất. Dùng cho tiền sử dị ứng thuốc và cho thành phần của thuốc.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `code` | varchar(20) | không |  | Mã hoạt chất, khóa chính. |
| `name` | varchar(200) | không |  | Tên hoạt chất. |

- Khóa chính: `code`.

### `drug`

Thuốc (tên, hàm lượng, dạng bào chế, đơn vị tính).

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `code` | varchar(20) | không |  | Mã thuốc, khóa chính. |
| `name` | varchar(200) | không |  | Tên thuốc. |
| `strength` | varchar(100) | không |  | Hàm lượng (ví dụ 500mg). |
| `form` | varchar(100) | không |  | Dạng bào chế (viên nén, siro...). |
| `unit` | varchar(30) | không |  | Đơn vị tính. |

- Khóa chính: `code`.

### `drug_ingredient`

Bảng nối nhiều–nhiều: thuốc chứa hoạt chất nào.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `drug_code` | varchar(20) | không |  | Thuốc. Xóa thuốc thì xóa luôn dòng nối. |
| `ingredient_code` | varchar(20) | không |  | Hoạt chất có trong thuốc. |

- Khóa chính: `drug_code, ingredient_code`.
- Khóa ngoại: `drug_code` → `drug(code)`, xóa theo bảng cha.
- Khóa ngoại: `ingredient_code` → `active_ingredient(code)`.

### `loinc`

Chỉ số xét nghiệm theo LOINC, kèm khoảng tham chiếu mặc định.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `internal_code` | varchar(20) | không |  | Mã nội bộ của bệnh viện, khóa chính. |
| `loinc_code` | varchar(20) | không |  | Mã LOINC chuẩn quốc tế. |
| `name` | varchar(200) | không |  | Tên chỉ số. |
| `specimen` | varchar(100) | không |  | Loại mẫu (máu, nước tiểu...). |
| `unit` | varchar(30) | có |  | Đơn vị đo. |
| `ref_low` | double precision | có |  | Cận dưới khoảng tham chiếu; trống nếu không có. |
| `ref_high` | double precision | có |  | Cận trên khoảng tham chiếu; trống nếu không có. |

- Khóa chính: `internal_code`.

### `medical_service`

Dịch vụ cận lâm sàng (xét nghiệm hoặc chẩn đoán hình ảnh) mà bác sĩ có thể chỉ định.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `code` | varchar(20) | không |  | Mã dịch vụ, khóa chính. |
| `name` | varchar(200) | không |  | Tên dịch vụ. |
| `type` | varchar(10) | không |  | LAB (xét nghiệm) hoặc IMAGING (chẩn đoán hình ảnh). |
| `description` | text | có |  | Mô tả. |

- Khóa chính: `code`.

### `service_loinc`

Bảng nối nhiều–nhiều: một dịch vụ xét nghiệm gồm những chỉ số LOINC nào.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `service_code` | varchar(20) | không |  | Dịch vụ xét nghiệm. Xóa dịch vụ thì xóa luôn dòng nối. |
| `loinc_internal_code` | varchar(20) | không |  | Chỉ số thuộc dịch vụ. |

- Khóa chính: `service_code, loinc_internal_code`.
- Khóa ngoại: `loinc_internal_code` → `loinc(internal_code)`.
- Khóa ngoại: `service_code` → `medical_service(code)`, xóa theo bảng cha.

## 4.2. Tài khoản và nhật ký

Người dùng hệ thống và vết kiểm toán.

### `account`

Tài khoản nhân viên. Vai trò: ADMIN, RECEPTIONIST, NURSE, DOCTOR, PARACLINICAL.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `username` | varchar(50) | không |  | Tên đăng nhập, duy nhất. |
| `password_hash` | varchar(200) | không |  | Mật khẩu băm bằng Argon2. Không bao giờ ghi vào nhật ký. |
| `full_name` | varchar(200) | không |  | Họ tên hiển thị. |
| `role` | varchar(20) | không |  | ADMIN, RECEPTIONIST, NURSE, DOCTOR hoặc PARACLINICAL (ứng dụng kiểm tra). |
| `paraclinical_type` | varchar(10) | có |  | LAB hoặc IMAGING; bắt buộc khi vai trò là PARACLINICAL. |
| `department_id` | integer | có |  | Khoa của nhân viên (bác sĩ, điều dưỡng); có thể trống. |
| `status` | varchar(10) | không |  | ACTIVE hoặc LOCKED. Khóa là cuối cùng, không có mở khóa. |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Ràng buộc `ck_account_para_type`: Vai trò PARACLINICAL thì `paraclinical_type` không được trống.
- Duy nhất: `username` (`account_username_key`).
- Khóa ngoại: `department_id` → `department(id)`.
- Chỉ mục: `ix_account_department_id` (`department_id`).

### `audit_log`

Nhật ký mọi thay đổi dữ liệu nghiệp vụ. Ứng dụng chỉ thêm dòng, không sửa hay xóa.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `entity` | varchar(50) | không |  | Tên bảng bị thay đổi. |
| `entity_id` | varchar(50) | không |  | Khóa chính của bản ghi bị thay đổi (dạng chuỗi; bảng khóa ghép không có nhật ký). |
| `action` | varchar(10) | không |  | INSERT, UPDATE hoặc DELETE. |
| `actor_id` | integer | có |  | Id tài khoản thực hiện; trống khi không có người đăng nhập (ví dụ nạp dữ liệu mẫu). |
| `at` | timestamptz | không | `now()` | Thời điểm thay đổi. |
| `changes` | jsonb | không |  | JSON: INSERT và DELETE là {cột: giá trị}; UPDATE là {cột: [giá trị cũ, giá trị mới]}. |

- Khóa chính: `id`.
- Chỉ mục: `ix_audit_log_entity` (`entity`), `ix_audit_log_entity_id` (`entity_id`).

## 4.3. Bệnh nhân và lượt khám

Hồ sơ bệnh nhân, lượt khám và các ghi nhận lâm sàng của một lượt khám.

### `patient`

Hồ sơ bệnh nhân. Mã `pid` (BN + 8 chữ số) do cơ sở dữ liệu cấp.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `pid` | varchar(20) | không | `('BN'::text || lpad((nextval('patient_pid_seq'::regclass))::text, 8, '0'::text))` | Mã bệnh nhân BN + 8 chữ số, do sequence `patient_pid_seq` cấp; duy nhất. |
| `cccd` | varchar(12) | không |  | Căn cước công dân, đúng 12 chữ số, duy nhất. |
| `surname` | varchar(100) | không |  | Họ và tên đệm. |
| `forename` | varchar(100) | không |  | Tên. |
| `dob` | date | không |  | Ngày sinh. |
| `gender` | varchar(10) | không |  | MALE, FEMALE hoặc OTHER (ứng dụng kiểm tra). |
| `address` | varchar(300) | có |  | Địa chỉ. |
| `phone` | varchar(20) | có |  | Số điện thoại. |
| `insurance_number` | varchar(20) | có |  | Số thẻ BHYT. |
| `insurance_expiry` | date | có |  | Hạn thẻ BHYT. |
| `private_insurance` | varchar(200) | có |  | Bảo hiểm tư nhân (văn bản tự do). |
| `created_by` | integer | có |  | Id tài khoản tạo hồ sơ (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |
| `status` | varchar(10) | không | `'ALIVE'` | ALIVE hoặc DECEASED. Kết thúc khám bằng DEATH thì chuyển sang DECEASED. |

- Khóa chính: `id`.
- Ràng buộc `ck_patient_cccd`: CCCD gồm đúng 12 chữ số.
- Ràng buộc `ck_patient_status`: `status` chỉ nhận ALIVE hoặc DECEASED.
- Duy nhất: `cccd` (`patient_cccd_key`).
- Duy nhất: `pid` (`patient_pid_key`).

### `encounter`

Lượt khám ngoại trú. Trạng thái đi từ REGISTERED đến COMPLETED.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `code` | varchar(30) | không |  | Mã lượt khám: `KB` + ngày `yymmdd` + `-` + mã khoa + `-` + số thứ tự 3 chữ số; duy nhất. |
| `patient_id` | integer | không |  | Bệnh nhân. |
| `department_id` | integer | không |  | Khoa khám. |
| `attending_doctor_id` | integer | có |  | Bác sĩ phụ trách; trống đến khi bác sĩ nhận ca. |
| `room` | varchar(50) | có |  | Phòng khám. |
| `registered_at` | timestamptz | không | `now()` | Thời điểm đăng ký. |
| `registered_date` | date | không |  | Ngày đăng ký theo lịch của bệnh viện (múi giờ Asia/Ho_Chi_Minh). |
| `queue_number` | integer | không |  | Số thứ tự trong khoa và trong ngày. |
| `status` | varchar(20) | không |  | REGISTERED, WAITING_EXAM, IN_PROGRESS, WAITING_RESULTS, RESULTS_REVIEW hoặc COMPLETED. |
| `chief_complaint` | text | không |  | Lý do khám. |
| `is_priority` | boolean | không |  | Ưu tiên; được xếp lên trước trong hàng đợi. |
| `insurance_used` | boolean | không |  | Có dùng BHYT cho lượt khám này. |
| `completed_at` | timestamptz | có |  | Thời điểm hoàn tất. |
| `created_by` | integer | có |  | Id tài khoản đăng ký (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Duy nhất: `code` (`encounter_code_key`).
- Duy nhất: `department_id, registered_date, queue_number` (`uq_encounter_queue`).
- Khóa ngoại: `attending_doctor_id` → `account(id)`.
- Khóa ngoại: `department_id` → `department(id)`.
- Khóa ngoại: `patient_id` → `patient(id)`.
- Chỉ mục: `ix_encounter_attending_doctor_id` (`attending_doctor_id`), `ix_encounter_department_id` (`department_id`), `ix_encounter_patient_id` (`patient_id`), `ix_encounter_registered_date` (`registered_date`), `ix_encounter_status` (`status`).

### `vital_signs`

Dấu hiệu sinh tồn. Một lượt khám có thể đo nhiều lần.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám. |
| `measured_at` | timestamptz | không | `now()` | Thời điểm đo. |
| `pulse` | integer | không |  | Mạch (lần/phút), 20 đến 250. |
| `systolic_bp` | integer | không |  | Huyết áp tâm thu (mmHg), 50 đến 300. |
| `diastolic_bp` | integer | không |  | Huyết áp tâm trương (mmHg), 20 đến 200 và nhỏ hơn tâm thu. |
| `temperature` | double precision | không |  | Nhiệt độ (°C), 30 đến 45. |
| `respiratory_rate` | integer | không |  | Nhịp thở (lần/phút), 5 đến 80. |
| `height_cm` | double precision | không |  | Chiều cao (cm), 30 đến 250. |
| `weight_kg` | double precision | không |  | Cân nặng (kg), 1 đến 400. |
| `bmi` | double precision | không | sinh tự động | Chỉ số BMI, cột sinh tự động từ chiều cao và cân nặng, làm tròn một số lẻ. |
| `measured_by` | integer | có |  | Id tài khoản người đo (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |
| `spo2` | integer | có |  | SpO2 (%), 50 đến 100; không bắt buộc. |

- Khóa chính: `id`.
- Ràng buộc `ck_vitals_dia`: 20 ≤ huyết áp tâm trương ≤ 200 và nhỏ hơn tâm thu.
- Ràng buộc `ck_vitals_height`: 30 ≤ chiều cao ≤ 250.
- Ràng buộc `ck_vitals_pulse`: 20 ≤ mạch ≤ 250.
- Ràng buộc `ck_vitals_rr`: 5 ≤ nhịp thở ≤ 80.
- Ràng buộc `ck_vitals_spo2`: 50 ≤ SpO2 ≤ 100 (trống thì bỏ qua).
- Ràng buộc `ck_vitals_sys`: 50 ≤ huyết áp tâm thu ≤ 300.
- Ràng buộc `ck_vitals_temp`: 30 ≤ nhiệt độ ≤ 45.
- Ràng buộc `ck_vitals_weight`: 1 ≤ cân nặng ≤ 400.
- Khóa ngoại: `encounter_id` → `encounter(id)`.
- Chỉ mục: `ix_vital_signs_encounter_id` (`encounter_id`).

### `examination`

Khám lâm sàng của bác sĩ: triệu chứng, thăm khám, hướng điều trị. Mỗi lượt khám một bản ghi.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám; duy nhất nên mỗi lượt khám có một bản ghi khám. |
| `symptoms` | text | có |  | Triệu chứng cơ năng. |
| `findings` | text | có |  | Thăm khám thực thể. |
| `treatment_plan` | text | có |  | Hướng điều trị. |
| `doctor_id` | integer | có |  | Id tài khoản bác sĩ (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Duy nhất: `encounter_id` (`examination_encounter_id_key`).
- Khóa ngoại: `encounter_id` → `encounter(id)`.

### `diagnosis`

Chẩn đoán theo ICD-10 của một lượt khám (sơ bộ hoặc xác định, có thể nhiều chẩn đoán).

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám. |
| `icd10_code` | varchar(10) | không |  | Mã bệnh ICD-10. |
| `type` | varchar(15) | không |  | PROVISIONAL (sơ bộ) hoặc FINAL (xác định). |
| `is_primary` | boolean | không |  | Chẩn đoán chính; ứng dụng bảo đảm mỗi lượt khám chỉ có một. |
| `note` | text | có |  | Ghi chú. |
| `diagnosed_at` | timestamptz | không | `now()` | Thời điểm chẩn đoán. |
| `doctor_id` | integer | có |  | Id tài khoản bác sĩ (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Khóa ngoại: `encounter_id` → `encounter(id)`.
- Khóa ngoại: `icd10_code` → `icd10(code)`.
- Chỉ mục: `ix_diagnosis_encounter_id` (`encounter_id`), `ix_diagnosis_icd10_code` (`icd10_code`).

### `medical_history`

Tiền sử của bệnh nhân (bệnh sử, dị ứng, thói quen, gia đình), dùng chung cho mọi lượt khám.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `patient_id` | integer | không |  | Bệnh nhân. |
| `category` | varchar(10) | không |  | PERSONAL (bệnh sử), ALLERGY (dị ứng), HABIT (thói quen) hoặc FAMILY (gia đình). |
| `name` | varchar(300) | không |  | Nội dung tiền sử. |
| `icd10_code` | varchar(10) | có |  | Bệnh liên quan; bắt buộc với PERSONAL và FAMILY, cấm với HABIT. |
| `ingredient_code` | varchar(20) | có |  | Hoạt chất gây dị ứng; chỉ dùng với ALLERGY. |
| `status` | varchar(10) | không |  | ACTIVE (còn) hoặc RESOLVED (đã khỏi). |
| `occurred_on` | date | có |  | Ngày xảy ra. |
| `note` | text | có |  | Ghi chú. |
| `recorded_by` | integer | có |  | Id tài khoản ghi nhận (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Ràng buộc `ck_history_codes`: HABIT: không có mã bệnh và mã hoạt chất. ALLERGY: có ít nhất một trong hai. PERSONAL và FAMILY: có mã bệnh, không có mã hoạt chất.
- Khóa ngoại: `icd10_code` → `icd10(code)`.
- Khóa ngoại: `ingredient_code` → `active_ingredient(code)`.
- Khóa ngoại: `patient_id` → `patient(id)`.
- Chỉ mục: `ix_medical_history_icd10_code` (`icd10_code`), `ix_medical_history_ingredient_code` (`ingredient_code`), `ix_medical_history_occurred_on` (`occurred_on`), `ix_medical_history_patient_id` (`patient_id`).

### `encounter_disposition`

Quyết định kết thúc khám. Đã xác nhận thì không sửa, không xóa được (trigger).

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám. |
| `type` | varchar(25) | không |  | DISCHARGED_WITH_RX, FOLLOW_UP, TRANSFER, ADMISSION hoặc DEATH. |
| `follow_up_date` | date | có |  | Ngày tái khám (loại FOLLOW_UP). |
| `target_department_id` | integer | có |  | Khoa chuyển đến (loại TRANSFER). |
| `note` | text | có |  | Ghi chú. |
| `doctor_id` | integer | không |  | Bác sĩ xác nhận. |
| `confirmed_at` | timestamptz | không | `now()` | Thời điểm xác nhận. |

- Khóa chính: `id`.
- Duy nhất: `encounter_id, type` (`uq_disposition_type`).
- Khóa ngoại: `doctor_id` → `account(id)`.
- Khóa ngoại: `encounter_id` → `encounter(id)`.
- Khóa ngoại: `target_department_id` → `department(id)`.
- Chỉ mục: `ix_encounter_disposition_encounter_id` (`encounter_id`).
- Trigger `trg_disposition_immutable` (BEFORE DELETE OR UPDATE): Chặn mọi UPDATE và DELETE trên `encounter_disposition` (lỗi DISPOSITION_IMMUTABLE).

## 4.4. Đơn thuốc

Đơn thuốc của lượt khám và các dòng thuốc.

### `prescription`

Đơn thuốc. Trạng thái ORDERED hoặc CANCELLED; đơn đã hủy không sửa được.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám. |
| `doctor_id` | integer | không |  | Bác sĩ kê đơn. |
| `prescribed_at` | timestamptz | không | `now()` | Thời điểm kê đơn. |
| `status` | varchar(10) | không |  | ORDERED hoặc CANCELLED. |
| `note` | text | có |  | Ghi chú của đơn. |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Khóa ngoại: `doctor_id` → `account(id)`.
- Khóa ngoại: `encounter_id` → `encounter(id)`.
- Chỉ mục: `ix_prescription_doctor_id` (`doctor_id`), `ix_prescription_encounter_id` (`encounter_id`).

### `prescription_item`

Một dòng thuốc trong đơn.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `prescription_id` | integer | không |  | Đơn thuốc. |
| `drug_code` | varchar(20) | không |  | Thuốc. |
| `strength` | varchar(100) | không |  | Hàm lượng tại thời điểm kê (sao chép từ danh mục). |
| `dosage` | varchar(100) | không |  | Liều dùng mỗi lần. |
| `route` | varchar(50) | có |  | Đường dùng; không bắt buộc. |
| `frequency` | varchar(100) | có |  | Tần suất; không bắt buộc. |
| `duration_days` | integer | có |  | Số ngày dùng; không bắt buộc, lớn hơn 0 nếu có. |
| `quantity` | integer | không |  | Số lượng, lớn hơn 0. |
| `instructions` | text | có |  | Hướng dẫn sử dụng (ứng dụng bắt buộc nhập). |

- Khóa chính: `id`.
- Ràng buộc `ck_rx_item_positive`: `duration_days` và `quantity` lớn hơn 0 (trống thì bỏ qua).
- Khóa ngoại: `drug_code` → `drug(code)`.
- Khóa ngoại: `prescription_id` → `prescription(id)`.
- Chỉ mục: `ix_prescription_item_drug_code` (`drug_code`), `ix_prescription_item_prescription_id` (`prescription_id`).

## 4.5. Cận lâm sàng

Chỉ định, kết quả xét nghiệm và kết quả chẩn đoán hình ảnh.

### `paraclinical_order`

Chỉ định cận lâm sàng của bác sĩ. Trạng thái ORDERED → RECEIVED → IN_PROGRESS → COMPLETED.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `encounter_id` | integer | không |  | Lượt khám. |
| `service_code` | varchar(20) | không |  | Dịch vụ được chỉ định. |
| `type` | varchar(10) | không |  | LAB hoặc IMAGING, lấy theo dịch vụ. |
| `ordering_doctor_id` | integer | không |  | Bác sĩ chỉ định. |
| `ordered_at` | timestamptz | không | `now()` | Thời điểm chỉ định. |
| `status` | varchar(15) | không |  | ORDERED, RECEIVED, IN_PROGRESS, COMPLETED hoặc CANCELLED. |
| `clinical_note` | text | có |  | Thông tin lâm sàng gửi kèm. |
| `received_by` | integer | có |  | Id kỹ thuật viên nhận mẫu hoặc nhận ca (không có khóa ngoại). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Khóa ngoại: `encounter_id` → `encounter(id)`.
- Khóa ngoại: `ordering_doctor_id` → `account(id)`.
- Khóa ngoại: `service_code` → `medical_service(code)`.
- Chỉ mục: `ix_paraclinical_order_encounter_id` (`encounter_id`), `ix_paraclinical_order_ordering_doctor_id` (`ordering_doctor_id`), `ix_paraclinical_order_service_code` (`service_code`), `ix_paraclinical_order_status` (`status`), `ix_paraclinical_order_type` (`type`).

### `lab_result`

Kết quả xét nghiệm của một chỉ định (một–một).

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `order_id` | integer | không |  | Chỉ định; duy nhất nên mỗi chỉ định có một kết quả. |
| `conclusion` | text | có |  | Kết luận. |
| `performed_by` | integer | có |  | Id kỹ thuật viên thực hiện (không có khóa ngoại). |
| `submitted_at` | timestamptz | có |  | Thời điểm hoàn tất kết quả; có giá trị thì chỉ định thành COMPLETED (trigger). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Duy nhất: `order_id` (`lab_result_order_id_key`).
- Khóa ngoại: `order_id` → `paraclinical_order(id)`.
- Trigger `trg_lab_result_status` (AFTER INSERT OR UPDATE): Sau khi lưu kết quả xét nghiệm: có `submitted_at` thì chỉ định thành COMPLETED; chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định.

### `lab_result_item`

Một chỉ số trong kết quả xét nghiệm. Cờ H/L/N do trigger tính.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `lab_result_id` | integer | không |  | Kết quả xét nghiệm. |
| `loinc_internal_code` | varchar(20) | không |  | Chỉ số được đo. |
| `value` | double precision | không |  | Giá trị đo. |
| `unit` | varchar(30) | có |  | Đơn vị, sao chép từ danh mục khi lưu. |
| `ref_low` | double precision | có |  | Cận dưới tham chiếu, sao chép từ danh mục khi lưu. |
| `ref_high` | double precision | có |  | Cận trên tham chiếu, sao chép từ danh mục khi lưu. |
| `flag` | varchar(1) | có |  | L (thấp), H (cao) hoặc N (bình thường); do trigger `trg_lab_flag` tính. |

- Khóa chính: `id`.
- Khóa ngoại: `lab_result_id` → `lab_result(id)`.
- Khóa ngoại: `loinc_internal_code` → `loinc(internal_code)`.
- Chỉ mục: `ix_lab_result_item_lab_result_id` (`lab_result_id`), `ix_lab_result_item_loinc_internal_code` (`loinc_internal_code`).
- Trigger `trg_lab_flag` (BEFORE INSERT OR UPDATE): Trước khi thêm hoặc sửa một chỉ số xét nghiệm, gán `flag`: L nếu thấp hơn `ref_low`, H nếu cao hơn `ref_high`, ngược lại N.

### `imaging_result`

Kết quả chẩn đoán hình ảnh của một chỉ định (một–một).

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `order_id` | integer | không |  | Chỉ định; duy nhất nên mỗi chỉ định có một kết quả. |
| `conclusion` | text | có |  | Kết luận. |
| `performed_by` | integer | có |  | Id kỹ thuật viên thực hiện (không có khóa ngoại). |
| `submitted_at` | timestamptz | có |  | Thời điểm hoàn tất kết quả; có giá trị thì chỉ định thành COMPLETED (trigger). |
| `created_at` | timestamptz | không | `now()` | Thời điểm tạo bản ghi. |
| `updated_at` | timestamptz | không | `now()` | Thời điểm sửa gần nhất. |
| `version` | integer | không | `1` | Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409). |

- Khóa chính: `id`.
- Duy nhất: `order_id` (`imaging_result_order_id_key`).
- Khóa ngoại: `order_id` → `paraclinical_order(id)`.
- Trigger `trg_imaging_result_status` (AFTER INSERT OR UPDATE): Sau khi lưu kết quả chẩn đoán hình ảnh: có `submitted_at` thì chỉ định thành COMPLETED; chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định.

### `imaging_result_image`

Tệp ảnh hoặc PDF đính kèm kết quả chẩn đoán hình ảnh.

| Cột | Kiểu | Null | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | không | tự tăng | Khóa chính, tự tăng. |
| `imaging_result_id` | integer | không |  | Kết quả chẩn đoán hình ảnh. |
| `file_path` | varchar(300) | không |  | Đường dẫn tệp trong thư mục tải lên (khi `FILE_STORAGE=disk`). |
| `original_name` | varchar(300) | không |  | Tên tệp gốc. |
| `mime` | varchar(100) | không |  | Loại nội dung (image/png, application/pdf...). |
| `size` | integer | không |  | Kích thước (byte). |
| `uploaded_at` | timestamptz | không | `now()` | Thời điểm tải lên. |
| `content` | bytea | có |  | Nội dung tệp khi `FILE_STORAGE=db` (bản chạy trên Render); không ghi vào nhật ký. |

- Khóa chính: `id`.
- Khóa ngoại: `imaging_result_id` → `imaging_result(id)`.
- Chỉ mục: `ix_imaging_result_image_imaging_result_id` (`imaging_result_id`).

## 5. Giá trị liệt kê

| Cột | Giá trị |
|---|---|
| `account.role` | ADMIN, RECEPTIONIST, NURSE, DOCTOR, PARACLINICAL |
| `account.paraclinical_type, medical_service.type, paraclinical_order.type` | LAB, IMAGING |
| `account.status` | ACTIVE, LOCKED |
| `patient.gender` | MALE, FEMALE, OTHER |
| `patient.status` | ALIVE, DECEASED (có CHECK) |
| `encounter.status` | REGISTERED, WAITING_EXAM, IN_PROGRESS, WAITING_RESULTS, RESULTS_REVIEW, COMPLETED |
| `diagnosis.type` | PROVISIONAL, FINAL |
| `medical_history.category` | PERSONAL, ALLERGY, HABIT, FAMILY |
| `medical_history.status` | ACTIVE, RESOLVED |
| `prescription.status` | ORDERED, CANCELLED |
| `paraclinical_order.status` | ORDERED, RECEIVED, IN_PROGRESS, COMPLETED, CANCELLED |
| `encounter_disposition.type` | DISCHARGED_WITH_RX, FOLLOW_UP, TRANSFER, ADMISSION, DEATH |
| `lab_result_item.flag` | L, N, H (do trigger đặt) |
| `audit_log.action` | INSERT, UPDATE, DELETE |

## 6. Trigger và hàm

| Trigger | Bảng | Thời điểm | Tác dụng |
|---|---|---|---|
| `trg_disposition_immutable` | `encounter_disposition` | BEFORE DELETE OR UPDATE | Chặn mọi UPDATE và DELETE trên `encounter_disposition` (lỗi DISPOSITION_IMMUTABLE). |
| `trg_imaging_result_status` | `imaging_result` | AFTER INSERT OR UPDATE | Sau khi lưu kết quả chẩn đoán hình ảnh: có `submitted_at` thì chỉ định thành COMPLETED; chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định. |
| `trg_lab_result_status` | `lab_result` | AFTER INSERT OR UPDATE | Sau khi lưu kết quả xét nghiệm: có `submitted_at` thì chỉ định thành COMPLETED; chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định. |
| `trg_lab_flag` | `lab_result_item` | BEFORE INSERT OR UPDATE | Trước khi thêm hoặc sửa một chỉ số xét nghiệm, gán `flag`: L nếu thấp hơn `ref_low`, H nếu cao hơn `ref_high`, ngược lại N. |

<details><summary><code>fn_disposition_immutable()</code></summary>

```sql
CREATE OR REPLACE FUNCTION public.fn_disposition_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    RAISE EXCEPTION 'DISPOSITION_IMMUTABLE';
END $function$
```

</details>

<details><summary><code>fn_lab_flag()</code></summary>

```sql
CREATE OR REPLACE FUNCTION public.fn_lab_flag()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.flag := CASE
        WHEN NEW.value IS NULL THEN NULL
        WHEN NEW.ref_low IS NOT NULL AND NEW.value < NEW.ref_low THEN 'L'
        WHEN NEW.ref_high IS NOT NULL AND NEW.value > NEW.ref_high THEN 'H'
        ELSE 'N'
    END;
    RETURN NEW;
END $function$
```

</details>

<details><summary><code>fn_result_order_status()</code></summary>

```sql
CREATE OR REPLACE FUNCTION public.fn_result_order_status()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF NEW.submitted_at IS NOT NULL THEN
        UPDATE paraclinical_order SET status = 'COMPLETED', version = version + 1, updated_at = now()
        WHERE id = NEW.order_id AND status <> 'COMPLETED';
    ELSE
        UPDATE paraclinical_order SET status = 'IN_PROGRESS', version = version + 1, updated_at = now()
        WHERE id = NEW.order_id AND status IN ('ORDERED', 'RECEIVED');
    END IF;
    RETURN NEW;
END $function$
```

</details>

## 7. Bảo mật mức dòng (RLS)

24/24 bảng bật `ROW LEVEL SECURITY` và không có policy nào. Vì vậy mọi vai trò ngoài chủ sở hữu bảng (ví dụ `anon`, `authenticated` của Supabase) không đọc được dòng nào; ứng dụng kết nối bằng chủ sở hữu nên không bị ảnh hưởng. Bảng mới phải tự bật RLS trong migration (`tests/test_hosting.py` kiểm tra).

## 8. Sequence

`account_id_seq`, `audit_log_id_seq`, `department_id_seq`, `diagnosis_id_seq`, `encounter_disposition_id_seq`, `encounter_id_seq`, `examination_id_seq`, `imaging_result_id_seq`, `imaging_result_image_id_seq`, `lab_result_id_seq`, `lab_result_item_id_seq`, `medical_history_id_seq`, `paraclinical_order_id_seq`, `patient_id_seq`, `patient_pid_seq`, `prescription_id_seq`, `prescription_item_id_seq`, `vital_signs_id_seq`. `patient_pid_seq` cấp mã `BN` + 8 chữ số; các sequence còn lại cấp `id`.

## 9. Tạo lại tài liệu này

```bash
cd backend
uv run alembic upgrade head
uv run python scripts/gen_schema_doc.py ../docs/DATABASE.md   # đối số thứ hai hoặc DATABASE_URL chọn CSDL
```

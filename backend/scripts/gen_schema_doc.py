"""Writes docs/DATABASE.md from a migrated database.

The structure (columns, types, keys, indexes, triggers) is read from the live PostgreSQL catalog, so it cannot drift
from the migrations. The meaning of each table and column is written here; the script stops when it meets a table,
column or constraint it has no description for, so a new column cannot be left undocumented.

    cd backend && uv run alembic upgrade head
    uv run python scripts/gen_schema_doc.py ../docs/DATABASE.md [postgresql://user:pass@host:port/db]
"""

import os
import re
import sys
from pathlib import Path

import psycopg

# ---------------------------------------------------------------- descriptions (Vietnamese)
COMMON = {
    "created_at": "Thời điểm tạo bản ghi.",
    "updated_at": "Thời điểm sửa gần nhất.",
    "version": "Số phiên bản cho khóa lạc quan: mỗi lần sửa phải gửi lại số đã đọc, lệch thì bị từ chối (409).",
}

GROUPS = [
    (
        "Danh mục",
        "Dữ liệu tra cứu, nạp bằng `python -m app.seed catalogs`. "
        "Ứng dụng chỉ đọc (quyền `CATALOG_READ`), không có màn hình sửa.",
        [
            (
                "department",
                "Khoa khám bệnh. Mỗi lượt khám thuộc một khoa; số thứ tự tính riêng theo khoa và theo ngày.",
            ),
            ("icd10", "Danh mục bệnh theo ICD-10 (tên tiếng Việt và tiếng Anh). Dùng cho chẩn đoán và tiền sử."),
            ("active_ingredient", "Hoạt chất. Dùng cho tiền sử dị ứng thuốc và cho thành phần của thuốc."),
            ("drug", "Thuốc (tên, hàm lượng, dạng bào chế, đơn vị tính)."),
            ("drug_ingredient", "Bảng nối nhiều–nhiều: thuốc chứa hoạt chất nào."),
            ("loinc", "Chỉ số xét nghiệm theo LOINC, kèm khoảng tham chiếu mặc định."),
            ("medical_service", "Dịch vụ cận lâm sàng (xét nghiệm hoặc chẩn đoán hình ảnh) mà bác sĩ có thể chỉ định."),
            ("service_loinc", "Bảng nối nhiều–nhiều: một dịch vụ xét nghiệm gồm những chỉ số LOINC nào."),
        ],
    ),
    (
        "Tài khoản và nhật ký",
        "Người dùng hệ thống và vết kiểm toán.",
        [
            ("account", "Tài khoản nhân viên. Vai trò: ADMIN, RECEPTIONIST, NURSE, DOCTOR, PARACLINICAL."),
            ("audit_log", "Nhật ký mọi thay đổi dữ liệu nghiệp vụ. Ứng dụng chỉ thêm dòng, không sửa hay xóa."),
        ],
    ),
    (
        "Bệnh nhân và lượt khám",
        "Hồ sơ bệnh nhân, lượt khám và các ghi nhận lâm sàng của một lượt khám.",
        [
            ("patient", "Hồ sơ bệnh nhân. Mã `pid` (BN + 8 chữ số) do cơ sở dữ liệu cấp."),
            ("encounter", "Lượt khám ngoại trú. Trạng thái đi từ REGISTERED đến COMPLETED."),
            ("vital_signs", "Dấu hiệu sinh tồn. Một lượt khám có thể đo nhiều lần."),
            (
                "examination",
                "Khám lâm sàng của bác sĩ: triệu chứng, thăm khám, hướng điều trị. Mỗi lượt khám một bản ghi.",
            ),
            ("diagnosis", "Chẩn đoán theo ICD-10 của một lượt khám (sơ bộ hoặc xác định, có thể nhiều chẩn đoán)."),
            (
                "medical_history",
                "Tiền sử của bệnh nhân (bệnh sử, dị ứng, thói quen, gia đình), dùng chung cho mọi lượt khám.",
            ),
            ("encounter_disposition", "Quyết định kết thúc khám. Đã xác nhận thì không sửa, không xóa được (trigger)."),
        ],
    ),
    (
        "Đơn thuốc",
        "Đơn thuốc của lượt khám và các dòng thuốc.",
        [
            ("prescription", "Đơn thuốc. Trạng thái ORDERED hoặc CANCELLED; đơn đã hủy không sửa được."),
            ("prescription_item", "Một dòng thuốc trong đơn."),
        ],
    ),
    (
        "Cận lâm sàng",
        "Chỉ định, kết quả xét nghiệm và kết quả chẩn đoán hình ảnh.",
        [
            (
                "paraclinical_order",
                "Chỉ định cận lâm sàng của bác sĩ. Trạng thái ORDERED → RECEIVED → IN_PROGRESS → COMPLETED.",
            ),
            ("lab_result", "Kết quả xét nghiệm của một chỉ định (một–một)."),
            ("lab_result_item", "Một chỉ số trong kết quả xét nghiệm. Cờ H/L/N do trigger tính."),
            ("imaging_result", "Kết quả chẩn đoán hình ảnh của một chỉ định (một–một)."),
            ("imaging_result_image", "Tệp ảnh hoặc PDF đính kèm kết quả chẩn đoán hình ảnh."),
        ],
    ),
]

ID = "Khóa chính, tự tăng."
DOCTOR_ID = "Id tài khoản bác sĩ (không có khóa ngoại)."

COLUMNS: dict[str, dict[str, str]] = {
    "department": {
        "id": ID,
        "code": "Mã khoa, duy nhất (dùng trong mã lượt khám).",
        "name": "Tên khoa.",
        "description": "Mô tả.",
    },
    "icd10": {
        "code": "Mã ICD-10, khóa chính (ví dụ J03).",
        "name_vi": "Tên bệnh tiếng Việt.",
        "name_en": "Tên bệnh tiếng Anh.",
        "category": "Nhóm bệnh.",
        "description": "Mô tả thêm.",
    },
    "active_ingredient": {"code": "Mã hoạt chất, khóa chính.", "name": "Tên hoạt chất."},
    "drug": {
        "code": "Mã thuốc, khóa chính.",
        "name": "Tên thuốc.",
        "strength": "Hàm lượng (ví dụ 500mg).",
        "form": "Dạng bào chế (viên nén, siro...).",
        "unit": "Đơn vị tính.",
    },
    "drug_ingredient": {
        "drug_code": "Thuốc. Xóa thuốc thì xóa luôn dòng nối.",
        "ingredient_code": "Hoạt chất có trong thuốc.",
    },
    "loinc": {
        "internal_code": "Mã nội bộ của bệnh viện, khóa chính.",
        "loinc_code": "Mã LOINC chuẩn quốc tế.",
        "name": "Tên chỉ số.",
        "specimen": "Loại mẫu (máu, nước tiểu...).",
        "unit": "Đơn vị đo.",
        "ref_low": "Cận dưới khoảng tham chiếu; trống nếu không có.",
        "ref_high": "Cận trên khoảng tham chiếu; trống nếu không có.",
    },
    "medical_service": {
        "code": "Mã dịch vụ, khóa chính.",
        "name": "Tên dịch vụ.",
        "type": "LAB (xét nghiệm) hoặc IMAGING (chẩn đoán hình ảnh).",
        "description": "Mô tả.",
    },
    "service_loinc": {
        "service_code": "Dịch vụ xét nghiệm. Xóa dịch vụ thì xóa luôn dòng nối.",
        "loinc_internal_code": "Chỉ số thuộc dịch vụ.",
    },
    "account": {
        "id": ID,
        "username": "Tên đăng nhập, duy nhất.",
        "password_hash": "Mật khẩu băm bằng Argon2. Không bao giờ ghi vào nhật ký.",
        "full_name": "Họ tên hiển thị.",
        "role": "ADMIN, RECEPTIONIST, NURSE, DOCTOR hoặc PARACLINICAL (ứng dụng kiểm tra).",
        "paraclinical_type": "LAB hoặc IMAGING; bắt buộc khi vai trò là PARACLINICAL.",
        "department_id": "Khoa của nhân viên (bác sĩ, điều dưỡng); có thể trống.",
        "status": "ACTIVE hoặc LOCKED. Khóa là cuối cùng, không có mở khóa.",
    },
    "audit_log": {
        "id": ID,
        "entity": "Tên bảng bị thay đổi.",
        "entity_id": "Khóa chính của bản ghi bị thay đổi (dạng chuỗi; bảng khóa ghép không có nhật ký).",
        "action": "INSERT, UPDATE hoặc DELETE.",
        "actor_id": "Id tài khoản thực hiện; trống khi không có người đăng nhập (ví dụ nạp dữ liệu mẫu).",
        "at": "Thời điểm thay đổi.",
        "changes": "JSON: INSERT và DELETE là {cột: giá trị}; UPDATE là {cột: [giá trị cũ, giá trị mới]}.",
    },
    "patient": {
        "id": ID,
        "pid": "Mã bệnh nhân BN + 8 chữ số, do sequence `patient_pid_seq` cấp; duy nhất.",
        "cccd": "Căn cước công dân, đúng 12 chữ số, duy nhất.",
        "surname": "Họ và tên đệm.",
        "forename": "Tên.",
        "dob": "Ngày sinh.",
        "gender": "MALE, FEMALE hoặc OTHER (ứng dụng kiểm tra).",
        "address": "Địa chỉ.",
        "phone": "Số điện thoại.",
        "insurance_number": "Số thẻ BHYT.",
        "insurance_expiry": "Hạn thẻ BHYT.",
        "private_insurance": "Bảo hiểm tư nhân (văn bản tự do).",
        "created_by": "Id tài khoản tạo hồ sơ (không có khóa ngoại).",
        "status": "ALIVE hoặc DECEASED. Kết thúc khám bằng DEATH thì chuyển sang DECEASED.",
    },
    "encounter": {
        "id": ID,
        "code": "Mã lượt khám: `KB` + ngày `yymmdd` + `-` + mã khoa + `-` + số thứ tự 3 chữ số; duy nhất.",
        "patient_id": "Bệnh nhân.",
        "department_id": "Khoa khám.",
        "attending_doctor_id": "Bác sĩ phụ trách; trống đến khi bác sĩ nhận ca.",
        "room": "Phòng khám.",
        "registered_at": "Thời điểm đăng ký.",
        "registered_date": "Ngày đăng ký theo lịch của bệnh viện (múi giờ Asia/Ho_Chi_Minh).",
        "queue_number": "Số thứ tự trong khoa và trong ngày.",
        "status": "REGISTERED, WAITING_EXAM, IN_PROGRESS, WAITING_RESULTS, RESULTS_REVIEW hoặc COMPLETED.",
        "chief_complaint": "Lý do khám.",
        "is_priority": "Ưu tiên; được xếp lên trước trong hàng đợi.",
        "insurance_used": "Có dùng BHYT cho lượt khám này.",
        "completed_at": "Thời điểm hoàn tất.",
        "created_by": "Id tài khoản đăng ký (không có khóa ngoại).",
    },
    "vital_signs": {
        "id": ID,
        "encounter_id": "Lượt khám.",
        "measured_at": "Thời điểm đo.",
        "pulse": "Mạch (lần/phút), 20 đến 250.",
        "systolic_bp": "Huyết áp tâm thu (mmHg), 50 đến 300.",
        "diastolic_bp": "Huyết áp tâm trương (mmHg), 20 đến 200 và nhỏ hơn tâm thu.",
        "temperature": "Nhiệt độ (°C), 30 đến 45.",
        "respiratory_rate": "Nhịp thở (lần/phút), 5 đến 80.",
        "height_cm": "Chiều cao (cm), 30 đến 250.",
        "weight_kg": "Cân nặng (kg), 1 đến 400.",
        "spo2": "SpO2 (%), 50 đến 100; không bắt buộc.",
        "bmi": "Chỉ số BMI, cột sinh tự động từ chiều cao và cân nặng, làm tròn một số lẻ.",
        "measured_by": "Id tài khoản người đo (không có khóa ngoại).",
    },
    "examination": {
        "id": ID,
        "encounter_id": "Lượt khám; duy nhất nên mỗi lượt khám có một bản ghi khám.",
        "symptoms": "Triệu chứng cơ năng.",
        "findings": "Thăm khám thực thể.",
        "treatment_plan": "Hướng điều trị.",
        "doctor_id": DOCTOR_ID,
    },
    "diagnosis": {
        "id": ID,
        "encounter_id": "Lượt khám.",
        "icd10_code": "Mã bệnh ICD-10.",
        "type": "PROVISIONAL (sơ bộ) hoặc FINAL (xác định).",
        "is_primary": "Chẩn đoán chính; ứng dụng bảo đảm mỗi lượt khám chỉ có một.",
        "note": "Ghi chú.",
        "diagnosed_at": "Thời điểm chẩn đoán.",
        "doctor_id": DOCTOR_ID,
    },
    "medical_history": {
        "id": ID,
        "patient_id": "Bệnh nhân.",
        "category": "PERSONAL (bệnh sử), ALLERGY (dị ứng), HABIT (thói quen) hoặc FAMILY (gia đình).",
        "name": "Nội dung tiền sử.",
        "icd10_code": "Bệnh liên quan; bắt buộc với PERSONAL và FAMILY, cấm với HABIT.",
        "ingredient_code": "Hoạt chất gây dị ứng; chỉ dùng với ALLERGY.",
        "status": "ACTIVE (còn) hoặc RESOLVED (đã khỏi).",
        "occurred_on": "Ngày xảy ra.",
        "note": "Ghi chú.",
        "recorded_by": "Id tài khoản ghi nhận (không có khóa ngoại).",
    },
    "encounter_disposition": {
        "id": ID,
        "encounter_id": "Lượt khám.",
        "type": "DISCHARGED_WITH_RX, FOLLOW_UP, TRANSFER, ADMISSION hoặc DEATH.",
        "follow_up_date": "Ngày tái khám (loại FOLLOW_UP).",
        "target_department_id": "Khoa chuyển đến (loại TRANSFER).",
        "note": "Ghi chú.",
        "doctor_id": "Bác sĩ xác nhận.",
        "confirmed_at": "Thời điểm xác nhận.",
    },
    "prescription": {
        "id": ID,
        "encounter_id": "Lượt khám.",
        "doctor_id": "Bác sĩ kê đơn.",
        "prescribed_at": "Thời điểm kê đơn.",
        "status": "ORDERED hoặc CANCELLED.",
        "note": "Ghi chú của đơn.",
    },
    "prescription_item": {
        "id": ID,
        "prescription_id": "Đơn thuốc.",
        "drug_code": "Thuốc.",
        "strength": "Hàm lượng tại thời điểm kê (sao chép từ danh mục).",
        "dosage": "Liều dùng mỗi lần.",
        "route": "Đường dùng; không bắt buộc.",
        "frequency": "Tần suất; không bắt buộc.",
        "duration_days": "Số ngày dùng; không bắt buộc, lớn hơn 0 nếu có.",
        "quantity": "Số lượng, lớn hơn 0.",
        "instructions": "Hướng dẫn sử dụng (ứng dụng bắt buộc nhập).",
    },
    "paraclinical_order": {
        "id": ID,
        "encounter_id": "Lượt khám.",
        "service_code": "Dịch vụ được chỉ định.",
        "type": "LAB hoặc IMAGING, lấy theo dịch vụ.",
        "ordering_doctor_id": "Bác sĩ chỉ định.",
        "ordered_at": "Thời điểm chỉ định.",
        "status": "ORDERED, RECEIVED, IN_PROGRESS, COMPLETED hoặc CANCELLED.",
        "clinical_note": "Thông tin lâm sàng gửi kèm.",
        "received_by": "Id kỹ thuật viên nhận mẫu hoặc nhận ca (không có khóa ngoại).",
    },
    "lab_result": {
        "id": ID,
        "order_id": "Chỉ định; duy nhất nên mỗi chỉ định có một kết quả.",
        "conclusion": "Kết luận.",
        "performed_by": "Id kỹ thuật viên thực hiện (không có khóa ngoại).",
        "submitted_at": "Thời điểm hoàn tất kết quả; có giá trị thì chỉ định thành COMPLETED (trigger).",
    },
    "lab_result_item": {
        "id": ID,
        "lab_result_id": "Kết quả xét nghiệm.",
        "loinc_internal_code": "Chỉ số được đo.",
        "value": "Giá trị đo.",
        "unit": "Đơn vị, sao chép từ danh mục khi lưu.",
        "ref_low": "Cận dưới tham chiếu, sao chép từ danh mục khi lưu.",
        "ref_high": "Cận trên tham chiếu, sao chép từ danh mục khi lưu.",
        "flag": "L (thấp), H (cao) hoặc N (bình thường); do trigger `trg_lab_flag` tính.",
    },
    "imaging_result": {
        "id": ID,
        "order_id": "Chỉ định; duy nhất nên mỗi chỉ định có một kết quả.",
        "conclusion": "Kết luận.",
        "performed_by": "Id kỹ thuật viên thực hiện (không có khóa ngoại).",
        "submitted_at": "Thời điểm hoàn tất kết quả; có giá trị thì chỉ định thành COMPLETED (trigger).",
    },
    "imaging_result_image": {
        "id": ID,
        "imaging_result_id": "Kết quả chẩn đoán hình ảnh.",
        "file_path": "Đường dẫn tệp trong thư mục tải lên (khi `FILE_STORAGE=disk`).",
        "original_name": "Tên tệp gốc.",
        "mime": "Loại nội dung (image/png, application/pdf...).",
        "size": "Kích thước (byte).",
        "uploaded_at": "Thời điểm tải lên.",
        "content": "Nội dung tệp khi `FILE_STORAGE=db` (bản chạy trên Render); không ghi vào nhật ký.",
    },
}

CHECKS = {
    "ck_account_para_type": "Vai trò PARACLINICAL thì `paraclinical_type` không được trống.",
    "ck_history_codes": "HABIT: không có mã bệnh và mã hoạt chất. ALLERGY: có ít nhất một trong hai. "
    "PERSONAL và FAMILY: có mã bệnh, không có mã hoạt chất.",
    "ck_patient_cccd": "CCCD gồm đúng 12 chữ số.",
    "ck_patient_status": "`status` chỉ nhận ALIVE hoặc DECEASED.",
    "ck_rx_item_positive": "`duration_days` và `quantity` lớn hơn 0 (trống thì bỏ qua).",
    "ck_vitals_pulse": "20 ≤ mạch ≤ 250.",
    "ck_vitals_sys": "50 ≤ huyết áp tâm thu ≤ 300.",
    "ck_vitals_dia": "20 ≤ huyết áp tâm trương ≤ 200 và nhỏ hơn tâm thu.",
    "ck_vitals_temp": "30 ≤ nhiệt độ ≤ 45.",
    "ck_vitals_rr": "5 ≤ nhịp thở ≤ 80.",
    "ck_vitals_height": "30 ≤ chiều cao ≤ 250.",
    "ck_vitals_weight": "1 ≤ cân nặng ≤ 400.",
    "ck_vitals_spo2": "50 ≤ SpO2 ≤ 100 (trống thì bỏ qua).",
}

TRIGGER_NOTES = {
    "trg_lab_flag": "Trước khi thêm hoặc sửa một chỉ số xét nghiệm, gán `flag`: L nếu thấp hơn `ref_low`, "
    "H nếu cao hơn `ref_high`, ngược lại N.",
    "trg_lab_result_status": "Sau khi lưu kết quả xét nghiệm: có `submitted_at` thì chỉ định thành COMPLETED; "
    "chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định.",
    "trg_imaging_result_status": "Sau khi lưu kết quả chẩn đoán hình ảnh: có `submitted_at` thì chỉ định thành "
    "COMPLETED; chưa có thì chuyển từ ORDERED hoặc RECEIVED sang IN_PROGRESS. Tăng `version` của chỉ định.",
    "trg_disposition_immutable": "Chặn mọi UPDATE và DELETE trên `encounter_disposition` (lỗi DISPOSITION_IMMUTABLE).",
}

# columns of the application's own values that the database stores as text and the application validates
ENUMS = [
    ("account.role", "ADMIN, RECEPTIONIST, NURSE, DOCTOR, PARACLINICAL"),
    ("account.paraclinical_type, medical_service.type, paraclinical_order.type", "LAB, IMAGING"),
    ("account.status", "ACTIVE, LOCKED"),
    ("patient.gender", "MALE, FEMALE, OTHER"),
    ("patient.status", "ALIVE, DECEASED (có CHECK)"),
    ("encounter.status", "REGISTERED, WAITING_EXAM, IN_PROGRESS, WAITING_RESULTS, RESULTS_REVIEW, COMPLETED"),
    ("diagnosis.type", "PROVISIONAL, FINAL"),
    ("medical_history.category", "PERSONAL, ALLERGY, HABIT, FAMILY"),
    ("medical_history.status", "ACTIVE, RESOLVED"),
    ("prescription.status", "ORDERED, CANCELLED"),
    ("paraclinical_order.status", "ORDERED, RECEIVED, IN_PROGRESS, COMPLETED, CANCELLED"),
    ("encounter_disposition.type", "DISCHARGED_WITH_RX, FOLLOW_UP, TRANSFER, ADMISSION, DEATH"),
    ("lab_result_item.flag", "L, N, H (do trigger đặt)"),
    ("audit_log.action", "INSERT, UPDATE, DELETE"),
]

CATALOGS = ("department", "icd10", "active_ingredient", "drug", "medical_service", "loinc")

# entity groups for the ER diagrams: (title, tables drawn)
DIAGRAMS = [
    (
        "Danh mục và tài khoản",
        [
            "department",
            "account",
            "audit_log",
            "drug",
            "active_ingredient",
            "drug_ingredient",
            "loinc",
            "medical_service",
            "service_loinc",
            "icd10",
        ],
    ),
    (
        "Bệnh nhân, lượt khám và ghi nhận lâm sàng",
        [
            "patient",
            "encounter",
            "department",
            "account",
            "vital_signs",
            "examination",
            "diagnosis",
            "icd10",
            "medical_history",
            "active_ingredient",
            "encounter_disposition",
        ],
    ),
    (
        "Đơn thuốc và cận lâm sàng",
        [
            "encounter",
            "account",
            "prescription",
            "prescription_item",
            "drug",
            "paraclinical_order",
            "medical_service",
            "lab_result",
            "lab_result_item",
            "loinc",
            "imaging_result",
            "imaging_result_image",
        ],
    ),
]

TYPE_NAMES = {
    "integer": "integer",
    "double precision": "double precision",
    "timestamp with time zone": "timestamptz",
    "character varying": "varchar",
    "boolean": "boolean",
    "bytea": "bytea",
    "jsonb": "jsonb",
    "text": "text",
    "date": "date",
}


# ---------------------------------------------------------------- reading the catalog
def read_schema(conn):
    cur = conn.cursor()
    cur.execute(
        "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace "
        "where n.nspname = 'public' and c.relkind = 'r' order by 1"
    )
    tables = {
        name: {"rls": rls, "columns": [], "constraints": [], "indexes": [], "triggers": []}
        for name, rls in cur.fetchall()
        if name != "alembic_version"
    }
    cur.execute(
        "select table_name, column_name, data_type, character_maximum_length, is_nullable, column_default, "
        "is_generated, generation_expression from information_schema.columns "
        "where table_schema = 'public' order by table_name, ordinal_position"
    )
    for table, column, dtype, length, nullable, default, generated, expression in cur.fetchall():
        if table in tables:
            shown = f"varchar({length})" if dtype == "character varying" else TYPE_NAMES.get(dtype, dtype)
            tables[table]["columns"].append(
                {
                    "name": column,
                    "type": shown,
                    "nullable": nullable == "YES",
                    "default": default,
                    "generated": generated == "ALWAYS",
                    "expression": expression,
                }
            )
    cur.execute(
        "select cl.relname, con.conname, con.contype, pg_get_constraintdef(con.oid) from pg_constraint con "
        "join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace "
        "where n.nspname = 'public' order by cl.relname, con.contype, con.conname"
    )
    for table, name, kind, definition in cur.fetchall():
        if table in tables:
            tables[table]["constraints"].append({"name": name, "kind": kind, "definition": definition})
    cur.execute("select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2")
    for table, name, definition in cur.fetchall():
        if table in tables:
            tables[table]["indexes"].append({"name": name, "definition": definition})
    cur.execute(
        "select event_object_table, trigger_name, action_timing, string_agg(event_manipulation, ' OR '), "
        "action_statement from information_schema.triggers where trigger_schema = 'public' "
        "group by 1, 2, 3, 5 order by 1, 2"
    )
    for table, name, timing, events, statement in cur.fetchall():
        tables[table]["triggers"].append({"name": name, "timing": timing, "events": events, "statement": statement})
    cur.execute(
        "select p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
        "where n.nspname = 'public' and p.proname like 'fn\\_%' order by 1"
    )
    functions = dict(cur.fetchall())
    counts = {}
    for table in CATALOGS:
        cur.execute(f'select count(*) from "{table}"')  # noqa: S608 - names come from the constant above
        counts[table] = cur.fetchone()[0]
    cur.execute("select sequencename from pg_sequences where schemaname = 'public' order by 1")
    sequences = [row[0] for row in cur.fetchall()]
    cur.execute("select version_num from alembic_version")
    revision = cur.fetchone()[0]
    return tables, functions, counts, sequences, revision


def foreign_keys(table):
    keys = []
    for con in table["constraints"]:
        if con["kind"] == "f":
            match = re.match(r"FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)(.*)", con["definition"])
            keys.append(
                {"column": match[1], "table": match[2], "target": match[3], "cascade": "ON DELETE CASCADE" in match[4]}
            )
    return keys


def unique_columns(table):
    return {
        m[1]
        for con in table["constraints"]
        if con["kind"] == "u"
        for m in [re.match(r"UNIQUE \((\w+)\)$", con["definition"])]
        if m
    }


def primary_key(table):
    for con in table["constraints"]:
        if con["kind"] == "p":
            return [c.strip() for c in re.match(r"PRIMARY KEY \((.*)\)", con["definition"])[1].split(",")]
    return []


# ---------------------------------------------------------------- writing
def index_columns(index):
    return re.search(r"\((.*)\)", index["definition"])[1]


def clean_default(column):
    default = column["default"]
    if column["generated"]:
        return "sinh tự động"
    if default is None:
        return ""
    if default.startswith("nextval("):
        return "tự tăng" if column["name"] == "id" else default.replace("::regclass", "")
    return "`" + default.replace("::character varying", "") + "`"


def er_diagram(tables, names):
    lines = ["```mermaid", "erDiagram"]
    for name in names:
        fks = {fk["column"] for fk in foreign_keys(tables[name])}
        pk = set(primary_key(tables[name]))
        lines.append(f"    {name} {{")
        for col in tables[name]["columns"]:
            if col["name"] in pk or col["name"] in fks:
                tag = "PK" if col["name"] in pk and col["name"] not in fks else "FK"
                if col["name"] in pk and col["name"] in fks:
                    tag = "PK, FK"
                lines.append(f"        {col['type'].split('(')[0].replace(' ', '_')} {col['name']} {tag}")
        lines.append("    }")
    for name in names:
        unique = unique_columns(tables[name])
        for fk in foreign_keys(tables[name]):
            if fk["table"] not in names:
                continue
            parent = (
                "||" if not next(c for c in tables[name]["columns"] if c["name"] == fk["column"])["nullable"] else "|o"
            )
            child = "o|" if fk["column"] in unique else "o{"
            lines.append(f'    {fk["table"]} {parent}--{child} {name} : "{fk["column"]}"')
    lines.append("```")
    return "\n".join(lines)


def table_section(name, purpose, table):
    descriptions = COLUMNS[name]
    out = [f"### `{name}`", "", purpose, "", "| Cột | Kiểu | Null | Mặc định | Mô tả |", "|---|---|---|---|---|"]
    for col in table["columns"]:
        text = descriptions.get(col["name"]) or COMMON.get(col["name"])
        if text is None:
            raise SystemExit(f"no description for {name}.{col['name']}")
        out.append(
            f"| `{col['name']}` | {col['type']} | {'có' if col['nullable'] else 'không'} | "
            f"{clean_default(col)} | {text} |"
        )
    extra = sorted(set(descriptions) - {c["name"] for c in table["columns"]})
    if extra:
        raise SystemExit(f"{name}: described columns that do not exist: {extra}")
    notes = [f"- Khóa chính: `{', '.join(primary_key(table))}`."]
    for con in table["constraints"]:
        if con["kind"] == "u":
            cols = re.match(r"UNIQUE \((.*)\)", con["definition"])[1]
            notes.append(f"- Duy nhất: `{cols}` (`{con['name']}`).")
        elif con["kind"] == "c":
            if con["name"] not in CHECKS:
                raise SystemExit(f"no description for constraint {con['name']}")
            notes.append(f"- Ràng buộc `{con['name']}`: {CHECKS[con['name']]}")
    for fk in foreign_keys(table):
        notes.append(
            f"- Khóa ngoại: `{fk['column']}` → `{fk['table']}({fk['target']})`"
            + (", xóa theo bảng cha." if fk["cascade"] else ".")
        )
    key_names = {c["name"] for c in table["constraints"] if c["kind"] in "pu"}
    indexes = [f"`{idx['name']}` (`{index_columns(idx)}`)" for idx in table["indexes"] if idx["name"] not in key_names]
    if indexes:
        notes.append("- Chỉ mục: " + ", ".join(indexes) + ".")
    for trg in table["triggers"]:
        notes.append(f"- Trigger `{trg['name']}` ({trg['timing']} {trg['events']}): {TRIGGER_NOTES[trg['name']]}")
    return "\n".join(out) + "\n\n" + "\n".join(notes) + "\n"


def build(tables, functions, counts, sequences, revision):
    documented = {t for _, _, items in GROUPS for t, _ in items}
    if documented != set(tables):
        raise SystemExit(f"tables without a description or not in the database: {sorted(documented ^ set(tables))}")
    index_total = sum(len(t["indexes"]) for t in tables.values())
    foreign_total = sum(len(foreign_keys(t)) for t in tables.values())
    trigger_total = sum(len(t["triggers"]) for t in tables.values())
    rls_total = sum(1 for t in tables.values() if t["rls"])
    doc = [
        "# Tài liệu cơ sở dữ liệu",
        "",
        "> Tệp này được sinh từ cơ sở dữ liệu đã migrate bằng `backend/scripts/gen_schema_doc.py`; "
        "kiểu, khóa và chỉ mục lấy từ PostgreSQL nên khớp với migration. "
        "Đừng sửa tay, hãy sửa mô tả trong script rồi chạy lại.",
        "",
        "## 1. Tổng quan",
        "",
        "- Hệ quản trị: PostgreSQL 16. Lược đồ tạo và nâng cấp bằng Alembic (`backend/alembic/versions`), "
        f"phiên bản hiện tại `{revision}`.",
        f"- {len(tables)} bảng của ứng dụng (không kể `alembic_version`), {foreign_total} khóa ngoại, "
        f"{index_total} chỉ mục, {len(sequences)} sequence, {len(functions)} hàm và {trigger_total} trigger.",
        "- Truy cập qua SQLAlchemy 2 (đồng bộ) với driver psycopg 3. Ứng dụng kết nối bằng tài khoản chủ sở hữu bảng.",
        "- Số dòng danh mục khi sinh tài liệu: " + ", ".join(f"`{t}` {n}" for t, n in counts.items()) + ".",
        "",
        "### Các nhóm bảng",
        "",
        "| Nhóm | Bảng |",
        "|---|---|",
    ]
    for title, _, items in GROUPS:
        doc.append(f"| {title} | " + ", ".join(f"`{t}`" for t, _ in items) + " |")
    doc += [
        "",
        "## 2. Quy ước chung",
        "",
        "- **Khóa chính**: cột `id` kiểu `integer` tự tăng; bảng danh mục dùng mã chữ làm khóa "
        "(`code`, `internal_code`). "
        "Hai bảng nối nhiều–nhiều dùng khóa ghép.",
        "- **Thời gian**: cột `timestamptz` lưu theo UTC; ngày của bệnh viện (`encounter.registered_date`, "
        "số thứ tự trong ngày) tính theo múi giờ `Asia/Ho_Chi_Minh`. Mỗi kết nối đặt `TimeZone` theo cấu hình này.",
        "- **Khóa lạc quan**: các bảng có cột `version` chỉ được sửa khi gửi đúng số phiên bản đã đọc, "
        "câu lệnh UPDATE có điều kiện `WHERE version = <số đã đọc>`. Lệch phiên bản thì trả 409, không ghi đè.",
        "- **Khóa dòng khi chuyển trạng thái**: thao tác đổi trạng thái lượt khám khóa dòng `encounter` "
        "(`SELECT … FOR UPDATE`); đăng ký khám khóa dòng `department` để hai lễ tân không nhận trùng số thứ tự.",
        "- **Cột `created_by`, `measured_by`, `recorded_by`, `received_by`, `performed_by`** và `doctor_id` "
        "ở một số bảng chỉ lưu id "
        "tài khoản dưới dạng số nguyên, không có khóa ngoại (xem cột Mô tả của từng bảng).",
        "- **Giá trị liệt kê** (vai trò, trạng thái, loại...) lưu dạng chữ; ứng dụng kiểm tra, "
        "cơ sở dữ liệu chỉ có CHECK "
        "ở những chỗ ghi rõ bên dưới.",
        "- **Nhật ký kiểm toán**: mọi thêm, sửa, xóa trên các bảng nghiệp vụ (tài khoản, bệnh nhân, lượt khám, "
        "sinh hiệu, khám, chẩn đoán, tiền sử, đơn thuốc và dòng thuốc, chỉ định, kết quả, quyết định kết thúc khám) "
        "được ghi vào `audit_log` trong cùng giao dịch. `password_hash`, nội dung tệp, `created_at`, `updated_at` "
        "và `version` không đưa vào nhật ký.",
        "",
        "## 3. Sơ đồ quan hệ (ER)",
        "",
        "Mỗi sơ đồ chỉ vẽ khóa chính và khóa ngoại; cột đầy đủ có ở mục 4. "
        "`||--o{` là một–nhiều bắt buộc, `|o--o{` là một–nhiều có thể trống, `||--o|` là một–một.",
        "",
    ]
    for title, names in DIAGRAMS:
        doc += [f"### {title}", "", er_diagram(tables, names), ""]
    doc += ["## 4. Mô tả từng bảng", ""]
    for number, (title, intro, items) in enumerate(GROUPS, start=1):
        doc += [f"## 4.{number}. {title}", "", intro, ""]
        for name, purpose in items:
            doc += [table_section(name, purpose, tables[name])]
    doc += ["## 5. Giá trị liệt kê", "", "| Cột | Giá trị |", "|---|---|"]
    doc += [f"| `{column}` | {values} |" for column, values in ENUMS]
    doc += ["", "## 6. Trigger và hàm", "", "| Trigger | Bảng | Thời điểm | Tác dụng |", "|---|---|---|---|"]
    for name, table in tables.items():
        for trg in table["triggers"]:
            doc.append(
                f"| `{trg['name']}` | `{name}` | {trg['timing']} {trg['events']} | {TRIGGER_NOTES[trg['name']]} |"
            )
    doc.append("")
    for name, source in functions.items():
        doc += [
            f"<details><summary><code>{name}()</code></summary>",
            "",
            "```sql",
            source.strip(),
            "```",
            "",
            "</details>",
            "",
        ]
    doc += [
        "## 7. Bảo mật mức dòng (RLS)",
        "",
        f"{rls_total}/{len(tables)} bảng bật `ROW LEVEL SECURITY` và không có policy nào. "
        "Vì vậy mọi vai trò ngoài chủ sở hữu bảng (ví dụ `anon`, `authenticated` của Supabase) "
        "không đọc được dòng nào; "
        "ứng dụng kết nối bằng chủ sở hữu nên không bị ảnh hưởng. Bảng mới phải tự bật RLS trong migration "
        "(`tests/test_hosting.py` kiểm tra).",
        "",
        "## 8. Sequence",
        "",
        ", ".join(f"`{s}`" for s in sequences)
        + ". `patient_pid_seq` cấp mã `BN` + 8 chữ số; các sequence còn lại cấp `id`.",
        "",
        "## 9. Tạo lại tài liệu này",
        "",
        "```bash",
        "cd backend",
        "uv run alembic upgrade head",
        "uv run python scripts/gen_schema_doc.py ../docs/DATABASE.md   # đối số thứ hai hoặc DATABASE_URL chọn CSDL",
        "```",
        "",
    ]
    return "\n".join(doc)


def main():
    target = Path(sys.argv[1])
    url = (
        sys.argv[2] if len(sys.argv) > 2 else os.environ.get("DATABASE_URL", "postgresql://his:his@localhost:5433/his")
    )
    url = url.replace("postgresql+psycopg://", "postgresql://")
    with psycopg.connect(url) as conn:
        text = build(*read_schema(conn))
    target.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {target} ({len(text.splitlines())} lines)")


if __name__ == "__main__":
    main()

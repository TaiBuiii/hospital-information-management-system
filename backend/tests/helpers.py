from app.core.clock import local_today
from tests.conftest import Api, ok

VITALS = {
    "pulse": 80, "systolic_bp": 120, "diastolic_bp": 80, "temperature": 37.0,
    "respiratory_rate": 18, "height_cm": 170, "weight_kg": 65,
}

_counter = iter(range(1, 1_000_000))


def new_patient(api: Api, **kw) -> dict:
    n = next(_counter)
    body = {
        "cccd": f"079{n:09d}", "surname": "Nguyễn Văn", "forename": "An", "dob": "1990-05-01",
        "gender": "MALE", "phone": "0901234567", **kw,
    }
    return ok(api.post("/patients", body), 201)


def dept_id(api: Api, code: str = "NOI") -> int:
    return next(d["id"] for d in ok(api.get("/catalog/departments")) if d["code"] == code)


def register(api: Api, patient_id: int, dept: str = "NOI", **kw) -> dict:
    body = {"patient_id": patient_id, "department_id": dept_id(api, dept), "chief_complaint": "Sốt cao", **kw}
    return ok(api.post("/encounters", body), 201)


def ready_for_doctor(reception: Api, nurse: Api, doctor: Api) -> dict:
    """Patient registered, vitals taken and exam started by `doctor`."""
    p = new_patient(reception)
    enc = register(reception, p["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    return ok(doctor.post(f"/encounters/{enc['id']}/start"))


def final_dx(doctor: Api, enc_id: int, code: str = "J02") -> dict:
    return ok(doctor.post(f"/encounters/{enc_id}/diagnoses", {"icd10_code": code, "type": "FINAL"}), 201)


def today() -> str:
    return local_today().isoformat()

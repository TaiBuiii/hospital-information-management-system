from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

import app.core.audit  # noqa: F401  (registers the audit listener)
from app.api import accounts, auth, catalog, encounters, orders, patients, prescriptions, reports
from app.core import errors
from app.core.config import settings
from app.core.web import serve_frontend

app = FastAPI(title="HIS – Outpatient EMR", version="0.1.0")
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"],
    allow_credentials=True,
)
errors.install(app)

api = APIRouter(prefix="/api")


@api.get("/health")
def health():
    # the login screen lists the demo passwords only while they are the defaults it shows
    defaults = settings.demo_password == "demo123" and settings.admin_password == "admin123"
    return {"status": "ok", "demo": settings.seed_demo and defaults, "commit": settings.render_git_commit}


for r in (
    auth.router,
    accounts.router,
    accounts.audit_router,
    catalog.router,
    patients.router,
    patients.history_router,
    encounters.router,
    encounters.vitals_router,
    encounters.diagnosis_router,
    prescriptions.router,
    orders.router,
    reports.router,
):
    api.include_router(r)

app.include_router(api)
if settings.static_dir:
    serve_frontend(app, settings.static_dir)

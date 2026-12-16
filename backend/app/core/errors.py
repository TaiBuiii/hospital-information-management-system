"""One error shape for the whole API: {"error": {"code", "message", "fields"}}.

The frontend translates `code`; `message` is an English fallback.
"""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm.exc import StaleDataError


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str = "", fields: dict | None = None):
        self.status = status
        self.code = code
        self.message = message or code
        self.fields = fields or {}


def not_found(entity: str) -> AppError:
    return AppError(404, "NOT_FOUND", f"{entity} not found")


def conflict(code: str, message: str = "") -> AppError:
    return AppError(409, code, message)


def forbidden(code: str = "FORBIDDEN", message: str = "") -> AppError:
    return AppError(403, code, message)


def _body(code: str, message: str, fields: dict | None = None) -> dict:
    return {"error": {"code": code, "message": message, "fields": fields or {}}}


# Messages raised by database triggers (RAISE EXCEPTION '<CODE>') that map to client errors.
TRIGGER_CODES = {"DISPOSITION_IMMUTABLE": 409}


def install(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return JSONResponse(status_code=exc.status, content=_body(exc.code, exc.message, exc.fields))

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        fields: dict[str, str] = {}
        for err in exc.errors():
            loc = [str(p) for p in err["loc"] if p not in ("body", "query", "path")]
            fields[".".join(loc) or "_"] = err["msg"]
        return JSONResponse(status_code=422, content=_body("VALIDATION_ERROR", "Invalid input", fields))

    @app.exception_handler(StaleDataError)
    async def _stale(_: Request, exc: StaleDataError):
        return JSONResponse(status_code=409, content=_body("STALE_VERSION", "The record was changed by someone else"))

    @app.exception_handler(IntegrityError)
    async def _integrity(_: Request, exc: IntegrityError):
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None) or ""
        if "unique" in str(exc.orig).lower() or constraint.startswith("uq_"):
            return JSONResponse(
                status_code=409, content=_body("DUPLICATE", "Duplicate value", {"constraint": constraint})
            )
        return JSONResponse(
            status_code=409, content=_body("CONFLICT", "Constraint violated", {"constraint": constraint})
        )

    @app.exception_handler(DBAPIError)
    async def _dbapi(_: Request, exc: DBAPIError):
        text = str(exc.orig)
        for code, status in TRIGGER_CODES.items():
            if code in text:
                return JSONResponse(status_code=status, content=_body(code, code))
        raise exc

import re

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    database_url: str = "postgresql+psycopg://his:his@localhost:5433/his"
    jwt_secret: str = "change-me"
    jwt_expire_minutes: int = 480
    upload_dir: str = "uploads"
    timezone: str = "Asia/Ho_Chi_Minh"  # the hospital's day boundary
    max_upload_mb: int = 10
    admin_username: str = "admin"
    admin_password: str = "admin123"
    seed_demo: bool = False
    demo_password: str = "demo123"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    static_dir: str = ""  # built frontend to serve from this process; empty when a web server does it
    file_storage: str = "disk"  # "db" on hosts without a persistent disk
    render_git_commit: str = ""  # set by Render; the deploy job waits until the new commit answers

    @field_validator("database_url")
    @classmethod
    def _driver(cls, v: str) -> str:
        # hosting providers hand out postgres:// or postgresql://; SQLAlchemy needs the driver named
        return re.sub(r"^postgres(ql)?://", "postgresql+psycopg://", v)


settings = Settings()

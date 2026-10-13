"""환경변수 설정. 비밀값에는 기본값을 두지 않는다 (시큐어코딩가이드 하드코드된 중요정보)."""

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    database_path: Path
    photo_dir: Path
    session_secret: str
    photoguard_api_base: str
    photoguard_api_key: str
    photoguard_webhook_secret: str
    photoguard_partner_id: str
    allowed_origin: str


@lru_cache
def get_settings() -> Settings:
    env = os.environ
    return Settings(
        database_path=Path(env.get("DATABASE_PATH", "data/demo.sqlite3")),
        photo_dir=Path(env.get("PHOTO_DIR", "data/photos")),
        session_secret=env["SESSION_SECRET"],
        photoguard_api_base=env["PHOTOGUARD_API_BASE"].rstrip("/"),
        photoguard_api_key=env["PHOTOGUARD_API_KEY"],
        photoguard_webhook_secret=env["PHOTOGUARD_WEBHOOK_SECRET"],
        photoguard_partner_id=env["PHOTOGUARD_PARTNER_ID"],
        allowed_origin=env["ALLOWED_ORIGIN"].rstrip("/"),
    )

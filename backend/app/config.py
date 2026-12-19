import os
import secrets
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    gemini_api_key: str = ""
    gemini_api_keys: str = ""
    gemini_model: str = "gemini-helium"
    gemini_transcribe_model: str = "gemini-3.5-transcribe"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/task_coordinator"

    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/integrations/google/callback"

    app_secret_key: str = ""
    frontend_origins: str = "http://localhost:3000,http://localhost:8081"
    port: int = 8000

    def resolved_gemini_api_keys(self) -> list[str]:
        candidates: list[str] = []
        if self.gemini_api_keys.strip():
            for chunk in self.gemini_api_keys.replace("\n", ",").replace(";", ",").split(","):
                cleaned = chunk.strip()
                if cleaned:
                    candidates.append(cleaned)
        if self.gemini_api_key.strip():
            candidates.append(self.gemini_api_key.strip())
        for idx in range(1, 11):
            extra = os.environ.get(f"GEMINI_API_KEY_{idx}", "").strip()
            if extra:
                candidates.append(extra)

        seen: set[str] = set()
        unique_keys: list[str] = []
        for k in candidates:
            if k not in seen:
                seen.add(k)
                unique_keys.append(k)
        return unique_keys

    def resolved_database_url(self) -> str:
        url = self.database_url.strip()
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url[len("postgres://") :]
        elif url.startswith("postgresql://") and "+psycopg" not in url:
            url = "postgresql+psycopg://" + url[len("postgresql://") :]
        return url

    def resolved_secret_key(self) -> str:
        if self.app_secret_key.strip():
            return self.app_secret_key.strip()
        return _RUNTIME_EPHEMERAL_SECRET

    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.frontend_origins.split(",") if origin.strip()]


_RUNTIME_EPHEMERAL_SECRET = secrets.token_urlsafe(32)


@lru_cache
def get_settings() -> Settings:
    return Settings()

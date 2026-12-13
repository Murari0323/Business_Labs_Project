from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"
LOCAL_ENV = Path(__file__).resolve().parents[1] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=[str(ROOT_ENV), str(LOCAL_ENV)],
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_provider: str = "auto"

    gemini_api_key: str = ""
    gemini_fast_model: str = "gemini-2.5-flash"
    gemini_smart_model: str = "gemini-2.5-flash"

    groq_api_key: str = ""
    groq_fast_model: str = "llama-3.1-8b-instant"
    groq_smart_model: str = "llama-3.3-70b-versatile"

    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"

    anthropic_api_key: str = ""
    claude_fast_model: str = "claude-haiku-4-5-20251001"
    claude_smart_model: str = "claude-sonnet-4-5-20250929"

    task3_port: int = 8003
    task3_db_path: str = str(Path(__file__).resolve().parents[1] / "data" / "meeting_scope.db")
    knowledge_brain_url: str = "http://localhost:8001"
    default_hourly_rate: float = 100.0
    default_currency: str = "USD"
    request_timeout_seconds: float = 25.0


settings = Settings()

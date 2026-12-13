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
    gemini_model: str = "gemini-2.5-flash"

    groq_api_key: str = ""
    groq_model: str = "llama-3.3-70b-versatile"

    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"

    anthropic_api_key: str = ""
    claude_fast_model: str = "claude-haiku-4-5-20251001"
    claude_smart_model: str = "claude-sonnet-4-5-20250929"
    claude_vision_model: str = "claude-haiku-4-5-20251001"

    task1_port: int = 8001
    task1_db_path: str = str(Path(__file__).resolve().parents[1] / "data" / "knowledge_brain.db")
    image_cache_dir: str = str(Path(__file__).resolve().parents[1] / "data" / "images")

    sitemap_url: str = "https://support.brilliantdirectories.com/support/sitemap.xml"
    crawl_delay_seconds: float = 0.5
    crawl_concurrency: int = 3
    crawl_max_retries: int = 3
    request_timeout_seconds: float = 20.0

    embedding_model: str = "BAAI/bge-small-en-v1.5"
    chunk_max_chars: int = 1400
    chunk_overlap_chars: int = 180
    retrieval_top_k: int = 6
    min_relevance_threshold: float = 0.56


settings = Settings()

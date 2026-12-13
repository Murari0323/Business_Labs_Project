from typing import Literal, Optional
from pydantic import BaseModel, Field


class QueryRequest(BaseModel):
    question: str = Field(..., min_length=3, max_length=4000, description="User or downstream agent question")
    top_k: int = Field(default=6, ge=1, le=20)
    retrieval_mode: Literal["hybrid", "semantic", "keyword"] = "hybrid"
    model_override: Optional[str] = Field(default=None, description="Optional Claude model ID override for evals/routing")
    include_images: bool = True
    caller: str = Field(default="unknown", description="Caller identifier (e.g., ui, inbox-agent, meeting-to-scope)")


class SourceReference(BaseModel):
    article_id: str
    title: str
    url: str
    section: str = ""
    snippet: str = ""
    relevance: float = Field(..., ge=0.0, le=1.0)
    image_urls: list[str] = Field(default_factory=list)


class ImageReference(BaseModel):
    image_url: str
    article_url: str
    article_title: str
    description: str
    confidence_note: str = ""


class QueryResponse(BaseModel):
    request_id: str
    answer: str
    status: Literal["answered", "insufficient_evidence", "error"]
    sources: list[SourceReference] = Field(default_factory=list)
    images: list[ImageReference] = Field(default_factory=list)
    confidence: float = Field(..., ge=0.0, le=1.0)
    needs_human: bool = False
    escalation_id: Optional[str] = None
    model_used: str = ""
    latency_ms: int = 0
    cost_usd: float = 0.0


class IngestionRunRequest(BaseModel):
    sitemap_url: Optional[str] = Field(default=None, description="Optional custom help-center sitemap URL")
    max_pages: Optional[int] = Field(default=None, ge=1, le=5000, description="Limit pages for quick/dev crawl")
    process_images: bool = True
    force_reprocess: bool = False


class IngestionStatusResponse(BaseModel):
    job_id: Optional[str] = None
    status: str
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    total_sitemap_urls: int = 0
    added: int = 0
    updated: int = 0
    unchanged: int = 0
    removed: int = 0
    failed: int = 0
    active_articles: int = 0
    total_chunks: int = 0
    total_images: int = 0
    error: Optional[str] = None


class EscalationCreateRequest(BaseModel):
    question: str = Field(..., min_length=3)
    reason: str = Field(default="insufficient_evidence")
    context: dict = Field(default_factory=dict)


class EscalationResolveRequest(BaseModel):
    expert_answer: str = Field(..., min_length=5)
    supporting_urls: list[str] = Field(default_factory=list)
    reviewer: str = Field(default="human_expert")
    expires_days: Optional[int] = Field(default=180, ge=1, le=3650)


class EscalationRecord(BaseModel):
    id: str
    question: str
    reason: str
    status: Literal["open", "resolved"]
    expert_answer: Optional[str] = None
    supporting_urls: list[str] = Field(default_factory=list)
    reviewer: Optional[str] = None
    expires_at: Optional[str] = None
    created_at: str
    resolved_at: Optional[str] = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str = "knowledge-brain"
    active_articles: int
    total_chunks: int
    open_escalations: int
    anthropic_configured: bool

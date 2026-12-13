from typing import Literal, Optional
from pydantic import BaseModel, Field


FeasibilityCategory = Literal[
    "existing_configuration",
    "existing_feature_with_limitation",
    "potential_custom_development",
    "needs_clarification",
]


class RequirementItem(BaseModel):
    req_id: str
    description: str
    source_passage: str
    meeting_id: str
    status: Literal["confirmed", "unclear", "disputed"] = "confirmed"
    priority: Literal["must_have", "should_have", "optional"] = "must_have"
    explicit_or_inferred: Literal["explicit", "inferred"] = "explicit"
    feasibility: FeasibilityCategory = "needs_clarification"
    feasibility_notes: str = ""
    knowledge_urls: list[str] = Field(default_factory=list)
    acceptance_criteria: str = ""
    dependencies: list[str] = Field(default_factory=list)


class TaskEstimate(BaseModel):
    task_id: str
    req_id: str
    title: str
    low_hours: float = Field(..., ge=0.0)
    likely_hours: float = Field(..., ge=0.0)
    high_hours: float = Field(..., ge=0.0)
    reasoning: str
    assumptions: list[str] = Field(default_factory=list)
    uncertainty: Literal["low", "medium", "high"] = "medium"


class ScopeOfWork(BaseModel):
    project_objective: str
    current_problem: str
    agreed_requirements: list[str]
    proposed_solution: str
    deliverables: list[str]
    explicit_exclusions: list[str]
    assumptions_and_dependencies: list[str]
    acceptance_criteria: list[str]
    client_responsibilities: list[str]
    open_questions_and_risks: list[str]


class ProposalDocument(BaseModel):
    executive_summary: str
    problem_and_solution: str
    scope_and_deliverables: list[str]
    timeline_and_milestones: list[str]
    total_low_hours: float
    total_likely_hours: float
    total_high_hours: float
    hourly_rate: float
    currency: str
    estimated_likely_cost: float
    pricing_assumptions: list[str]
    exclusions_and_dependencies: list[str]
    risks_and_open_questions: list[str]
    next_steps: str


class ScopeDiffItem(BaseModel):
    change_type: Literal["added", "modified", "removed", "out_of_scope"]
    req_id: str
    summary: str
    impact_notes: str
    requires_extra_quote: bool = False


class ScopeDiffReport(BaseModel):
    baseline_version: int
    new_version: int
    items: list[ScopeDiffItem] = Field(default_factory=list)
    delta_likely_hours: float = 0.0
    summary: str = ""


class AnalyzeTranscriptRequest(BaseModel):
    project_id: Optional[str] = None
    project_name: str = Field(..., min_length=2)
    client_name: str = Field(..., min_length=2)
    meeting_title: str = Field(default="Discovery Meeting")
    meeting_date: str = Field(default="2026-12-10")
    transcript: str = Field(..., min_length=30)
    hourly_rate: Optional[float] = None
    currency: Optional[str] = None
    model_override: Optional[str] = None


class ApproveVersionRequest(BaseModel):
    reviewer: str = Field(..., min_length=2)
    notes: str = Field(default="Approved for client delivery")

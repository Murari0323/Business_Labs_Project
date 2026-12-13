"use client";

import React, { useEffect, useState } from "react";
import type { CategoryAutonomyState, CustomerEmail, DraftOutput, KnowledgeQueryResult, StoredInteraction } from "@/types";

const TASK1_URL = process.env.NEXT_PUBLIC_TASK1_URL ?? "http://localhost:8001";
const TASK3_URL = process.env.NEXT_PUBLIC_TASK3_URL ?? "http://localhost:8003";

type TabId = "knowledge" | "inbox" | "scope" | "evals";
type ScopeSubTab = "requirements" | "scope" | "estimates" | "proposal" | "diff";

const CATEGORY_LABELS: Record<string, string> = {
  how_to: "How-To Question",
  troubleshooting: "Troubleshooting",
  project_request: "Project Request",
  refund_cancellation: "Refund / Cancel",
  complaint: "Complaint",
  quote_request: "Quote Request",
  follow_up: "Follow-Up",
};

const FEASIBILITY_LABELS: Record<string, { label: string; cls: string }> = {
  existing_configuration: { label: "Existing Setting", cls: "good" },
  existing_feature_with_limitation: { label: "Partial Feature", cls: "info" },
  potential_custom_development: { label: "Custom Dev", cls: "warn" },
  needs_clarification: { label: "Needs Clarification", cls: "bad" },
};

interface ChatTurn {
  id: string;
  question: string;
  response: Record<string, unknown>;
}

function AnswerProse({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).filter((b) => b.trim().length > 0);
  return (
    <div>
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        const first = lines[0]?.trim() ?? "";
        const isHeading = first.endsWith(":") && lines.length > 1;
        return (
          <div key={i} style={{ marginBottom: i < blocks.length - 1 ? 10 : 0 }}>
            {isHeading ? (
              <>
                <div style={{ fontWeight: 700, marginBottom: 3 }}>{first}</div>
                <div style={{ whiteSpace: "pre-wrap", color: "#334155" }}>{lines.slice(1).join("\n")}</div>
              </>
            ) : (
              <div style={{ whiteSpace: "pre-wrap" }}>{block}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function UnifiedWorkspacePage() {
  const [tab, setTab] = useState<TabId>("knowledge");
  const [task1Up, setTask1Up] = useState(false);
  const [task3Up, setTask3Up] = useState(false);

  // --- Task 1 State ---
  const [kbQuestion, setKbQuestion] = useState("");
  const [kbMode, setKbMode] = useState<"hybrid" | "semantic" | "keyword">("hybrid");
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [ingestionStatus, setIngestionStatus] = useState<Record<string, unknown> | null>(null);
  const [escalations, setEscalations] = useState<Array<Record<string, unknown>>>([]);
  const [resolveTexts, setResolveTexts] = useState<Record<string, string>>({});
  const [showCustomDoc, setShowCustomDoc] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customContent, setCustomContent] = useState("");
  const [customMsg, setCustomMsg] = useState<string | null>(null);
  const [customSitemapUrl, setCustomSitemapUrl] = useState("");

  // --- Task 2 State ---
  const [emails, setEmails] = useState<CustomerEmail[]>([]);
  const [showUnseenEmail, setShowUnseenEmail] = useState(false);
  const [unseenSender, setUnseenSender] = useState("Alex Client");
  const [unseenSubject, setUnseenSubject] = useState("");
  const [unseenBody, setUnseenBody] = useState("");
  const [emailFilter, setEmailFilter] = useState("all");
  const [emailSearch, setEmailSearch] = useState("");
  const [selectedEmail, setSelectedEmail] = useState<CustomerEmail | null>(null);
  const [autonomy, setAutonomy] = useState<CategoryAutonomyState[]>([]);
  const [interactions, setInteractions] = useState<StoredInteraction[]>([]);
  const [learnedRules, setLearnedRules] = useState<Array<{ id: string; category: string; ruleText: string; active: boolean }>>([]);
  const [promptVersion, setPromptVersion] = useState<"inbox-v1.1" | "inbox-v1.0">("inbox-v1.1");
  const [draftLoading, setDraftLoading] = useState(false);
  const [currentDraft, setCurrentDraft] = useState<{
    interaction: StoredInteraction;
    draft: DraftOutput;
    knowledge: KnowledgeQueryResult;
  } | null>(null);
  const [editedReply, setEditedReply] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);

  // --- Task 3 State ---
  const [samples, setSamples] = useState<Array<{ filename: string; content: string }>>([]);
  const [projectId, setProjectId] = useState("");
  const [projectName, setProjectName] = useState("LocalHealthDir Phase 1");
  const [clientName, setClientName] = useState("LocalHealthDir");
  const [meetingTitle, setMeetingTitle] = useState("Meeting A — Discovery");
  const [transcript, setTranscript] = useState("");
  const [scopeLoading, setScopeLoading] = useState(false);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const [scopeResult, setScopeResult] = useState<Record<string, unknown> | null>(null);
  const [scopeSubTab, setScopeSubTab] = useState<ScopeSubTab>("requirements");
  const [reviewerName, setReviewerName] = useState("Senior Consultant");
  const [copiedProposal, setCopiedProposal] = useState(false);

  // --- Tab 4 Evals State ---
  const [evalsData, setEvalsData] = useState<Record<string, Record<string, unknown> | null>>({});

  async function refreshServiceHealth() {
    try {
      const [st, esc] = await Promise.all([
        fetch(`${TASK1_URL}/ingestion/status`).then((r) => r.json()),
        fetch(`${TASK1_URL}/escalations?status=open`).then((r) => r.json()),
      ]);
      setIngestionStatus(st);
      setEscalations(esc.escalations ?? []);
      setTask1Up(true);
      setKbError(null);
    } catch {
      setTask1Up(false);
      setKbError("Knowledge Brain API is unreachable at " + TASK1_URL);
    }

    try {
      const h3 = await fetch(`${TASK3_URL}/health`);
      setTask3Up(h3.ok);
    } catch {
      setTask3Up(false);
    }
  }

  async function loadInboxData() {
    const res = await fetch("/api/emails").then((r) => r.json());
    setEmails(res.emails ?? []);
    setInteractions(res.interactions ?? []);
    setAutonomy(res.autonomy ?? []);
    setLearnedRules(res.learnedRules ?? []);
    if (!selectedEmail && res.emails?.length) {
      setSelectedEmail(res.emails[0]);
    }
  }

  async function loadSamples() {
    const res = await fetch("/api/transcripts").then((r) => r.json());
    setSamples(res.samples ?? []);
    if (!transcript && res.samples?.length) {
      setTranscript(res.samples[0].content);
    }
  }

  async function loadEvals() {
    const res = await fetch("/api/evals").then((r) => r.json());
    setEvalsData(res);
  }

  useEffect(() => {
    refreshServiceHealth();
    loadInboxData();
    loadSamples();
    loadEvals();
    const timer = setInterval(refreshServiceHealth, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function askKnowledgeBrain(questionOverride?: string) {
    const q = (questionOverride ?? kbQuestion).trim();
    if (!q) return;
    setKbLoading(true);
    setKbError(null);
    try {
      const resp = await fetch(`${TASK1_URL}/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, retrieval_mode: kbMode, caller: "ui" }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setChatHistory((prev) => [...prev, { id: String(data.request_id ?? Date.now()), question: q, response: data }]);
      setKbQuestion("");
      refreshServiceHealth();
    } catch (e) {
      setKbError(e instanceof Error ? e.message : "Knowledge Brain request failed");
    } finally {
      setKbLoading(false);
    }
  }

  async function triggerCrawl(maxPages: number) {
    setKbError(null);
    try {
      await fetch(`${TASK1_URL}/ingestion/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sitemap_url: customSitemapUrl.trim() || null,
          max_pages: maxPages,
          process_images: true,
        }),
      });
      setTimeout(refreshServiceHealth, 2000);
    } catch {
      setKbError("Could not start ingestion job.");
    }
  }

  async function saveCustomDoc() {
    if (!customTitle.trim() || customContent.trim().length < 20) return;
    const res = await fetch(`${TASK1_URL}/articles/custom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: customTitle, content: customContent }),
    }).then((r) => r.json());
    setCustomMsg(`Indexed "${res.title}" (${res.chunks_indexed} chunks)`);
    setCustomTitle("");
    setCustomContent("");
    refreshServiceHealth();
  }

  async function resolveEscalation(escId: string) {
    const text = (resolveTexts[escId] ?? "").trim();
    if (!text) return;
    await fetch(`${TASK1_URL}/escalations/${escId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expert_answer: text, reviewer: "human_expert" }),
    });
    setResolveTexts((prev) => ({ ...prev, [escId]: "" }));
    refreshServiceHealth();
  }

  async function generateDraftForSelected() {
    if (!selectedEmail) return;
    setDraftLoading(true);
    setReviewMsg(null);
    try {
      const data = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...selectedEmail, promptVersion }),
      }).then((r) => r.json());
      if (data.error) throw new Error(data.error);
      setCurrentDraft(data);
      setEditedReply(data.draft.suggestedReply);
      setAutonomy(data.autonomy ?? []);
      loadInboxData();
    } catch (e) {
      setReviewMsg(e instanceof Error ? e.message : "Failed to generate draft");
    } finally {
      setDraftLoading(false);
    }
  }

  async function submitReview(action: "approve" | "edit" | "reject" | "escalate") {
    if (!currentDraft) return;
    const res = await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "decision",
        interactionId: currentDraft.interaction.id,
        action,
        finalReply: editedReply,
        correctionReason,
      }),
    }).then((r) => r.json());
    setAutonomy(res.autonomy ?? []);
    setReviewMsg(`Recorded: ${res.interaction?.approvalOutcome ?? action}`);
    setCorrectionReason("");
    loadInboxData();
  }

  async function analyzeMeeting() {
    setScopeLoading(true);
    setScopeError(null);
    try {
      const resp = await fetch(`${TASK3_URL}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId || null,
          project_name: projectName,
          client_name: clientName,
          meeting_title: meetingTitle,
          transcript,
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setScopeResult(data);
      setProjectId(data.project_id);
      setScopeSubTab(data.diff ? "diff" : "requirements");
    } catch (e) {
      setScopeError(e instanceof Error ? e.message : "Task 3 service unavailable");
    } finally {
      setScopeLoading(false);
    }
  }

  async function approveScopeVersion() {
    if (!scopeResult) return;
    const pid = String(scopeResult.project_id);
    const ver = Number(scopeResult.version_number);
    const res = await fetch(`${TASK3_URL}/projects/${pid}/versions/${ver}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewer: reviewerName, notes: "Approved in UI" }),
    }).then((r) => r.json());
    setScopeResult({ ...scopeResult, approval_status: res.approval_status, approved_by: res.approved_by });
  }

  function copyProposalText() {
    if (!scopeResult) return;
    const p = scopeResult.proposal as Record<string, unknown>;
    const text = [
      `PROPOSAL: ${projectName} (${clientName})`,
      `\nExecutive Summary:\n${p.executive_summary}`,
      `\nDeliverables:\n${((p.scope_and_deliverables as string[]) ?? []).map((d) => `- ${d}`).join("\n")}`,
      `\nEstimated Effort: ${p.total_low_hours}–${p.total_high_hours}h (Likely: ${p.total_likely_hours}h)`,
      `Estimated Cost: ${p.currency} ${p.estimated_likely_cost} (@ ${p.hourly_rate} ${p.currency}/hr)`,
      `\nNext Steps:\n${p.next_steps}`,
    ].join("\n");
    navigator.clipboard.writeText(text);
    setCopiedProposal(true);
    setTimeout(() => setCopiedProposal(false), 2000);
  }

  const filteredEmails = emails.filter((e) => {
    const catOk = emailFilter === "all" || e.expectedCategory === emailFilter;
    const q = emailSearch.trim().toLowerCase();
    const searchOk = !q || e.subject.toLowerCase().includes(q) || e.senderName.toLowerCase().includes(q);
    return catOk && searchOk;
  });

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">AI</div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>AI Tech Consultant</div>
              <div className="status-pills">
                <span className="status-pill"><span className={`dot ${task1Up ? "ok" : "down"}`} />Knowledge Brain</span>
                <span className="status-pill"><span className="dot ok" />Inbox Agent</span>
                <span className="status-pill"><span className={`dot ${task3Up ? "ok" : "down"}`} />Scope Builder</span>
              </div>
            </div>
          </div>

          <nav className="nav-tabs">
            <button className={`nav-tab ${tab === "knowledge" ? "active" : ""}`} onClick={() => setTab("knowledge")}>
              1. Knowledge Brain
            </button>
            <button className={`nav-tab ${tab === "inbox" ? "active" : ""}`} onClick={() => setTab("inbox")}>
              2. Inbox Agent
            </button>
            <button className={`nav-tab ${tab === "scope" ? "active" : ""}`} onClick={() => setTab("scope")}>
              3. Meeting to Scope
            </button>
            <button className={`nav-tab ${tab === "evals" ? "active" : ""}`} onClick={() => { setTab("evals"); loadEvals(); }}>
              4. Evals & Metrics
            </button>
          </nav>
        </div>
      </header>

      <main className="container">
        {tab === "knowledge" && (
          <div className="grid-main">
            <div>
              <div className="card">
                <h2 className="card-title">Knowledge Base Sync</h2>
                <div className="metric-grid" style={{ gridTemplateColumns: "1fr 1fr", marginBottom: 12 }}>
                  <div className="metric-box" style={{ padding: 10 }}>
                    <div className="muted">Articles</div>
                    <div className="metric-val">{String(ingestionStatus?.active_articles ?? 0)}</div>
                  </div>
                  <div className="metric-box" style={{ padding: 10 }}>
                    <div className="muted">Chunks</div>
                    <div className="metric-val">{String(ingestionStatus?.total_chunks ?? 0)}</div>
                  </div>
                </div>
                <div className="muted" style={{ marginBottom: 8 }}>
                  Screenshots indexed: <strong>{String(ingestionStatus?.total_images ?? 0)}</strong> · Status:{" "}
                  <strong>{String(ingestionStatus?.status ?? "idle")}</strong>
                </div>
                <input
                  className="input"
                  style={{ marginBottom: 8 }}
                  value={customSitemapUrl}
                  onChange={(e) => setCustomSitemapUrl(e.target.value)}
                  placeholder="Optional custom sitemap.xml URL (defaults to Brilliant Directories)"
                />
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn secondary" onClick={() => triggerCrawl(25)}>Sync 25 Articles</button>
                  <button className="btn secondary" onClick={() => setShowCustomDoc(!showCustomDoc)}>
                    {showCustomDoc ? "Close Custom Doc" : "+ Add Policy / Doc"}
                  </button>
                </div>

                {showCustomDoc && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <label className="muted">Document Title</label>
                    <input className="input" value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} placeholder="e.g., Refund & Cancellation Policy" />
                    <label className="muted" style={{ display: "block", marginTop: 8 }}>Content</label>
                    <textarea className="textarea" rows={4} value={customContent} onChange={(e) => setCustomContent(e.target.value)} placeholder="Enter policy details, steps, or FAQ..." />
                    <button className="btn" style={{ marginTop: 8 }} onClick={saveCustomDoc}>Index into Brain</button>
                    {customMsg && <div className="badge good" style={{ marginLeft: 8 }}>{customMsg}</div>}
                  </div>
                )}
              </div>

              <div className="card">
                <h2 className="card-title">Human Expert Queue ({escalations.length} open)</h2>
                {escalations.length === 0 ? (
                  <div className="muted">All questions answered. Ask an out-of-scope question to test automatic escalation.</div>
                ) : (
                  escalations.slice(0, 4).map((esc) => {
                    const eid = String(esc.id);
                    return (
                      <div key={eid} className="list-item" style={{ cursor: "default" }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{String(esc.question)}</div>
                        <div className="muted" style={{ marginTop: 2 }}>Reason: {String(esc.reason)}</div>
                        <input
                          className="input"
                          placeholder="Type verified expert answer..."
                          value={resolveTexts[eid] ?? ""}
                          onChange={(e) => setResolveTexts((prev) => ({ ...prev, [eid]: e.target.value }))}
                        />
                        <button className="btn good" style={{ marginTop: 6 }} onClick={() => resolveEscalation(eid)}>
                          Save to Knowledge Memory
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h2 className="card-title" style={{ margin: 0 }}>Product Knowledge Assistant</h2>
                <select className="select" style={{ width: 175, marginTop: 0 }} value={kbMode} onChange={(e) => setKbMode(e.target.value as "hybrid" | "semantic" | "keyword")}>
                  <option value="hybrid">Hybrid Search</option>
                  <option value="semantic">Semantic Vector</option>
                  <option value="keyword">Keyword FTS5</option>
                </select>
              </div>

              {kbError && <div className="badge bad" style={{ marginBottom: 10 }}>{kbError}</div>}

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                <button className="btn chip" onClick={() => askKnowledgeBrain("How do I import members via CSV file?")}>
                  Import members via CSV
                </button>
                <button className="btn chip" onClick={() => askKnowledgeBrain("How do I override and edit default CSS stylesheets?")}>
                  Edit default CSS
                </button>
                <button className="btn chip" onClick={() => askKnowledgeBrain("Can I send a mass email campaign?")}>
                  Mass email campaign
                </button>
                <button className="btn chip" onClick={() => askKnowledgeBrain("What is the enterprise SLA penalty for Antarctica?")}>
                  Trigger Escalation
                </button>
              </div>

              <div className="chat-feed">
                {chatHistory.length === 0 && (
                  <div className="muted" style={{ padding: "36px 12px", textAlign: "center" }}>
                    Ask any question about Brilliant Directories or click a quick topic above to see grounded answers, clickable citations, and escalation handling.
                  </div>
                )}
                {chatHistory.map((turn) => {
                  const r = turn.response;
                  const sources = (r.sources as Array<Record<string, unknown>>) ?? [];
                  const images = (r.images as Array<Record<string, unknown>>) ?? [];
                  return (
                    <React.Fragment key={turn.id}>
                      <div className="bubble-user">{turn.question}</div>
                      <div className="bubble-ai">
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                          <span className={`badge ${r.status === "answered" ? "good" : "warn"}`}>
                            {r.status === "answered" ? "Grounded Answer" : "Escalated to Expert"}
                          </span>
                          <span className="badge info">{Math.round(Number(r.confidence ?? 0) * 100)}% confidence</span>
                          <span className="badge">{String(r.latency_ms)} ms</span>
                        </div>
                        <AnswerProse text={String(r.answer)} />
                        {sources.length > 0 && (
                          <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                            <div className="muted" style={{ fontWeight: 700, marginBottom: 4 }}>Sources</div>
                            {sources.slice(0, 3).map((s, idx) => (
                              <div key={idx} style={{ fontSize: 13, marginBottom: 3 }}>
                                [{idx + 1}]{" "}
                                <a href={String(s.url)} target="_blank" rel="noreferrer">
                                  {String(s.title).replace(/Â»/g, "»")}
                                </a>{" "}
                                <span className="muted">({Math.round(Number(s.relevance ?? 0) * 100)}% match)</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {images.length > 0 && (
                          <div style={{ marginTop: 8 }}>
                            <div className="muted" style={{ fontWeight: 700, marginBottom: 4 }}>Related Screenshots</div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                              {images.slice(0, 3).map((img, idx) => (
                                <a key={idx} className="badge info" href={String(img.image_url)} target="_blank" rel="noreferrer">
                                  View Screenshot {idx + 1}
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                <input
                  className="input"
                  style={{ marginTop: 0 }}
                  placeholder="Ask a product, billing, or troubleshooting question..."
                  value={kbQuestion}
                  onChange={(e) => setKbQuestion(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && askKnowledgeBrain()}
                />
                <button className="btn" onClick={() => askKnowledgeBrain()} disabled={kbLoading}>
                  {kbLoading ? "Thinking..." : "Send"}
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "inbox" && (
          <div className="grid-main">
            <div>
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <h2 className="card-title" style={{ margin: 0 }}>Customer Inbox ({filteredEmails.length})</h2>
                  <button className="btn chip" onClick={() => setShowUnseenEmail(!showUnseenEmail)}>
                    {showUnseenEmail ? "Close" : "+ Test Unseen Email"}
                  </button>
                </div>
                {showUnseenEmail && (
                  <div style={{ padding: 10, background: "var(--surface-muted)", borderRadius: 8, marginBottom: 10 }}>
                    <input className="input" placeholder="Sender name" value={unseenSender} onChange={(e) => setUnseenSender(e.target.value)} />
                    <input className="input" placeholder="Email subject..." value={unseenSubject} onChange={(e) => setUnseenSubject(e.target.value)} />
                    <textarea className="textarea" rows={3} placeholder="Paste any unseen customer email body..." value={unseenBody} onChange={(e) => setUnseenBody(e.target.value)} />
                    <button
                      className="btn"
                      style={{ marginTop: 6 }}
                      onClick={() => {
                        if (!unseenSubject.trim() || !unseenBody.trim()) return;
                        const custom: CustomerEmail = {
                          id: `UNSEEN-${Date.now().toString().slice(-4)}`,
                          senderName: unseenSender || "Customer",
                          senderEmail: "customer@example.com",
                          subject: unseenSubject.trim(),
                          body: unseenBody.trim(),
                          receivedAt: new Date().toISOString(),
                        };
                        setSelectedEmail(custom);
                        setShowUnseenEmail(false);
                      }}
                    >
                      Load into Composer
                    </button>
                  </div>
                )}
                <input
                  className="input"
                  placeholder="Search subject or sender..."
                  value={emailSearch}
                  onChange={(e) => setEmailSearch(e.target.value)}
                />
                <select className="select" style={{ marginTop: 8 }} value={emailFilter} onChange={(e) => setEmailFilter(e.target.value)}>
                  <option value="all">All Categories ({emails.length})</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
                <div style={{ maxHeight: 360, overflowY: "auto", marginTop: 10 }}>
                  {filteredEmails.map((em) => (
                    <div
                      key={em.id}
                      className={`list-item ${selectedEmail?.id === em.id ? "selected" : ""}`}
                      onClick={() => setSelectedEmail(em)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                        <strong style={{ fontSize: 13 }}>{em.subject}</strong>
                        <span className={`badge ${em.expectedRisk === "high" ? "bad" : "info"}`}>
                          {CATEGORY_LABELS[em.expectedCategory ?? ""] ?? em.expectedCategory}
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: 2 }}>{em.senderName}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card">
                <h2 className="card-title">Autonomy Readiness (20-Approval Rule)</h2>
                {autonomy.map((a) => (
                  <div key={a.category} style={{ marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, alignItems: "center" }}>
                      <span style={{ fontWeight: 600 }}>{CATEGORY_LABELS[a.category] ?? a.category}</span>
                      {a.safetyLocked ? (
                        <span className="badge bad">Safety Locked</span>
                      ) : (
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <span className={`badge ${a.eligibleForAutonomy ? "good" : ""}`}>
                            {a.consecutiveUnedited} / 20
                          </span>
                          {a.eligibleForAutonomy && (
                            <button
                              className={`btn ${a.autonomyEnabled ? "good" : "secondary"}`}
                              style={{ padding: "2px 7px", fontSize: 11 }}
                              onClick={async () => {
                                const res = await fetch("/api/review", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ type: "toggle_autonomy", category: a.category, enabled: !a.autonomyEnabled }),
                                }).then((x) => x.json());
                                setAutonomy(res.autonomy ?? []);
                              }}
                            >
                              {a.autonomyEnabled ? "Auto ON" : "Enable Auto"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {!a.safetyLocked && (
                      <div className="progress-track">
                        <div
                          className={`progress-fill ${a.eligibleForAutonomy ? "done" : ""}`}
                          style={{ width: `${Math.min(100, (a.consecutiveUnedited / 20) * 100)}%` }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h2 className="card-title">Email Thread & AI Draft Composer</h2>
              {selectedEmail && (
                <div style={{ background: "var(--surface-muted)", borderRadius: 10, padding: 14, marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{selectedEmail.subject}</strong>
                    <span className="muted">{selectedEmail.id}</span>
                  </div>
                  <div className="muted" style={{ marginBottom: 8 }}>
                    From: {selectedEmail.senderName} &lt;{selectedEmail.senderEmail}&gt;
                  </div>
                  <div style={{ fontSize: 14 }}>{selectedEmail.body}</div>
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                <select
                  className="select"
                  style={{ width: 150, marginTop: 0 }}
                  value={promptVersion}
                  onChange={(e) => setPromptVersion(e.target.value as "inbox-v1.1" | "inbox-v1.0")}
                >
                  <option value="inbox-v1.1">Prompt v1.1 (Concise)</option>
                  <option value="inbox-v1.0">Prompt v1.0 (Baseline)</option>
                </select>
                <button className="btn" onClick={generateDraftForSelected} disabled={draftLoading || !selectedEmail}>
                  {draftLoading ? "Querying Knowledge Brain & Drafting..." : "Draft Reply via Knowledge Brain"}
                </button>
                {reviewMsg && <span className="badge good">{reviewMsg}</span>}
              </div>

              {currentDraft && (
                <div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                    <span className="badge info">{CATEGORY_LABELS[currentDraft.draft.category] ?? currentDraft.draft.category}</span>
                    <span className={`badge ${currentDraft.draft.riskLevel === "high" ? "bad" : "good"}`}>
                      {currentDraft.draft.riskLevel.toUpperCase()} RISK
                    </span>
                    <span className="badge">KB: {currentDraft.knowledge.status}</span>
                    <span className="badge">{currentDraft.interaction.latencyMs} ms</span>
                  </div>

                  {!currentDraft.knowledge.available && (
                    <div className="badge bad" style={{ marginBottom: 10 }}>
                      {currentDraft.knowledge.error_message}
                    </div>
                  )}

                  {currentDraft.knowledge.sources.length > 0 && (
                    <div style={{ background: "var(--primary-soft)", border: "1px solid #bfdbfe", borderRadius: 8, padding: 10, marginBottom: 12 }}>
                      <div style={{ fontWeight: 700, fontSize: 12, color: "var(--primary)", marginBottom: 4 }}>
                        Fact-Checked Against Knowledge Brain
                      </div>
                      {currentDraft.knowledge.sources.slice(0, 3).map((s, i) => (
                        <div key={i} style={{ fontSize: 13 }}>
                          • <a href={s.url} target="_blank" rel="noreferrer">{s.title.replace(/Â»/g, "»")}</a>
                        </div>
                      ))}
                    </div>
                  )}

                  <label className="muted" style={{ fontWeight: 600 }}>Editable Reply</label>
                  <textarea className="textarea" rows={9} value={editedReply} onChange={(e) => setEditedReply(e.target.value)} />
                  <input
                    className="input"
                    placeholder="If editing, record why (saved as a learned preference for future drafts)..."
                    value={correctionReason}
                    onChange={(e) => setCorrectionReason(e.target.value)}
                  />
                  <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                    <button className="btn good" onClick={() => submitReview("approve")}>Approve & Send</button>
                    <button className="btn" onClick={() => submitReview("edit")}>Save Edit & Send</button>
                    <button className="btn secondary" onClick={() => submitReview("escalate")}>Escalate to Specialist</button>
                    <button className="btn bad" onClick={() => submitReview("reject")}>Reject</button>
                  </div>
                </div>
              )}

              <div className="muted" style={{ marginTop: 16 }}>
                Total human-reviewed drafts logged: <strong>{interactions.length}</strong>
              </div>

              {learnedRules.length > 0 && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Learned Feedback Rules (Measurable & Reversible)</div>
                  {learnedRules.slice(0, 5).map((r) => (
                    <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "5px 0", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                      <span style={{ opacity: r.active ? 1 : 0.45, textDecoration: r.active ? "none" : "line-through" }}>
                        <span className="badge info" style={{ marginRight: 6 }}>{CATEGORY_LABELS[r.category] ?? r.category}</span>
                        {r.ruleText}
                      </span>
                      <button
                        className="btn secondary"
                        style={{ padding: "3px 8px", fontSize: 11 }}
                        onClick={async () => {
                          const res = await fetch("/api/review", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ type: "undo_rule", ruleId: r.id, active: !r.active }),
                          }).then((x) => x.json());
                          setLearnedRules(res.learnedRules ?? []);
                        }}
                      >
                        {r.active ? "Undo" : "Restore"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "scope" && (
          <div className="grid-main">
            <div className="card">
              <h2 className="card-title">Client Meeting Transcript</h2>
              {scopeError && <div className="badge bad" style={{ marginBottom: 8 }}>{scopeError}</div>}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {samples.map((s) => (
                  <button
                    key={s.filename}
                    className="btn chip"
                    onClick={() => {
                      setTranscript(s.content);
                      setMeetingTitle(s.filename);
                    }}
                  >
                    {s.filename.replace(".txt", "").replace(/_/g, " ")}
                  </button>
                ))}
              </div>
              <label className="muted">Project ID (keep same ID for Meeting C follow-up diff)</label>
              <input className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Auto-generated on Meeting A" />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                <div>
                  <label className="muted">Project Name</label>
                  <input className="input" value={projectName} onChange={(e) => setProjectName(e.target.value)} />
                </div>
                <div>
                  <label className="muted">Client Name</label>
                  <input className="input" value={clientName} onChange={(e) => setClientName(e.target.value)} />
                </div>
              </div>
              <label className="muted" style={{ display: "block", marginTop: 8 }}>Transcript</label>
              <textarea className="textarea" rows={11} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
              <button className="btn" style={{ marginTop: 12, width: "100%" }} onClick={analyzeMeeting} disabled={scopeLoading}>
                {scopeLoading ? "Running 5-Agent Pipeline..." : "Generate Scope, Estimates & Proposal"}
              </button>
            </div>

            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                <h2 className="card-title" style={{ margin: 0 }}>Deliverables & Human Approval</h2>
                {scopeResult && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <span className="badge info">v{String(scopeResult.version_number)}</span>
                    <span className={`badge ${scopeResult.approval_status === "approved" ? "good" : "warn"}`}>
                      {scopeResult.approval_status === "approved" ? "Approved Baseline" : "Awaiting Human Approval"}
                    </span>
                  </div>
                )}
              </div>

              {!scopeResult ? (
                <div className="muted" style={{ padding: "40px 12px", textAlign: "center" }}>
                  Load <strong>meeting a</strong> and click Generate, approve it as baseline, then load <strong>meeting c followup</strong> to see automatic scope diffing and out-of-scope flags.
                </div>
              ) : (
                <div>
                  <div className="sub-tabs">
                    <button className={`sub-tab ${scopeSubTab === "requirements" ? "active" : ""}`} onClick={() => setScopeSubTab("requirements")}>
                      Requirements ({((scopeResult.requirements as unknown[]) ?? []).length})
                    </button>
                    <button className={`sub-tab ${scopeSubTab === "scope" ? "active" : ""}`} onClick={() => setScopeSubTab("scope")}>
                      Scope of Work
                    </button>
                    <button className={`sub-tab ${scopeSubTab === "estimates" ? "active" : ""}`} onClick={() => setScopeSubTab("estimates")}>
                      Hours & Cost
                    </button>
                    <button className={`sub-tab ${scopeSubTab === "proposal" ? "active" : ""}`} onClick={() => setScopeSubTab("proposal")}>
                      Client Proposal
                    </button>
                    {Boolean(scopeResult.diff) && (
                      <button className={`sub-tab ${scopeSubTab === "diff" ? "active" : ""}`} onClick={() => setScopeSubTab("diff")}>
                        Scope Diff
                      </button>
                    )}
                  </div>

                  {scopeSubTab === "requirements" && (
                    <div>
                      {((scopeResult.requirements as Array<Record<string, unknown>>) ?? []).map((r) => {
                        const f = FEASIBILITY_LABELS[String(r.feasibility)] ?? { label: String(r.feasibility), cls: "info" };
                        return (
                          <div key={String(r.req_id)} className="list-item" style={{ cursor: "default" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                              <strong>{String(r.req_id)}</strong>
                              <div style={{ display: "flex", gap: 6 }}>
                                <span className={`badge ${f.cls}`}>{f.label}</span>
                                <span className="badge">{String(r.priority).replace("_", " ")}</span>
                              </div>
                            </div>
                            <div style={{ marginTop: 4, fontSize: 14 }}>{String(r.description)}</div>
                            <div className="muted" style={{ marginTop: 4 }}>
                              Acceptance: {String(r.acceptance_criteria)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {scopeSubTab === "scope" && (
                    <div style={{ fontSize: 14 }}>
                      <p><strong>Objective:</strong> {String((scopeResult.scope as Record<string, unknown>).project_objective)}</p>
                      <p><strong>Proposed Solution:</strong> {String((scopeResult.scope as Record<string, unknown>).proposed_solution)}</p>
                      <strong>Deliverables</strong>
                      <ul>
                        {(((scopeResult.scope as Record<string, unknown>).deliverables as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                      <strong>Explicit Exclusions</strong>
                      <ul>
                        {(((scopeResult.scope as Record<string, unknown>).explicit_exclusions as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                      <strong>Open Questions & Risks</strong>
                      <ul>
                        {(((scopeResult.scope as Record<string, unknown>).open_questions_and_risks as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {scopeSubTab === "estimates" && (
                    <div>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Task</th>
                            <th>Low</th>
                            <th>Likely</th>
                            <th>High</th>
                            <th>Uncertainty</th>
                          </tr>
                        </thead>
                        <tbody>
                          {((scopeResult.tasks as Array<Record<string, unknown>>) ?? []).map((t) => (
                            <tr key={String(t.task_id)}>
                              <td>{String(t.title)}</td>
                              <td>{String(t.low_hours)}h</td>
                              <td><strong>{String(t.likely_hours)}h</strong></td>
                              <td>{String(t.high_hours)}h</td>
                              <td><span className="badge">{String(t.uncertainty)}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="metric-grid" style={{ marginTop: 14 }}>
                        <div className="metric-box">
                          <div className="muted">Likely Hours</div>
                          <div className="metric-val">{String((scopeResult.proposal as Record<string, unknown>).total_likely_hours)}h</div>
                        </div>
                        <div className="metric-box">
                          <div className="muted">Estimated Cost</div>
                          <div className="metric-val">
                            {String((scopeResult.proposal as Record<string, unknown>).currency)}{" "}
                            {String((scopeResult.proposal as Record<string, unknown>).estimated_likely_cost)}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {scopeSubTab === "proposal" && (
                    <div style={{ fontSize: 14 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                        <strong>Client-Ready Proposal</strong>
                        <button className="btn secondary" onClick={copyProposalText}>
                          {copiedProposal ? "Copied!" : "Copy Proposal"}
                        </button>
                      </div>
                      <p>{String((scopeResult.proposal as Record<string, unknown>).executive_summary)}</p>
                      <strong>Timeline & Milestones</strong>
                      <ul>
                        {(((scopeResult.proposal as Record<string, unknown>).timeline_and_milestones as string[]) ?? []).map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                      <strong>Pricing Assumptions</strong>
                      <ul>
                        {(((scopeResult.proposal as Record<string, unknown>).pricing_assumptions as string[]) ?? []).map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                      <p><strong>Next Steps:</strong> {String((scopeResult.proposal as Record<string, unknown>).next_steps)}</p>
                    </div>
                  )}

                  {scopeSubTab === "diff" && Boolean(scopeResult.diff) && (
                    <div>
                      <div style={{ fontWeight: 700, marginBottom: 8 }}>
                        {String((scopeResult.diff as Record<string, unknown>).summary)}
                      </div>
                      {(((scopeResult.diff as Record<string, unknown>).items as Array<Record<string, unknown>>) ?? []).map((d, i) => (
                        <div key={i} className="list-item" style={{ cursor: "default" }}>
                          <span className={`badge ${d.change_type === "out_of_scope" ? "bad" : d.change_type === "removed" ? "warn" : "info"}`}>
                            {String(d.change_type).replace(/_/g, " ").toUpperCase()}
                          </span>
                          <div style={{ marginTop: 4, fontWeight: 600 }}>{String(d.summary)}</div>
                          <div className="muted">{String(d.impact_notes)}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {scopeResult.approval_status !== "approved" && (
                    <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", gap: 8, alignItems: "center" }}>
                      <input className="input" style={{ marginTop: 0, maxWidth: 220 }} value={reviewerName} onChange={(e) => setReviewerName(e.target.value)} />
                      <button className="btn good" onClick={approveScopeVersion}>
                        Approve & Lock Baseline
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "evals" && (
          <div>
            <div className="metric-grid">
              {[
                { key: "task1", title: "Task 1: Knowledge Brain" },
                { key: "task2", title: "Task 2: Inbox Agent" },
                { key: "task3", title: "Task 3: Meeting to Scope" },
              ].map((t) => {
                const d = evalsData[t.key];
                return (
                  <div key={t.key} className="card" style={{ marginBottom: 0 }}>
                    <h3 className="card-title">{t.title}</h3>
                    {!d ? (
                      <div className="muted">No eval_results.csv found yet. Run the evaluation scripts to populate live numbers.</div>
                    ) : (
                      <div>
                        <div className="metric-val">{String(d.passRate)}% pass</div>
                        <div className="muted" style={{ marginTop: 6 }}>
                          Passed: <strong>{String(d.passed)} / {String(d.totalRows)}</strong> cases<br />
                          Avg latency: <strong>{String(d.avgLatencyMs)} ms</strong><br />
                          Total cost: <strong>${String(d.totalCostUsd)}</strong><br />
                          Models: <strong>{((d.models as string[]) ?? []).join(", ")}</strong>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

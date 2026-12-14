"use client";

import React, { useState } from "react";
import { ExternalLinkIcon, RefreshIcon, SendIcon, SparklesIcon } from "./Icons";

interface ChatTurn {
  id: string;
  question: string;
  response: Record<string, unknown>;
}

interface Props {
  task1Url: string;
  ingestionStatus: Record<string, unknown> | null;
  escalations: Array<Record<string, unknown>>;
  kbError: string | null;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={idx} style={{ color: "var(--muted)" }}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={idx} style={{ background: "#f1f5f9", padding: "1px 5px", borderRadius: 4, fontSize: 12 }}>
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function AnswerProse({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).filter((b) => b.trim().length > 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {blocks.map((block, i) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        const allBullets = lines.every((l) => l.startsWith("- ") || l.startsWith("• "));
        const allNumbered = lines.every((l) => /^\d+\.\s+/.test(l));
        if (allBullets) {
          return (
            <ul key={i} style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
              {lines.map((l, j) => (
                <li key={j}>{renderInlineMarkdown(l.replace(/^[-•]\s+/, ""))}</li>
              ))}
            </ul>
          );
        }
        if (allNumbered) {
          return (
            <ol key={i} style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
              {lines.map((l, j) => (
                <li key={j}>{renderInlineMarkdown(l.replace(/^\d+\.\s+/, ""))}</li>
              ))}
            </ol>
          );
        }
        return (
          <div key={i} style={{ lineHeight: 1.65 }}>
            {lines.map((l, j) => (
              <div key={j}>{renderInlineMarkdown(l)}</div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

const SUGGESTED_QUESTIONS = [
  "How do I import members via CSV file?",
  "How do I override and edit default CSS stylesheets?",
  "Can I send a mass email campaign using Brilliant Directories?",
  "How do I configure email forwarders?",
];

export default function KnowledgeView({
  task1Url,
  ingestionStatus,
  escalations,
  kbError,
  onRefresh,
  onNotify,
}: Props) {
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<"hybrid" | "semantic" | "keyword">("hybrid");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [resolveTexts, setResolveTexts] = useState<Record<string, string>>({});
  const [showCustomDoc, setShowCustomDoc] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customContent, setCustomContent] = useState("");
  const [customSitemapUrl, setCustomSitemapUrl] = useState("");

  async function ask(override?: string) {
    const q = (override ?? question).trim();
    if (!q || loading) return;
    setLoading(true);
    setError(null);
    setQuestion("");
    try {
      const resp = await fetch(`${task1Url}/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, retrieval_mode: mode, caller: "ui" }),
      });
      if (!resp.ok) throw new Error(`Knowledge API returned HTTP ${resp.status}`);
      const data = await resp.json();
      setHistory((prev) => [...prev, { id: String(data.request_id ?? Date.now()), question: q, response: data }]);
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reach Knowledge Base API");
    } finally {
      setLoading(false);
    }
  }

  async function triggerSync(maxPages: number) {
    try {
      await fetch(`${task1Url}/ingestion/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sitemap_url: customSitemapUrl.trim() || null,
          max_pages: maxPages,
          process_images: true,
        }),
      });
      onNotify(`Started polite sync for up to ${maxPages} help articles`);
      setTimeout(onRefresh, 2000);
    } catch {
      setError("Could not trigger sync job.");
    }
  }

  async function addCustomPolicy() {
    if (!customTitle.trim() || customContent.trim().length < 20) return;
    const res = await fetch(`${task1Url}/articles/custom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: customTitle, content: customContent }),
    }).then((r) => r.json());
    setCustomTitle("");
    setCustomContent("");
    setShowCustomDoc(false);
    onNotify(`Indexed "${res.title}" (${res.chunks_indexed} chunks)`);
    onRefresh();
  }

  async function resolveEscalation(escId: string) {
    const text = (resolveTexts[escId] ?? "").trim();
    if (!text) return;
    await fetch(`${task1Url}/escalations/${escId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expert_answer: text, reviewer: "Support Lead" }),
    });
    setResolveTexts((prev) => ({ ...prev, [escId]: "" }));
    onNotify("Expert answer saved to Knowledge Memory");
    onRefresh();
  }

  return (
    <div className="split-kb">
      <div className="panel chat-window" style={{ marginBottom: 0 }}>
        <div className="panel-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <SparklesIcon size={16} />
            <h2 className="panel-title">Knowledge Assistant</h2>
          </div>
          <select
            className="select"
            style={{ width: 160, padding: "4px 8px", fontSize: 12.5 }}
            value={mode}
            onChange={(e) => setMode(e.target.value as "hybrid" | "semantic" | "keyword")}
          >
            <option value="hybrid">Hybrid Search</option>
            <option value="semantic">Semantic Vector</option>
            <option value="keyword">Keyword (FTS5)</option>
          </select>
        </div>

        {(kbError || error) && (
          <div style={{ padding: "8px 18px", background: "var(--bad-bg)", color: "var(--bad)", fontSize: 13 }}>
            {error ?? kbError}
          </div>
        )}

        <div className="chat-messages">
          {history.length === 0 ? (
            <div style={{ margin: "auto", maxWidth: 540, textAlign: "center" }}>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Ask anything about your product</div>
              <div className="muted" style={{ marginBottom: 18 }}>
                Every answer is grounded in your indexed help-center articles and UI screenshots, with verifiable citations and automatic escalation when evidence is missing.
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    className="btn secondary"
                    style={{ textAlign: "left", justifyContent: "flex-start", padding: "10px 12px", fontSize: 12.5 }}
                    onClick={() => ask(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            history.map((turn) => {
              const r = turn.response;
              const sources = (r.sources as Array<Record<string, unknown>>) ?? [];
              const images = (r.images as Array<Record<string, unknown>>) ?? [];
              const answered = r.status === "answered";
              return (
                <React.Fragment key={turn.id}>
                  <div className="msg-user">{turn.question}</div>
                  <div className="msg-assistant">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
                      <span className={`badge ${answered ? "good" : "warn"}`}>
                        {answered ? "Verified from Help Center" : "Escalated to Human Expert"}
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {Math.round(Number(r.confidence ?? 0) * 100)}% match · {String(r.latency_ms)} ms
                      </span>
                    </div>

                    <AnswerProse text={String(r.answer)} />

                    {sources.length > 0 && (
                      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", marginBottom: 6 }}>
                          Referenced Articles
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {sources.slice(0, 3).map((s, idx) => (
                            <a
                              key={idx}
                              href={String(s.url)}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "7px 10px",
                                borderRadius: 7,
                                border: "1px solid var(--border)",
                                background: "var(--surface-subtle)",
                                fontSize: 13,
                              }}
                            >
                              <span style={{ fontWeight: 500, color: "var(--text)" }}>
                                {String(s.title).replace(/Â»/g, "»")}
                              </span>
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--primary)", fontSize: 12 }}>
                                {Math.round(Number(s.relevance ?? 0) * 100)}%
                                <ExternalLinkIcon />
                              </span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {images.length > 0 && (
                      <div style={{ marginTop: 12 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", marginBottom: 6 }}>
                          Article Screenshots
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {images.slice(0, 3).map((img, idx) => (
                            <a
                              key={idx}
                              href={String(img.image_url)}
                              target="_blank"
                              rel="noreferrer"
                              className="badge info"
                              style={{ padding: "4px 10px" }}
                            >
                              Screenshot {idx + 1} <ExternalLinkIcon size={11} />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })
          )}
          {loading && (
            <div className="msg-assistant muted" style={{ fontStyle: "italic" }}>
              Searching indexed articles and drafting a grounded answer...
            </div>
          )}
        </div>

        <div className="chat-composer">
          <input
            className="input"
            placeholder="Ask about product features, settings, billing, or troubleshooting..."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && ask()}
          />
          <button className="btn" onClick={() => ask()} disabled={loading || !question.trim()}>
            <SendIcon size={14} />
            Ask
          </button>
        </div>
      </div>

      <div>
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Knowledge Index</h3>
            <button className="btn ghost sm" onClick={onRefresh} title="Refresh index stats">
              <RefreshIcon />
            </button>
          </div>
          <div className="panel-body">
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
              <div style={{ background: "var(--surface-subtle)", padding: 10, borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{String(ingestionStatus?.active_articles ?? 0)}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>Articles</div>
              </div>
              <div style={{ background: "var(--surface-subtle)", padding: 10, borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{String(ingestionStatus?.total_chunks ?? 0)}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>Chunks</div>
              </div>
              <div style={{ background: "var(--surface-subtle)", padding: 10, borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{String(ingestionStatus?.total_images ?? 0)}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>Images</div>
              </div>
            </div>

            <label className="label">Help Center Sitemap URL (Optional)</label>
            <input
              className="input"
              style={{ marginBottom: 10 }}
              value={customSitemapUrl}
              onChange={(e) => setCustomSitemapUrl(e.target.value)}
              placeholder="Defaults to Brilliant Directories sitemap"
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn secondary" style={{ flex: 1 }} onClick={() => triggerSync(25)}>
                Sync 25 Pages
              </button>
              <button className="btn secondary" style={{ flex: 1 }} onClick={() => setShowCustomDoc(!showCustomDoc)}>
                {showCustomDoc ? "Cancel" : "+ Add Policy"}
              </button>
            </div>

            {showCustomDoc && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <label className="label">Document Title</label>
                <input
                  className="input"
                  style={{ marginBottom: 8 }}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g., Refund & Cancellation Policy"
                />
                <label className="label">Policy Content</label>
                <textarea
                  className="textarea"
                  rows={4}
                  value={customContent}
                  onChange={(e) => setCustomContent(e.target.value)}
                  placeholder="Write internal SOPs or policy details..."
                />
                <button className="btn" style={{ marginTop: 8, width: "100%" }} onClick={addCustomPolicy}>
                  Save & Index Document
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Expert Escalations</h3>
            <span className={`badge ${escalations.length > 0 ? "warn" : "good"}`}>{escalations.length} open</span>
          </div>
          <div className="panel-body">
            {escalations.length === 0 ? (
              <div className="muted">No unanswered questions waiting for human review.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {escalations.slice(0, 4).map((esc) => {
                  const eid = String(esc.id);
                  return (
                    <div key={eid} style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-subtle)" }}>
                      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{String(esc.question)}</div>
                      <input
                        className="input"
                        placeholder="Enter verified expert answer..."
                        value={resolveTexts[eid] ?? ""}
                        onChange={(e) => setResolveTexts((prev) => ({ ...prev, [eid]: e.target.value }))}
                      />
                      <button className="btn good sm" style={{ marginTop: 6, width: "100%" }} onClick={() => resolveEscalation(eid)}>
                        Approve & Add to Memory
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

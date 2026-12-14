"use client";

import React, { useState } from "react";
import type { CategoryAutonomyState, CustomerEmail, DraftOutput, KnowledgeQueryResult, StoredInteraction } from "@/types";
import { CheckCircleIcon, ExternalLinkIcon, ShieldIcon, SparklesIcon } from "./Icons";

const CATEGORY_LABELS: Record<string, string> = {
  how_to: "How-To",
  troubleshooting: "Troubleshooting",
  project_request: "Project Request",
  refund_cancellation: "Refund / Cancel",
  complaint: "Complaint",
  quote_request: "Quote",
  follow_up: "Follow-Up",
};

interface LearnedRule {
  id: string;
  category: string;
  ruleText: string;
  active: boolean;
}

interface Props {
  emails: CustomerEmail[];
  autonomy: CategoryAutonomyState[];
  interactions: StoredInteraction[];
  learnedRules: LearnedRule[];
  onReload: () => void;
  onNotify: (msg: string) => void;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((p) => p[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export default function InboxView({ emails, autonomy, interactions, learnedRules, onReload, onNotify }: Props) {
  const [selected, setSelected] = useState<CustomerEmail | null>(emails[0] ?? null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [promptVersion, setPromptVersion] = useState<"inbox-v1.1" | "inbox-v1.0">("inbox-v1.1");
  const [loading, setLoading] = useState(false);
  const [currentDraft, setCurrentDraft] = useState<{
    interaction: StoredInteraction;
    draft: DraftOutput;
    knowledge: KnowledgeQueryResult;
  } | null>(null);
  const [editedReply, setEditedReply] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [showCompose, setShowCompose] = useState(false);
  const [customSender, setCustomSender] = useState("Jordan Lee");
  const [customSubject, setCustomSubject] = useState("");
  const [customBody, setCustomBody] = useState("");

  const activeEmail = selected ?? emails[0] ?? null;

  const filtered = emails.filter((e) => {
    const catOk = filter === "all" || e.expectedCategory === filter;
    const q = search.trim().toLowerCase();
    return catOk && (!q || e.subject.toLowerCase().includes(q) || e.senderName.toLowerCase().includes(q));
  });

  async function generateDraft() {
    if (!activeEmail) return;
    setLoading(true);
    try {
      const data = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...activeEmail, promptVersion }),
      }).then((r) => r.json());
      if (data.error) throw new Error(data.error);
      setCurrentDraft(data);
      setEditedReply(data.draft.suggestedReply);
      onReload();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Failed to draft reply");
    } finally {
      setLoading(false);
    }
  }

  async function submitDecision(action: "approve" | "edit" | "reject" | "escalate") {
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
    setCorrectionReason("");
    onNotify(`Saved decision: ${res.interaction?.approvalOutcome ?? action}`);
    onReload();
  }

  async function toggleAutonomy(category: string, enabled: boolean) {
    await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "toggle_autonomy", category, enabled }),
    });
    onNotify(enabled ? `Autonomous send enabled for ${CATEGORY_LABELS[category]}` : `Autonomous send disabled`);
    onReload();
  }

  async function toggleRule(ruleId: string, active: boolean) {
    await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "undo_rule", ruleId, active }),
    });
    onNotify(active ? "Restored learned rule" : "Undid learned rule");
    onReload();
  }

  return (
    <div className="split-inbox">
      {/* Left Pane: Inbox Queue */}
      <div className="panel" style={{ marginBottom: 0 }}>
        <div className="panel-header">
          <h3 className="panel-title">Inbox ({filtered.length})</h3>
          <button className="btn secondary sm" onClick={() => setShowCompose(!showCompose)}>
            {showCompose ? "Close" : "+ Test Email"}
          </button>
        </div>

        <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 }}>
          {showCompose && (
            <div style={{ padding: 10, borderRadius: 8, background: "var(--surface-subtle)", border: "1px solid var(--border)" }}>
              <input className="input" style={{ marginBottom: 6 }} placeholder="Customer name" value={customSender} onChange={(e) => setCustomSender(e.target.value)} />
              <input className="input" style={{ marginBottom: 6 }} placeholder="Email subject" value={customSubject} onChange={(e) => setCustomSubject(e.target.value)} />
              <textarea className="textarea" rows={3} placeholder="Paste any unseen customer email..." value={customBody} onChange={(e) => setCustomBody(e.target.value)} />
              <button
                className="btn sm"
                style={{ marginTop: 6, width: "100%" }}
                onClick={() => {
                  if (!customSubject.trim() || !customBody.trim()) return;
                  setSelected({
                    id: `CUSTOM-${Date.now().toString().slice(-4)}`,
                    senderName: customSender || "Customer",
                    senderEmail: "client@company.com",
                    subject: customSubject.trim(),
                    body: customBody.trim(),
                    receivedAt: new Date().toISOString(),
                  });
                  setCurrentDraft(null);
                  setShowCompose(false);
                }}
              >
                Open in Composer
              </button>
            </div>
          )}

          <input className="input" placeholder="Search messages..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="select" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All Categories</option>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>

        <div className="inbox-list">
          {filtered.map((em) => (
            <div
              key={em.id}
              className={`email-row ${activeEmail?.id === em.id ? "selected" : ""}`}
              onClick={() => {
                setSelected(em);
                setCurrentDraft(null);
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 3 }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>{em.senderName}</span>
                <span className={`badge ${em.expectedRisk === "high" ? "bad" : "info"}`}>
                  {CATEGORY_LABELS[em.expectedCategory ?? ""] ?? "General"}
                </span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {em.subject}
              </div>
              <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {em.body}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Center Pane: Thread & Draft Composer */}
      <div className="panel" style={{ marginBottom: 0 }}>
        <div className="panel-header">
          <h3 className="panel-title">Conversation & Reply Composer</h3>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <select
              className="select"
              style={{ width: 148, padding: "4px 8px", fontSize: 12 }}
              value={promptVersion}
              onChange={(e) => setPromptVersion(e.target.value as "inbox-v1.1" | "inbox-v1.0")}
            >
              <option value="inbox-v1.1">Prompt v1.1 (Concise)</option>
              <option value="inbox-v1.0">Prompt v1.0 (Standard)</option>
            </select>
            <button className="btn sm" onClick={generateDraft} disabled={loading || !activeEmail}>
              <SparklesIcon size={13} />
              {loading ? "Drafting..." : "Generate Draft"}
            </button>
          </div>
        </div>

        <div className="panel-body">
          {activeEmail ? (
            <div style={{ padding: 14, borderRadius: 9, background: "var(--surface-subtle)", border: "1px solid var(--border)", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                <div className="avatar">{getInitials(activeEmail.senderName)}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{activeEmail.subject}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {activeEmail.senderName} &lt;{activeEmail.senderEmail}&gt;
                  </div>
                </div>
                <span className="badge">{activeEmail.id}</span>
              </div>
              <div style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>{activeEmail.body}</div>
            </div>
          ) : (
            <div className="muted">Select an email from the inbox to inspect and draft a reply.</div>
          )}

          {currentDraft && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                <span className="badge info">{CATEGORY_LABELS[currentDraft.draft.category] ?? currentDraft.draft.category}</span>
                <span className={`badge ${currentDraft.draft.riskLevel === "high" ? "bad" : "good"}`}>
                  {currentDraft.draft.riskLevel.toUpperCase()} RISK
                </span>
                <span className="badge">{currentDraft.interaction.latencyMs} ms</span>
              </div>

              {!currentDraft.knowledge.available && (
                <div style={{ padding: "8px 12px", borderRadius: 7, background: "var(--bad-bg)", color: "var(--bad)", fontSize: 13, marginBottom: 12 }}>
                  {currentDraft.knowledge.error_message}
                </div>
              )}

              {currentDraft.knowledge.sources.length > 0 && (
                <div style={{ padding: "10px 12px", borderRadius: 8, background: "var(--primary-soft)", border: "1px solid #bfdbfe", marginBottom: 12 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--primary)", textTransform: "uppercase", marginBottom: 4 }}>
                    Verified Knowledge Base Evidence
                  </div>
                  {currentDraft.knowledge.sources.slice(0, 2).map((s, i) => (
                    <div key={i} style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.title.replace(/Â»/g, "»")} <ExternalLinkIcon size={11} />
                      </a>
                    </div>
                  ))}
                </div>
              )}

              <label className="label">Suggested Reply (Editable)</label>
              <textarea className="textarea" rows={10} value={editedReply} onChange={(e) => setEditedReply(e.target.value)} />

              <div style={{ marginTop: 10 }}>
                <label className="label">Feedback Note (Optional — teaches future drafts)</label>
                <input
                  className="input"
                  placeholder="e.g., Always mention exact Settings > Design tab path"
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                <button className="btn good" onClick={() => submitDecision("approve")}>
                  <CheckCircleIcon size={14} /> Approve & Send
                </button>
                <button className="btn" onClick={() => submitDecision("edit")}>Save Edit & Send</button>
                <button className="btn secondary" onClick={() => submitDecision("escalate")}>Escalate</button>
                <button className="btn bad" onClick={() => submitDecision("reject")}>Discard</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Pane: Autonomy & Self-Improvement */}
      <div>
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Auto-Send Readiness</h3>
            <span className="muted" style={{ fontSize: 12 }}>{interactions.length} sent</span>
          </div>
          <div className="panel-body">
            {autonomy.map((a) => (
              <div key={a.category} style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5 }}>
                  <span style={{ fontWeight: 600 }}>{CATEGORY_LABELS[a.category] ?? a.category}</span>
                  {a.safetyLocked ? (
                    <span className="badge bad"><ShieldIcon size={11} /> Locked</span>
                  ) : (
                    <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                      <span className={`badge ${a.eligibleForAutonomy ? "good" : ""}`}>{a.consecutiveUnedited}/20</span>
                      {a.eligibleForAutonomy && (
                        <button
                          className={`btn sm ${a.autonomyEnabled ? "good" : "secondary"}`}
                          onClick={() => toggleAutonomy(a.category, !a.autonomyEnabled)}
                        >
                          {a.autonomyEnabled ? "ON" : "Enable"}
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

        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Learned Rules</h3>
            <span className="badge">{learnedRules.filter((r) => r.active).length} active</span>
          </div>
          <div className="panel-body">
            {learnedRules.length === 0 ? (
              <div className="muted" style={{ fontSize: 12.5 }}>
                Edit a draft with a feedback note to teach the agent. Any rule can be undone here.
              </div>
            ) : (
              learnedRules.slice(0, 6).map((r) => (
                <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)", fontSize: 12.5 }}>
                  <span style={{ opacity: r.active ? 1 : 0.45, textDecoration: r.active ? "none" : "line-through" }}>
                    {r.ruleText}
                  </span>
                  <button className="btn secondary sm" onClick={() => toggleRule(r.id, !r.active)}>
                    {r.active ? "Undo" : "Restore"}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

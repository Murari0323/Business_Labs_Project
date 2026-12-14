"use client";

import React, { useState } from "react";
import { CheckCircleIcon, SparklesIcon } from "./Icons";

type ScopeSubTab = "requirements" | "scope" | "estimates" | "proposal" | "diff";

const SAMPLE_LABELS: Record<string, string> = {
  "meeting_a.txt": "Meeting A · Website Discovery",
  "meeting_b.txt": "Meeting B · E-Commerce",
  "meeting_c_followup.txt": "Meeting C · Follow-Up Changes",
};

const FEASIBILITY_MAP: Record<string, { label: string; cls: string }> = {
  existing_configuration: { label: "Built-In Setting", cls: "good" },
  existing_feature_with_limitation: { label: "Partial Feature", cls: "info" },
  potential_custom_development: { label: "Custom Build", cls: "warn" },
  needs_clarification: { label: "Needs Clarification", cls: "bad" },
};

const AGENTS = [
  "1. Transcript Analyst",
  "2. Product Feasibility",
  "3. Scope of Work",
  "4. Hours & Cost",
  "5. Proposal Review",
];

interface Props {
  task3Url: string;
  samples: Array<{ filename: string; content: string }>;
  onNotify: (msg: string) => void;
}

export default function ScopeView({ task3Url, samples, onNotify }: Props) {
  const [projectId, setProjectId] = useState("");
  const [projectName, setProjectName] = useState("LocalHealthDir Phase 1");
  const [clientName, setClientName] = useState("LocalHealthDir");
  const [hourlyRate, setHourlyRate] = useState("100");
  const [meetingTitle, setMeetingTitle] = useState("Meeting A · Discovery");
  const [transcript, setTranscript] = useState(samples[0]?.content ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [subTab, setSubTab] = useState<ScopeSubTab>("requirements");
  const [reviewer, setReviewer] = useState("Senior Consultant");

  async function runPipeline() {
    if (!transcript.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`${task3Url}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId.trim() || null,
          project_name: projectName,
          client_name: clientName,
          meeting_title: meetingTitle,
          transcript,
          hourly_rate: Number(hourlyRate) || 100,
        }),
      });
      if (!resp.ok) throw new Error(`Scope API returned HTTP ${resp.status}`);
      const data = await resp.json();
      setResult(data);
      setProjectId(data.project_id);
      setSubTab(data.diff ? "diff" : "requirements");
      onNotify(`Generated Scope v${data.version_number} (${(data.requirements as unknown[])?.length ?? 0} requirements)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reach Scope Builder API");
    } finally {
      setLoading(false);
    }
  }

  async function approveBaseline() {
    if (!result) return;
    const pid = String(result.project_id);
    const ver = Number(result.version_number);
    const res = await fetch(`${task3Url}/projects/${pid}/versions/${ver}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewer, notes: "Approved for client delivery" }),
    }).then((r) => r.json());
    setResult({ ...result, approval_status: res.approval_status, approved_by: res.approved_by });
    onNotify(`Locked v${ver} as Approved Baseline`);
  }

  function copyProposal() {
    if (!result) return;
    const p = result.proposal as Record<string, unknown>;
    const text = [
      `CLIENT PROPOSAL — ${projectName} (${clientName})`,
      `\nExecutive Summary\n${p.executive_summary}`,
      `\nDeliverables\n${((p.scope_and_deliverables as string[]) ?? []).map((d) => `• ${d}`).join("\n")}`,
      `\nEstimated Effort: ${p.total_low_hours}–${p.total_high_hours} hours (Likely: ${p.total_likely_hours} hrs)`,
      `Estimated Investment: ${p.currency} ${p.estimated_likely_cost} (@ ${p.hourly_rate} ${p.currency}/hr)`,
      `\nNext Steps\n${p.next_steps}`,
    ].join("\n");
    navigator.clipboard.writeText(text);
    onNotify("Copied client-ready proposal to clipboard");
  }

  return (
    <div>
      {/* 5-Agent Pipeline Stepper */}
      <div className="stepper">
        {AGENTS.map((name, i) => {
          const state = loading ? (i === 0 ? "active" : "") : result ? "done" : "";
          return (
            <div key={name} className={`step-pill ${state}`}>
              {state === "done" && <CheckCircleIcon size={14} />}
              <span>{name}</span>
            </div>
          );
        })}
      </div>

      <div className="split-scope">
        {/* Left: Transcript & Project Details */}
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-header">
            <h3 className="panel-title">Meeting Transcript</h3>
            {projectId && (
              <button
                className="btn ghost sm"
                onClick={() => {
                  setProjectId("");
                  setResult(null);
                }}
              >
                New Project
              </button>
            )}
          </div>
          <div className="panel-body">
            {error && (
              <div style={{ padding: "8px 12px", borderRadius: 7, background: "var(--bad-bg)", color: "var(--bad)", fontSize: 13, marginBottom: 12 }}>
                {error}
              </div>
            )}

            <label className="label">Load Sample Client Call</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
              {samples.map((s) => (
                <button
                  key={s.filename}
                  className="btn secondary sm"
                  onClick={() => {
                    setTranscript(s.content);
                    setMeetingTitle(SAMPLE_LABELS[s.filename] ?? s.filename);
                  }}
                >
                  {SAMPLE_LABELS[s.filename] ?? s.filename}
                </button>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
              <div>
                <label className="label">Project Name</label>
                <input className="input" value={projectName} onChange={(e) => setProjectName(e.target.value)} />
              </div>
              <div>
                <label className="label">Client Name</label>
                <input className="input" value={clientName} onChange={(e) => setClientName(e.target.value)} />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10, marginBottom: 10 }}>
              <div>
                <label className="label">Project ID (for follow-up diff)</label>
                <input className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Auto-assigned on first call" />
              </div>
              <div>
                <label className="label">Rate (USD/hr)</label>
                <input className="input" value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} />
              </div>
            </div>

            <label className="label">Transcript Text</label>
            <textarea
              className="textarea"
              rows={11}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Paste client call transcript here..."
            />

            <button className="btn" style={{ marginTop: 12, width: "100%" }} onClick={runPipeline} disabled={loading || !transcript.trim()}>
              <SparklesIcon size={15} />
              {loading ? "Running 5-Agent Pipeline..." : "Generate Scope, Estimate & Proposal"}
            </button>
          </div>
        </div>

        {/* Right: Structured Deliverables */}
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-header">
            <h3 className="panel-title">Consulting Deliverables</h3>
            {result && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="badge info">Version {String(result.version_number)}</span>
                <span className={`badge ${result.approval_status === "approved" ? "good" : "warn"}`}>
                  {result.approval_status === "approved" ? "Approved Baseline" : "Pending Approval"}
                </span>
              </div>
            )}
          </div>

          {!result ? (
            <div className="panel-body" style={{ padding: "56px 24px", textAlign: "center" }}>
              <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>No deliverables generated yet</div>
              <div className="muted" style={{ maxWidth: 440, margin: "0 auto" }}>
                Run the pipeline on <strong>Meeting A</strong>, approve it to lock the baseline, then load <strong>Meeting C</strong> under the same Project ID to see automatic change detection and out-of-scope flags.
              </div>
            </div>
          ) : (
            <>
              <div className="sub-tabs">
                <button className={`sub-tab ${subTab === "requirements" ? "active" : ""}`} onClick={() => setSubTab("requirements")}>
                  Requirements ({((result.requirements as unknown[]) ?? []).length})
                </button>
                <button className={`sub-tab ${subTab === "scope" ? "active" : ""}`} onClick={() => setSubTab("scope")}>
                  Scope of Work
                </button>
                <button className={`sub-tab ${subTab === "estimates" ? "active" : ""}`} onClick={() => setSubTab("estimates")}>
                  Hours & Cost
                </button>
                <button className={`sub-tab ${subTab === "proposal" ? "active" : ""}`} onClick={() => setSubTab("proposal")}>
                  Client Proposal
                </button>
                {Boolean(result.diff) && (
                  <button className={`sub-tab ${subTab === "diff" ? "active" : ""}`} onClick={() => setSubTab("diff")}>
                    Change Diff
                  </button>
                )}
              </div>

              <div className="panel-body">
                {subTab === "requirements" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {((result.requirements as Array<Record<string, unknown>>) ?? []).map((r) => {
                      const f = FEASIBILITY_MAP[String(r.feasibility)] ?? { label: String(r.feasibility), cls: "info" };
                      return (
                        <div key={String(r.req_id)} style={{ padding: 12, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-subtle)" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                            <strong style={{ fontSize: 13 }}>{String(r.req_id)}</strong>
                            <div style={{ display: "flex", gap: 6 }}>
                              <span className={`badge ${f.cls}`}>{f.label}</span>
                              <span className="badge">{String(r.priority).replace("_", " ")}</span>
                            </div>
                          </div>
                          <div style={{ fontSize: 14, marginTop: 5 }}>{String(r.description)}</div>
                          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                            Acceptance: {String(r.acceptance_criteria)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {subTab === "scope" && (
                  <div style={{ fontSize: 14, display: "flex", flexDirection: "column", gap: 12 }}>
                    <div>
                      <div className="label">Project Objective</div>
                      <div>{String((result.scope as Record<string, unknown>).project_objective)}</div>
                    </div>
                    <div>
                      <div className="label">Proposed Solution</div>
                      <div>{String((result.scope as Record<string, unknown>).proposed_solution)}</div>
                    </div>
                    <div>
                      <div className="label">Deliverables</div>
                      <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
                        {(((result.scope as Record<string, unknown>).deliverables as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="label">Explicit Exclusions</div>
                      <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
                        {(((result.scope as Record<string, unknown>).explicit_exclusions as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="label">Open Questions & Risks</div>
                      <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
                        {(((result.scope as Record<string, unknown>).open_questions_and_risks as string[]) ?? []).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {subTab === "estimates" && (
                  <div>
                    <div className="kpi-grid" style={{ marginBottom: 14 }}>
                      <div className="kpi-card">
                        <div className="kpi-label">Likely Effort</div>
                        <div className="kpi-value">{String((result.proposal as Record<string, unknown>).total_likely_hours)} hrs</div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">Range (Low–High)</div>
                        <div className="kpi-value">
                          {String((result.proposal as Record<string, unknown>).total_low_hours)}–
                          {String((result.proposal as Record<string, unknown>).total_high_hours)} hrs
                        </div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">Estimated Investment</div>
                        <div className="kpi-value">
                          {String((result.proposal as Record<string, unknown>).currency)}{" "}
                          {String((result.proposal as Record<string, unknown>).estimated_likely_cost)}
                        </div>
                      </div>
                    </div>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Task</th>
                          <th>Low</th>
                          <th>Likely</th>
                          <th>High</th>
                          <th>Risk</th>
                        </tr>
                      </thead>
                      <tbody>
                        {((result.tasks as Array<Record<string, unknown>>) ?? []).map((t) => (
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
                  </div>
                )}

                {subTab === "proposal" && (
                  <div style={{ fontSize: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                      <strong style={{ fontSize: 15 }}>Executive Proposal</strong>
                      <button className="btn secondary sm" onClick={copyProposal}>Copy Proposal</button>
                    </div>
                    <p style={{ marginTop: 0 }}>{String((result.proposal as Record<string, unknown>).executive_summary)}</p>
                    <div className="label">Timeline & Milestones</div>
                    <ul style={{ margin: "4px 0 12px", paddingLeft: 18 }}>
                      {(((result.proposal as Record<string, unknown>).timeline_and_milestones as string[]) ?? []).map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                    <div className="label">Pricing Assumptions</div>
                    <ul style={{ margin: "4px 0 12px", paddingLeft: 18 }}>
                      {(((result.proposal as Record<string, unknown>).pricing_assumptions as string[]) ?? []).map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                    <div className="label">Next Steps</div>
                    <div>{String((result.proposal as Record<string, unknown>).next_steps)}</div>
                  </div>
                )}

                {subTab === "diff" && Boolean(result.diff) && (
                  <div>
                    <div style={{ fontWeight: 600, marginBottom: 10 }}>
                      {String((result.diff as Record<string, unknown>).summary)}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {(((result.diff as Record<string, unknown>).items as Array<Record<string, unknown>>) ?? []).map((d, i) => (
                        <div key={i} style={{ padding: 11, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-subtle)" }}>
                          <span className={`badge ${d.change_type === "out_of_scope" ? "bad" : d.change_type === "removed" ? "warn" : "info"}`}>
                            {String(d.change_type).replace(/_/g, " ").toUpperCase()}
                          </span>
                          <div style={{ fontWeight: 600, marginTop: 4 }}>{String(d.summary)}</div>
                          <div className="muted" style={{ fontSize: 12.5 }}>{String(d.impact_notes)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {result.approval_status !== "approved" && (
                  <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      Human sign-off required before client delivery (HTTP 403 enforced).
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input className="input" style={{ width: 180 }} value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
                      <button className="btn good" onClick={approveBaseline}>
                        <CheckCircleIcon size={14} /> Approve Baseline
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import type { CategoryAutonomyState, CustomerEmail, StoredInteraction } from "@/types";
import { BarChartIcon, BookIcon, FileTextIcon, InboxIcon } from "@/components/Icons";
import KnowledgeView from "@/components/KnowledgeView";
import InboxView from "@/components/InboxView";
import ScopeView from "@/components/ScopeView";
import EvalsView from "@/components/EvalsView";

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!trimmed.includes(".") && !trimmed.startsWith("localhost")) {
    return `https://${trimmed}.onrender.com`;
  }
  return `https://${trimmed}`;
}

const TASK1_URL = normalizeUrl(process.env.NEXT_PUBLIC_TASK1_URL ?? "http://localhost:8001");
const TASK3_URL = normalizeUrl(process.env.NEXT_PUBLIC_TASK3_URL ?? "http://localhost:8003");

type ViewId = "knowledge" | "inbox" | "scope" | "evals";

const VIEW_META: Record<ViewId, { title: string; subtitle: string }> = {
  knowledge: {
    title: "Knowledge Base",
    subtitle: "Grounded answers from help-center articles, screenshots, and custom company policies",
  },
  inbox: {
    title: "Support Inbox",
    subtitle: "AI-assisted email drafting with Knowledge Base fact-checking, human review, and 20-approval autonomy",
  },
  scope: {
    title: "Proposals & Scopes",
    subtitle: "Convert client discovery and follow-up transcripts into feasibility-checked scopes and estimates",
  },
  evals: {
    title: "Analytics & Evals",
    subtitle: "Measured quality, latency, and cost metrics across all connected services",
  },
};

export default function ConsultOpsApp() {
  const [view, setView] = useState<ViewId>("knowledge");
  const [task1Up, setTask1Up] = useState(false);
  const [task3Up, setTask3Up] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Task 1 state
  const [ingestionStatus, setIngestionStatus] = useState<Record<string, unknown> | null>(null);
  const [escalations, setEscalations] = useState<Array<Record<string, unknown>>>([]);
  const [kbError, setKbError] = useState<string | null>(null);

  // Task 2 state
  const [emails, setEmails] = useState<CustomerEmail[]>([]);
  const [autonomy, setAutonomy] = useState<CategoryAutonomyState[]>([]);
  const [interactions, setInteractions] = useState<StoredInteraction[]>([]);
  const [learnedRules, setLearnedRules] = useState<Array<{ id: string; category: string; ruleText: string; active: boolean }>>([]);

  // Task 3 & Evals state
  const [samples, setSamples] = useState<Array<{ filename: string; content: string }>>([]);
  const [evalsData, setEvalsData] = useState<Record<string, Record<string, unknown> | null>>({});

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3200);
  }

  async function refreshHealth() {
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
      setKbError(`Knowledge Base API unavailable at ${TASK1_URL}`);
    }

    try {
      const h3 = await fetch(`${TASK3_URL}/health`);
      setTask3Up(h3.ok);
    } catch {
      setTask3Up(false);
    }
  }

  async function loadInbox() {
    const res = await fetch("/api/emails").then((r) => r.json());
    setEmails(res.emails ?? []);
    setInteractions(res.interactions ?? []);
    setAutonomy(res.autonomy ?? []);
    setLearnedRules(res.learnedRules ?? []);
  }

  async function loadSamples() {
    const res = await fetch("/api/transcripts").then((r) => r.json());
    setSamples(res.samples ?? []);
  }

  async function loadEvals() {
    const res = await fetch("/api/evals").then((r) => r.json());
    setEvalsData(res);
  }

  useEffect(() => {
    refreshHealth();
    loadInbox();
    loadSamples();
    loadEvals();
    const timer = setInterval(refreshHealth, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = VIEW_META[view];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-logo">CO</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14.5, color: "#fff" }}>ConsultOps</div>
            <div style={{ fontSize: 11.5, color: "#94a3b8" }}>AI Tech Consultant</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          <button className={`nav-item ${view === "knowledge" ? "active" : ""}`} onClick={() => setView("knowledge")}>
            <span className="nav-item-left"><BookIcon size={16} /> Knowledge Base</span>
            {escalations.length > 0 && <span className="nav-count">{escalations.length}</span>}
          </button>

          <button className={`nav-item ${view === "inbox" ? "active" : ""}`} onClick={() => setView("inbox")}>
            <span className="nav-item-left"><InboxIcon size={16} /> Support Inbox</span>
            <span className="nav-count">{emails.length}</span>
          </button>

          <button className={`nav-item ${view === "scope" ? "active" : ""}`} onClick={() => setView("scope")}>
            <span className="nav-item-left"><FileTextIcon size={16} /> Proposals & Scopes</span>
          </button>

          <button
            className={`nav-item ${view === "evals" ? "active" : ""}`}
            onClick={() => {
              setView("evals");
              loadEvals();
            }}
          >
            <span className="nav-item-left"><BarChartIcon size={16} /> Analytics & Evals</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", color: "#64748b", padding: "0 6px 6px" }}>
            Connected Services
          </div>
          <div className="service-row">
            <span><span className={`dot ${task1Up ? "ok" : "down"}`} />Knowledge API</span>
            <span>:8001</span>
          </div>
          <div className="service-row">
            <span><span className="dot ok" />Inbox Engine</span>
            <span>:3000</span>
          </div>
          <div className="service-row">
            <span><span className={`dot ${task3Up ? "ok" : "down"}`} />Scoping API</span>
            <span>:8003</span>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="page-header">
          <div>
            <h1 className="page-title">{meta.title}</h1>
            <div className="page-subtitle">{meta.subtitle}</div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <a className="btn secondary sm" href={`${TASK1_URL}/docs`} target="_blank" rel="noreferrer">
              Knowledge API Docs
            </a>
            <a className="btn secondary sm" href={`${TASK3_URL}/docs`} target="_blank" rel="noreferrer">
              Scoping API Docs
            </a>
          </div>
        </header>

        <main className="page-content">
          {view === "knowledge" && (
            <KnowledgeView
              task1Url={TASK1_URL}
              ingestionStatus={ingestionStatus}
              escalations={escalations}
              kbError={kbError}
              onRefresh={refreshHealth}
              onNotify={notify}
            />
          )}

          {view === "inbox" && (
            <InboxView
              emails={emails}
              autonomy={autonomy}
              interactions={interactions}
              learnedRules={learnedRules}
              onReload={loadInbox}
              onNotify={notify}
            />
          )}

          {view === "scope" && (
            <ScopeView task3Url={TASK3_URL} samples={samples} onNotify={notify} />
          )}

          {view === "evals" && (
            <EvalsView evalsData={evalsData} onRefresh={loadEvals} />
          )}
        </main>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

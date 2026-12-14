"use client";

import React from "react";
import { RefreshIcon } from "./Icons";

interface Props {
  evalsData: Record<string, Record<string, unknown> | null>;
  onRefresh: () => void;
}

export default function EvalsView({ evalsData, onRefresh }: Props) {
  const rows = [
    { key: "task1", name: "Knowledge Base (Task 1)", target: "Grounded QA, Citations & Abstention" },
    { key: "task2", name: "Support Inbox (Task 2)", target: "7-Category Classification & Risk Safety" },
    { key: "task3", name: "Meeting to Scope (Task 3)", target: "5-Agent Extraction, Diffing & Approval" },
  ];

  return (
    <div>
      <div className="kpi-grid">
        {rows.map((r) => {
          const d = evalsData[r.key];
          return (
            <div key={r.key} className="kpi-card">
              <div className="kpi-label">{r.name}</div>
              <div className="kpi-value">{d ? `${String(d.passRate)}%` : "—"}</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {d ? `${String(d.passed)} / ${String(d.totalRows)} cases · ${String(d.avgLatencyMs)} ms avg` : "Run eval script to populate"}
              </div>
            </div>
          );
        })}
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">Measured Evaluation Summary</h3>
          <button className="btn secondary sm" onClick={onRefresh}>
            <RefreshIcon /> Refresh
          </button>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Service</th>
              <th>Evaluation Focus</th>
              <th>Pass Rate</th>
              <th>Cases</th>
              <th>Avg Latency</th>
              <th>Cost (USD)</th>
              <th>Models Tested</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const d = evalsData[r.key];
              return (
                <tr key={r.key}>
                  <td><strong>{r.name}</strong></td>
                  <td className="muted">{r.target}</td>
                  <td>
                    {d ? (
                      <span className={`badge ${Number(d.passRate) >= 80 ? "good" : "warn"}`}>{String(d.passRate)}%</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{d ? `${String(d.passed)} / ${String(d.totalRows)}` : "—"}</td>
                  <td>{d ? `${String(d.avgLatencyMs)} ms` : "—"}</td>
                  <td>{d ? `$${String(d.totalCostUsd)}` : "—"}</td>
                  <td className="muted">{d ? ((d.models as string[]) ?? []).join(", ") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function parseCsvSummary(filePath: string) {
  if (!fs.existsSync(filePath)) return null;
  const lines = fs.readFileSync(filePath, "utf-8").trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const headers = lines[0].split(",");
  const rows = lines.slice(1).map((ln) => {
    const cols = ln.split(",");
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h.trim()] = (cols[i] ?? "").trim();
    });
    return obj;
  });

  const passed = rows.filter((r) => r.passed?.toLowerCase() === "true").length;
  const latencies = rows.map((r) => Number(r.latency_ms ?? 0)).filter((n) => !Number.isNaN(n));
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const totalCost = rows.reduce((acc, r) => acc + (Number(r.cost_usd ?? 0) || 0), 0);
  const models = Array.from(new Set(rows.map((r) => r.model).filter(Boolean)));

  return {
    totalRows: rows.length,
    passed,
    passRate: rows.length ? Math.round((passed / rows.length) * 100) : 0,
    avgLatencyMs: avgLatency,
    totalCostUsd: Number(totalCost.toFixed(4)),
    models,
  };
}

export async function GET() {
  const root = path.resolve(process.cwd(), "..");
  return NextResponse.json({
    task1: parseCsvSummary(path.join(root, "task1-knowledge-brain", "evaluation", "eval_results.csv")),
    task2: parseCsvSummary(path.join(process.cwd(), "src", "evaluation", "eval_results.csv")),
    task3: parseCsvSummary(path.join(root, "task3-meeting-to-scope", "evaluation", "eval_results.csv")),
  });
}

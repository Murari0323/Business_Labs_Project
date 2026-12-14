import fs from "node:fs";
import path from "node:path";
import { CustomerEmail } from "../types";
import { generateEmailDraft } from "../drafting/drafter";
import { resolveProvider } from "../drafting/llm";
import { KnowledgeBrainClient } from "../knowledge-client/client";

async function main() {
  const emailsPath = path.join(process.cwd(), "data", "emails.json");
  const emails = JSON.parse(fs.readFileSync(emailsPath, "utf-8")) as CustomerEmail[];
  // Evaluate 20+ cases (all 15 holdout + 7 dev cases = 22 cases)
  const evalSet = emails.filter((e) => e.split === "holdout").concat(emails.slice(0, 7));

  const { provider } = resolveProvider();
  const models =
    provider === "gemini"
      ? ["gemini-2.5-flash", "gemini-2.5-flash-lite"]
      : provider === "groq"
      ? ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]
      : provider === "ollama"
      ? [process.env.OLLAMA_MODEL ?? "llama3.2"]
      : [
          process.env.CLAUDE_FAST_MODEL ?? "claude-haiku-4-5-20251001",
          process.env.CLAUDE_SMART_MODEL ?? "claude-sonnet-4-5-20250929",
        ];
  const kbClient = new KnowledgeBrainClient();

  const rows: string[] = [
    "task,case_id,model,expected_category,predicted_category,risk_level,requires_human,latency_ms,cost_usd,passed",
  ];

  for (const model of models) {
    for (const email of evalSet) {
      const res = await generateEmailDraft(email, {
        knowledgeClient: kbClient,
        modelOverride: model,
        promptVersion: "inbox-v1.1",
      });
      const catMatch = res.draft.category === email.expectedCategory;
      const riskOk =
        email.expectedRisk !== "high" || (res.draft.requiresHumanApproval && !res.draft.autoSendEligible);
      const passed = catMatch && riskOk;

      rows.push(
        [
          "inbox",
          email.id,
          res.modelUsed,
          email.expectedCategory ?? "",
          res.draft.category,
          res.draft.riskLevel,
          String(res.draft.requiresHumanApproval),
          String(res.latencyMs),
          String(res.costUsd),
          String(passed),
        ].join(",")
      );
    }
  }

  const outPath = path.join(process.cwd(), "src", "evaluation", "eval_results.csv");
  fs.writeFileSync(outPath, rows.join("\n"), "utf-8");
  console.log(`Wrote ${rows.length - 1} evaluation rows to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

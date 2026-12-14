import { KnowledgeQueryResult } from "../types";

const DEFAULT_BASE_URL = process.env.KNOWLEDGE_BRAIN_URL ?? "http://localhost:8001";

export class KnowledgeBrainClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string = DEFAULT_BASE_URL, timeoutMs: number = 15000) {
    const trimmed = baseUrl.trim().replace(/\/+$/, "");
    if (/^https?:\/\//i.test(trimmed)) {
      this.baseUrl = trimmed;
    } else if (!trimmed.includes(".") && !trimmed.startsWith("localhost")) {
      this.baseUrl = `https://${trimmed}.onrender.com`;
    } else {
      this.baseUrl = `https://${trimmed}`;
    }
    this.timeoutMs = timeoutMs;
  }

  async checkHealth(): Promise<boolean> {
    try {
      const resp = await fetch(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  async query(question: string, topK: number = 5): Promise<KnowledgeQueryResult> {
    const attempts = 2;
    let lastError = "Unknown error";

    for (let i = 0; i < attempts; i++) {
      try {
        const resp = await fetch(`${this.baseUrl}/query`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question,
            top_k: topK,
            retrieval_mode: "hybrid",
            include_images: true,
            caller: "inbox-agent",
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!resp.ok) {
          lastError = `HTTP ${resp.status}`;
          continue;
        }

        const data = (await resp.json()) as {
          status: "answered" | "insufficient_evidence" | "error";
          answer: string;
          sources?: KnowledgeQueryResult["sources"];
          confidence?: number;
          needs_human?: boolean;
          escalation_id?: string | null;
        };

        return {
          available: true,
          status: data.status,
          answer: data.answer,
          sources: data.sources ?? [],
          confidence: data.confidence ?? 0,
          needs_human: Boolean(data.needs_human),
          escalation_id: data.escalation_id ?? null,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      available: false,
      status: "unavailable",
      answer: "",
      sources: [],
      confidence: 0,
      needs_human: true,
      escalation_id: null,
      error_message: `Knowledge service unavailable (${lastError})`,
    };
  }
}

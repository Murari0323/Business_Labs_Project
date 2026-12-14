import Anthropic from "@anthropic-ai/sdk";

export type LLMProvider = "gemini" | "groq" | "ollama" | "anthropic" | "none";

function hasKey(val?: string): boolean {
  return Boolean(val && !val.includes("your_") && val.trim().length > 0);
}

export function resolveProvider(modelOverride?: string): { provider: LLMProvider; model: string } {
  const pref = (process.env.LLM_PROVIDER ?? "auto").toLowerCase();

  if (pref === "gemini" || (pref === "auto" && hasKey(process.env.GEMINI_API_KEY))) {
    return { provider: "gemini", model: modelOverride ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash" };
  }
  if (pref === "groq" || (pref === "auto" && hasKey(process.env.GROQ_API_KEY))) {
    return { provider: "groq", model: modelOverride ?? process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile" };
  }
  if (pref === "anthropic" || (pref === "auto" && hasKey(process.env.ANTHROPIC_API_KEY))) {
    return {
      provider: "anthropic",
      model: modelOverride ?? process.env.CLAUDE_FAST_MODEL ?? "claude-haiku-4-5-20251001",
    };
  }
  if (pref === "ollama") {
    return { provider: "ollama", model: modelOverride ?? process.env.OLLAMA_MODEL ?? "llama3.2" };
  }
  return { provider: "none", model: "offline-heuristic-fallback" };
}

export async function generateTextWithProvider(params: {
  systemPrompt: string;
  userPrompt: string;
  modelOverride?: string;
  maxTokens?: number;
}): Promise<{ text: string; modelUsed: string; inputTokens: number; outputTokens: number }> {
  const { provider, model } = resolveProvider(params.modelOverride);
  const maxTokens = params.maxTokens ?? 900;

  if (provider === "gemini") {
    const key = process.env.GEMINI_API_KEY!;
    const candidates = [model, "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"];
    let lastErr = "Gemini request failed";
    for (let i = 0; i < candidates.length; i++) {
      const targetModel = candidates[i];
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: params.systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: params.userPrompt }] }],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: Math.max(maxTokens, 2048),
              responseMimeType: "application/json",
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
          signal: AbortSignal.timeout(25000),
        }
      );
      if ([429, 500, 502, 503, 504].includes(resp.status) && i < candidates.length - 1) {
        lastErr = `Gemini HTTP ${resp.status}`;
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        continue;
      }
      if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      return {
        text: data.candidates[0].content.parts[0].text,
        modelUsed: targetModel,
        inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      };
    }
    throw new Error(lastErr);
  }

  if (provider === "groq") {
    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!resp.ok) throw new Error(`Groq HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      choices: Array<{ message: { content: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: data.choices[0].message.content,
      modelUsed: model,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    };
  }

  if (provider === "ollama") {
    const base = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(/\/+$/, "");
    const resp = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
    const data = (await resp.json()) as { message: { content: string } };
    return { text: data.message.content, modelUsed: `ollama/${model}`, inputTokens: 0, outputTokens: 0 };
  }

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const msg = await client.messages.create({
      model,
      max_tokens: maxTokens,
      temperature: 0,
      system: params.systemPrompt,
      messages: [{ role: "user", content: params.userPrompt }],
    });
    const text = msg.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    return {
      text,
      modelUsed: model,
      inputTokens: msg.usage?.input_tokens ?? 0,
      outputTokens: msg.usage?.output_tokens ?? 0,
    };
  }

  throw new Error("No LLM provider configured");
}

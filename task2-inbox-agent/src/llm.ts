import Anthropic from "@anthropic-ai/sdk";

export type LlmProvider = "gemini" | "groq" | "ollama" | "anthropic";

function isValidKey(val?: string): boolean {
  return Boolean(val && !val.startsWith("your_"));
}

export function resolveProvider(): LlmProvider | null {
  const pref = (process.env.LLM_PROVIDER ?? "auto").toLowerCase().trim();
  if (pref !== "auto") {
    if (pref === "gemini" && isValidKey(process.env.GEMINI_API_KEY)) return "gemini";
    if (pref === "groq" && isValidKey(process.env.GROQ_API_KEY)) return "groq";
    if (pref === "anthropic" && isValidKey(process.env.ANTHROPIC_API_KEY)) return "anthropic";
    if (pref === "ollama") return "ollama";
    return null;
  }

  if (isValidKey(process.env.GEMINI_API_KEY)) return "gemini";
  if (isValidKey(process.env.GROQ_API_KEY)) return "groq";
  if (isValidKey(process.env.ANTHROPIC_API_KEY)) return "anthropic";
  return null;
}

export async function generateText(params: {
  systemPrompt: string;
  userPrompt: string;
  modelOverride?: string;
  maxTokens?: number;
}): Promise<{ text: string; modelUsed: string; inputTokens: number; outputTokens: number }> {
  const provider = resolveProvider();
  const maxTokens = params.maxTokens ?? 900;
  if (!provider) {
    throw new Error("No LLM provider configured");
  }

  if (provider === "gemini") {
    const model = params.modelOverride ?? process.env.GEMINI_FAST_MODEL ?? "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: params.systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: params.userPrompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: maxTokens },
      }),
    });
    if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    return {
      text: data.candidates[0].content.parts[0].text,
      modelUsed: model,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }

  if (provider === "groq") {
    const model = params.modelOverride ?? process.env.GROQ_FAST_MODEL ?? "llama-3.1-8b-instant";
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
    const model = params.modelOverride ?? process.env.OLLAMA_MODEL ?? "llama3.2";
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
    });
    if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
    const data = (await resp.json()) as { message: { content: string } };
    return { text: data.message.content, modelUsed: `ollama/${model}`, inputTokens: 0, outputTokens: 0 };
  }

  const model = params.modelOverride ?? process.env.CLAUDE_FAST_MODEL ?? "claude-haiku-4-5-20251001";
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

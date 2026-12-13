from typing import Optional
import httpx
from anthropic import AsyncAnthropic

from app.config import settings


def resolve_provider(model_override: Optional[str] = None) -> tuple[str, str]:
    pref = (settings.llm_provider or "auto").lower()

    def _has_key(val: str) -> bool:
        return bool(val and "your_" not in val)

    if pref == "gemini" or (pref == "auto" and _has_key(settings.gemini_api_key)):
        return "gemini", model_override or settings.gemini_model
    if pref == "groq" or (pref == "auto" and _has_key(settings.groq_api_key)):
        return "groq", model_override or settings.groq_model
    if pref == "anthropic" or (pref == "auto" and _has_key(settings.anthropic_api_key)):
        return "anthropic", model_override or settings.claude_smart_model
    if pref == "ollama":
        return "ollama", model_override or settings.ollama_model
    return "none", "offline-pipeline-fallback"


async def generate_text(
    system_prompt: str,
    user_prompt: str,
    model_override: Optional[str] = None,
    max_tokens: int = 1800,
) -> tuple[str, str, int, int]:
    provider, model = resolve_provider(model_override)
    timeout = settings.request_timeout_seconds

    if provider == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={settings.gemini_api_key}"
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": max_tokens},
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        usage = data.get("usageMetadata", {})
        return text, model, int(usage.get("promptTokenCount", 0)), int(usage.get("candidatesTokenCount", 0))

    if provider == "groq":
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.groq_api_key}"},
                json={
                    "model": model,
                    "temperature": 0.0,
                    "max_tokens": max_tokens,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            resp.raise_for_status()
            data = resp.json()
        text = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return text, model, int(usage.get("prompt_tokens", 0)), int(usage.get("completion_tokens", 0))

    if provider == "ollama":
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            resp.raise_for_status()
            data = resp.json()
        return data["message"]["content"], f"ollama/{model}", 0, 0

    if provider == "anthropic":
        client = AsyncAnthropic(api_key=settings.anthropic_api_key, timeout=timeout)
        msg = await client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=0.0,
            system=system_prompt,
            messages=[{"role": "user", "content": user_prompt}],
        )
        raw = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
        return raw, model, getattr(msg.usage, "input_tokens", 0), getattr(msg.usage, "output_tokens", 0)

    raise RuntimeError("No LLM provider configured")

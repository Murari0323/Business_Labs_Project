import asyncio
import base64
from typing import Optional
import httpx
from anthropic import AsyncAnthropic

from app.config import settings


_HTTP_CLIENT: Optional[httpx.AsyncClient] = None


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(
            timeout=settings.request_timeout_seconds,
            limits=httpx.Limits(max_keepalive_connections=10, max_connections=20),
        )
    return _HTTP_CLIENT


def resolve_provider(model_override: Optional[str] = None) -> tuple[str, str]:
    """Resolve active LLM provider and model name (supports free Gemini, Groq, Ollama, or Anthropic)."""
    pref = (settings.llm_provider or "auto").lower()

    def _has_key(val: str) -> bool:
        return bool(val and "your_" not in val)

    if pref == "gemini" or (pref == "auto" and _has_key(settings.gemini_api_key)):
        return "gemini", model_override or settings.gemini_model
    if pref == "groq" or (pref == "auto" and _has_key(settings.groq_api_key)):
        return "groq", model_override or settings.groq_model
    if pref == "anthropic" or (pref == "auto" and _has_key(settings.anthropic_api_key)):
        return "anthropic", model_override or settings.claude_fast_model
    if pref == "ollama":
        return "ollama", model_override or settings.ollama_model
    return "none", "offline-extractive-fallback"


async def generate_text(
    system_prompt: str,
    user_prompt: str,
    model_override: Optional[str] = None,
    max_tokens: int = 900,
) -> tuple[str, str, int, int]:
    """Generate text using the configured provider. Returns (text, model_used, input_tokens, output_tokens)."""
    provider, model = resolve_provider(model_override)
    timeout = settings.request_timeout_seconds

    if provider == "gemini":
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": 0.0,
                "maxOutputTokens": min(max(max_tokens, 600), 1024),
                "responseMimeType": "application/json",
                "thinkingConfig": {"thinkingBudget": 0},
            },
        }
        models_to_try = list(dict.fromkeys([model, "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash-lite"]))
        last_exc: Optional[Exception] = None
        client = _get_http_client()
        for attempt, target_model in enumerate(models_to_try):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{target_model}:generateContent?key={settings.gemini_api_key}"
            try:
                resp = await client.post(url, json=payload)
                if resp.status_code in {429, 500, 502, 503, 504} and attempt < len(models_to_try) - 1:
                    await asyncio.sleep(0.8 * (attempt + 1))
                    continue
                resp.raise_for_status()
                data = resp.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                usage = data.get("usageMetadata", {})
                return text, target_model, int(usage.get("promptTokenCount", 0)), int(usage.get("candidatesTokenCount", 0))
            except Exception as exc:
                last_exc = exc
                if attempt < len(models_to_try) - 1:
                    await asyncio.sleep(0.8 * (attempt + 1))
        raise last_exc or RuntimeError("Gemini request failed after retries")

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
        raw_text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
        return raw_text, model, getattr(msg.usage, "input_tokens", 0), getattr(msg.usage, "output_tokens", 0)

    raise RuntimeError("No LLM provider configured")


async def describe_image_with_llm(
    image_bytes: bytes,
    media_type: str,
    prompt: str,
) -> tuple[str, str]:
    """Run multimodal vision description using Gemini (free) or Claude Vision."""
    provider, model = resolve_provider()
    b64_data = base64.b64encode(image_bytes).decode("utf-8")

    if provider == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={settings.gemini_api_key}"
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"inline_data": {"mime_type": media_type, "data": b64_data}},
                        {"text": prompt},
                    ],
                }
            ],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": 260},
        }
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        return text, "vision_extracted_gemini"

    if provider == "anthropic":
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        msg = await client.messages.create(
            model=settings.claude_vision_model,
            max_tokens=260,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": b64_data}},
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        )
        text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text").strip()
        return text, "vision_extracted_claude"

    raise RuntimeError("No vision-capable provider configured")

import hashlib
from pathlib import Path
import httpx

from app.config import settings
from app.llm import describe_image_with_llm, resolve_provider


MAX_IMAGE_BYTES = 4 * 1024 * 1024  # 4 MB cap
SUPPORTED_MEDIA_TYPES = {
    "image/png": "image/png",
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/webp": "image/webp",
    "image/gif": "image/gif",
}


async def describe_article_image(
    client: httpx.AsyncClient,
    image_url: str,
    article_title: str,
    nearby_text: str,
    alt_text: str = "",
) -> tuple[str, str, str]:
    """
    Download an article screenshot and extract UI details using Claude Vision.
    Returns (description, confidence_note, local_path).
    """
    cache_dir = Path(settings.image_cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    img_hash = hashlib.sha256(image_url.encode("utf-8")).hexdigest()[:20]
    local_path = ""

    try:
        resp = await client.get(image_url, timeout=15.0)
        resp.raise_for_status()
        content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
        media_type = SUPPORTED_MEDIA_TYPES.get(content_type, "image/png")
        raw_bytes = resp.content
        if len(raw_bytes) > MAX_IMAGE_BYTES or len(raw_bytes) < 200:
            return (
                f"Screenshot ({alt_text or 'no alt text'}) near: {nearby_text[:200]}",
                "Image skipped due to size constraints.",
                "",
            )
        ext = media_type.split("/")[-1]
        file_path = cache_dir / f"{img_hash}.{ext}"
        file_path.write_bytes(raw_bytes)
        local_path = str(file_path)
    except Exception as exc:
        return (
            f"Screenshot ({alt_text or 'no alt text'}) near: {nearby_text[:200]}",
            f"Image download failed: {str(exc)[:120]}",
            "",
        )

    provider, _ = resolve_provider()
    if provider not in {"gemini", "anthropic"}:
        fallback = f"Screenshot in '{article_title}'. Alt: {alt_text or 'none'}. Context: {nearby_text[:220]}"
        return fallback, "Vision model skipped (no Gemini/Anthropic API key configured).", local_path

    try:
        prompt = (
            f"You are indexing a help-center screenshot from the article '{article_title}'.\n"
            f"Nearby article text: {nearby_text[:350]}\n"
            "Describe ONLY what is clearly visible in this image: exact menu names, button labels, "
            "toggle/setting names, URLs/paths, or step numbers. Be concise (2-4 sentences). "
            "If any text is blurry or cut off, explicitly state that it is unclear rather than guessing."
        )
        description, note = await describe_image_with_llm(raw_bytes, media_type, prompt)
        return description or f"Screenshot near: {nearby_text[:200]}", note, local_path
    except Exception as exc:
        return (
            f"Screenshot ({alt_text or 'no alt text'}) near: {nearby_text[:200]}",
            f"Vision call failed: {str(exc)[:120]}",
            local_path,
        )

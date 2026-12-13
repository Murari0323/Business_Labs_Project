import hashlib
import re
from typing import Optional


IMAGE_MARKER_RE = re.compile(r"\[IMAGE:\s*([^|\]]+)(?:\|[^\]]*)?\]")
HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")


def _split_large_section(text: str, max_chars: int, overlap_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    pieces: list[str] = []
    current = ""
    for para in paragraphs:
        if len(current) + len(para) + 2 <= max_chars:
            current = f"{current}\n\n{para}".strip() if current else para
        else:
            if current:
                pieces.append(current)
                tail = current[-overlap_chars:] if overlap_chars > 0 else ""
                current = f"{tail}\n\n{para}".strip() if tail else para
            else:
                # Single oversized paragraph: hard split with overlap
                start = 0
                while start < len(para):
                    end = min(start + max_chars, len(para))
                    pieces.append(para[start:end])
                    if end >= len(para):
                        break
                    start = max(0, end - overlap_chars)
                current = ""
    if current:
        pieces.append(current)
    return pieces


def chunk_article(
    article_id: str,
    title: str,
    url: str,
    body_markdown: str,
    image_descriptions: Optional[dict[str, str]] = None,
    max_chars: int = 1400,
    overlap_chars: int = 180,
) -> list[dict]:
    """
    Split an article at heading boundaries, enrich image markers with vision descriptions,
    and preserve metadata on every chunk.
    """
    image_descriptions = image_descriptions or {}
    blocks = [b.strip() for b in body_markdown.split("\n\n") if b.strip()]

    sections: list[tuple[str, list[str], list[str]]] = []
    current_heading = title
    current_blocks: list[str] = []
    current_images: list[str] = []

    for block in blocks:
        m_head = HEADING_RE.match(block)
        if m_head:
            if current_blocks:
                sections.append((current_heading, current_blocks, current_images))
            current_heading = m_head.group(2).strip()
            current_blocks = [block]
            current_images = []
            continue

        # Enrich image markers inline so screenshot details are searchable in text & vector index
        enriched_block = block
        for img_match in IMAGE_MARKER_RE.finditer(block):
            img_url = img_match.group(1).strip()
            if img_url not in current_images:
                current_images.append(img_url)
            desc = image_descriptions.get(img_url)
            if desc:
                enriched_block += f"\n[Screenshot detail ({img_url}): {desc}]"
        current_blocks.append(enriched_block)

    if current_blocks:
        sections.append((current_heading, current_blocks, current_images))

    chunks: list[dict] = []
    chunk_index = 0
    for heading, sec_blocks, sec_images in sections:
        sec_text = "\n\n".join(sec_blocks)
        for piece in _split_large_section(sec_text, max_chars=max_chars, overlap_chars=overlap_chars):
            content_with_header = f"Article: {title}\nSection: {heading}\nURL: {url}\n\n{piece}"
            chunk_id = hashlib.sha256(f"{article_id}:{chunk_index}:{heading}".encode("utf-8")).hexdigest()[:24]
            chunks.append(
                {
                    "id": chunk_id,
                    "chunk_index": chunk_index,
                    "heading": heading,
                    "content": content_with_header,
                    "image_refs": sec_images,
                    "token_count": max(1, len(content_with_header) // 4),
                }
            )
            chunk_index += 1

    return chunks

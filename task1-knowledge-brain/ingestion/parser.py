from dataclasses import dataclass, field
import hashlib
import re
from urllib.parse import urljoin
from bs4 import BeautifulSoup, Tag


@dataclass
class ExtractedImage:
    image_url: str
    alt_text: str
    nearby_text: str


@dataclass
class ParsedArticle:
    url: str
    title: str
    category: str
    folder: str
    body_markdown: str
    raw_text: str
    content_hash: str
    images: list[ExtractedImage] = field(default_factory=list)


def _clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def _extract_breadcrumbs(soup: BeautifulSoup) -> tuple[str, str]:
    crumbs = []
    for sel in [".breadcrumb a", ".breadcrumbs a", "nav[aria-label='breadcrumb'] a"]:
        links = soup.select(sel)
        if links:
            crumbs = [_clean_text(a.get_text()) for a in links if _clean_text(a.get_text())]
            break
    # Typical Freshdesk / Brilliant Directories: Home > Category > Folder
    filtered = [c for c in crumbs if c.lower() not in {"home", "solution home", "solutions"}]
    category = filtered[0] if len(filtered) >= 1 else ""
    folder = filtered[1] if len(filtered) >= 2 else ""
    return category, folder


def _find_main_container(soup: BeautifulSoup) -> Tag:
    for sel in [
        "article.article-body",
        ".article-body",
        ".article-content",
        "#article-body",
        "main article",
        "main",
        "article",
    ]:
        node = soup.select_one(sel)
        if node is not None:
            return node
    return soup.body or soup


def _node_to_markdown(container: Tag, base_url: str) -> tuple[str, list[ExtractedImage]]:
    lines: list[str] = []
    images: list[ExtractedImage] = []
    seen_img: set[str] = set()

    for elem in container.find_all(["h1", "h2", "h3", "h4", "p", "ul", "ol", "table", "pre", "img"]):
        # Skip nested items inside lists/tables already processed
        if elem.name == "p" and elem.find_parent(["li", "td", "th"]):
            continue
        if elem.name in {"h1", "h2", "h3", "h4"}:
            level = int(elem.name[1])
            txt = _clean_text(elem.get_text())
            if txt:
                lines.append(f"{'#' * level} {txt}")
        elif elem.name == "p":
            txt = _clean_text(elem.get_text())
            if txt:
                lines.append(txt)
        elif elem.name in {"ul", "ol"}:
            if elem.find_parent(["ul", "ol"]):
                continue
            for idx, li in enumerate(elem.find_all("li", recursive=False), start=1):
                txt = _clean_text(li.get_text())
                if txt:
                    prefix = f"{idx}." if elem.name == "ol" else "-"
                    lines.append(f"{prefix} {txt}")
        elif elem.name == "table":
            rows = elem.find_all("tr")
            for r_idx, tr in enumerate(rows):
                cells = [_clean_text(c.get_text()) for c in tr.find_all(["th", "td"])]
                if any(cells):
                    lines.append("| " + " | ".join(cells) + " |")
                    if r_idx == 0:
                        lines.append("| " + " | ".join(["---"] * len(cells)) + " |")
        elif elem.name == "pre":
            code = elem.get_text().strip()
            if code:
                lines.append(f"```\n{code}\n```")
        elif elem.name == "img":
            src = (elem.get("src") or elem.get("data-src") or "").strip()
            if not src or src.startswith("data:"):
                continue
            abs_url = urljoin(base_url, src)
            if abs_url in seen_img:
                continue
            seen_img.add(abs_url)
            alt = _clean_text(elem.get("alt") or "")
            nearby_parts = lines[-2:] if lines else []
            nearby = " ".join(nearby_parts)[:400]
            images.append(ExtractedImage(image_url=abs_url, alt_text=alt, nearby_text=nearby))
            lines.append(f"[IMAGE: {abs_url} | alt={alt or 'screenshot'}]")

    markdown = "\n\n".join(lines)
    return markdown, images


def parse_article_html(url: str, html: str) -> ParsedArticle:
    """Extract clean article content, metadata, and screenshot references from HTML."""
    soup = BeautifulSoup(html, "lxml")

    category, folder = _extract_breadcrumbs(soup)

    for tag in soup(["script", "style", "noscript", "nav", "footer", "header", "aside"]):
        tag.decompose()

    title = ""
    h1 = soup.select_one("h1.heading, h1.article-title, h1")
    if h1:
        title = _clean_text(h1.get_text())
    if not title and soup.title:
        title = _clean_text(soup.title.get_text())

    container = _find_main_container(soup)
    body_markdown, images = _node_to_markdown(container, base_url=url)
    raw_text = _clean_text(container.get_text(separator=" "))

    if not body_markdown and raw_text:
        body_markdown = raw_text

    hash_payload = f"{title}\n{body_markdown}".encode("utf-8")
    content_hash = hashlib.sha256(hash_payload).hexdigest()

    return ParsedArticle(
        url=url,
        title=title or url,
        category=category,
        folder=folder,
        body_markdown=body_markdown,
        raw_text=raw_text,
        content_hash=content_hash,
        images=images,
    )

from dataclasses import dataclass
from urllib.parse import urlparse
import xml.etree.ElementTree as ET
import httpx


@dataclass
class SitemapEntry:
    url: str
    last_modified: str = ""


def parse_sitemap_xml(xml_text: str) -> tuple[list[SitemapEntry], list[str]]:
    """Parse sitemap XML into article URL entries and any nested sitemap URLs."""
    root = ET.fromstring(xml_text)
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}

    nested_sitemaps: list[str] = []
    for sm in root.findall("sm:sitemap", ns) + root.findall("sitemap"):
        loc = sm.find("sm:loc", ns)
        if loc is None:
            loc = sm.find("loc")
        if loc is not None and loc.text:
            nested_sitemaps.append(loc.text.strip())

    entries: list[SitemapEntry] = []
    seen: set[str] = set()
    for url_node in root.findall("sm:url", ns) + root.findall("url"):
        loc = url_node.find("sm:loc", ns)
        if loc is None:
            loc = url_node.find("loc")
        if loc is None or not loc.text:
            continue
        url = loc.text.strip()
        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            continue
        if url in seen:
            continue
        seen.add(url)
        lastmod = url_node.find("sm:lastmod", ns)
        if lastmod is None:
            lastmod = url_node.find("lastmod")
        entries.append(
            SitemapEntry(
                url=url,
                last_modified=lastmod.text.strip() if lastmod is not None and lastmod.text else "",
            )
        )
    return entries, nested_sitemaps


async def fetch_sitemap(sitemap_url: str, timeout: float = 20.0) -> list[SitemapEntry]:
    """Download and recursively resolve sitemap XML entries."""
    all_entries: list[SitemapEntry] = []
    seen_urls: set[str] = set()
    queue = [sitemap_url]
    visited_sitemaps: set[str] = set()

    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        headers={"User-Agent": "BusinessLabs-KnowledgeBrain/1.0 (polite-crawler)"},
    ) as client:
        while queue:
            current = queue.pop(0)
            if current in visited_sitemaps:
                continue
            visited_sitemaps.add(current)
            resp = await client.get(current)
            resp.raise_for_status()
            entries, nested = parse_sitemap_xml(resp.text)
            for n in nested:
                if n not in visited_sitemaps:
                    queue.append(n)
            for e in entries:
                if e.url not in seen_urls:
                    seen_urls.add(e.url)
                    all_entries.append(e)

    return all_entries

import json
import re
from dataclasses import dataclass
from typing import Literal

from app.db import KnowledgeDB
from retrieval.embeddings import cosine_similarity, deserialize_vector, encode_texts


STOPWORDS = {
    "a", "about", "an", "and", "any", "are", "as", "at", "be", "by", "can", "do",
    "does", "fix", "for", "from", "get", "have", "help", "how", "i", "in", "is",
    "issue", "it", "make", "me", "my", "need", "of", "on", "or", "our", "please",
    "problem", "should", "some", "that", "the", "their", "there", "this", "to",
    "us", "use", "want", "we", "what", "when", "where", "which", "who", "why",
    "with", "work", "would", "you", "your",
}


@dataclass
class RetrievedChunk:
    chunk_id: str
    article_id: str
    title: str
    url: str
    heading: str
    content: str
    image_urls: list[str]
    score: float


def _query_terms(query: str) -> list[str]:
    tokens = [t.lower() for t in re.findall(r"[a-zA-Z0-9]{2,}", query)]
    meaningful = [t for t in tokens if t not in STOPWORDS]
    return meaningful or tokens


def _word_match(term: str, text_lower: str) -> bool:
    # Match whole word or simple plural (e.g. "file" matches "file"/"files", not "profile")
    stem = term[:-1] if len(term) > 4 and term.endswith("s") else term
    return bool(re.search(rf"\b{re.escape(stem)}s?\b", text_lower))


def _keyword_coverage(query_terms: list[str], text: str) -> float:
    unique_terms = list(dict.fromkeys(query_terms))
    if not unique_terms:
        return 0.0
    low = text.lower()
    hits = sum(1 for t in unique_terms if _word_match(t, low))
    return hits / len(unique_terms)


def _sanitize_fts_query(query: str) -> str:
    terms = _query_terms(query)
    if not terms:
        return ""
    return " OR ".join(f'"{t}"' for t in terms[:12])


def search_chunks(
    db: KnowledgeDB,
    query: str,
    top_k: int = 6,
    mode: Literal["hybrid", "semantic", "keyword"] = "hybrid",
) -> list[RetrievedChunk]:
    """Retrieve top-k chunks with strict word-boundary grounding to prevent irrelevant answers."""
    semantic_scores: dict[str, float] = {}
    keyword_ranks: dict[str, int] = {}
    chunk_records: dict[str, RetrievedChunk] = {}
    q_terms = _query_terms(query)

    with db.connect() as conn:
        if mode in {"semantic", "hybrid"}:
            q_vec = encode_texts([query])[0]
            rows = conn.execute(
                """
                SELECT c.id, c.article_id, c.heading, c.content, c.image_refs_json, c.embedding_blob,
                       a.title, a.url
                FROM chunks c
                JOIN articles a ON c.article_id = a.id
                WHERE a.status = 'active'
                """
            ).fetchall()
            scored: list[tuple[float, RetrievedChunk]] = []
            for r in rows:
                vec = deserialize_vector(r["embedding_blob"])
                if vec is None or vec.shape != q_vec.shape:
                    continue
                sim = max(0.0, cosine_similarity(q_vec, vec))
                rc = RetrievedChunk(
                    chunk_id=r["id"],
                    article_id=r["article_id"],
                    title=r["title"],
                    url=r["url"],
                    heading=r["heading"],
                    content=r["content"],
                    image_urls=json.loads(r["image_refs_json"] or "[]"),
                    score=round(sim, 4),
                )
                scored.append((sim, rc))
            scored.sort(key=lambda x: x[0], reverse=True)
            for sim, rc in scored[: top_k * 4]:
                semantic_scores[rc.chunk_id] = sim
                chunk_records[rc.chunk_id] = rc

        if mode in {"keyword", "hybrid"}:
            fts_q = _sanitize_fts_query(query)
            if fts_q:
                rows = conn.execute(
                    """
                    SELECT f.chunk_id, bm25(chunks_fts) AS rank_score,
                           c.article_id, c.heading, c.content, c.image_refs_json,
                           a.title, a.url
                    FROM chunks_fts f
                    JOIN chunks c ON f.chunk_id = c.id
                    JOIN articles a ON c.article_id = a.id
                    WHERE chunks_fts MATCH ? AND a.status = 'active'
                    ORDER BY rank_score ASC
                    LIMIT ?
                    """,
                    (fts_q, top_k * 4),
                ).fetchall()
                for rank, r in enumerate(rows, start=1):
                    cid = r["chunk_id"]
                    keyword_ranks[cid] = rank
                    if cid not in chunk_records:
                        chunk_records[cid] = RetrievedChunk(
                            chunk_id=cid,
                            article_id=r["article_id"],
                            title=r["title"],
                            url=r["url"],
                            heading=r["heading"],
                            content=r["content"],
                            image_urls=json.loads(r["image_refs_json"] or "[]"),
                            score=0.0,
                        )

    if mode == "semantic":
        ordered = sorted(
            [chunk_records[cid] for cid in semantic_scores],
            key=lambda c: semantic_scores.get(c.chunk_id, 0.0),
            reverse=True,
        )
        return ordered[:top_k]

    if mode == "keyword":
        ordered = []
        for cid in sorted(keyword_ranks, key=lambda k: keyword_ranks[k]):
            rc = chunk_records[cid]
            cov = _keyword_coverage(q_terms, f"{rc.title} {rc.heading} {rc.content}")
            rc.score = round(min(1.0, cov * 0.85 + 0.15 / keyword_ranks[cid]), 4)
            ordered.append(rc)
        ordered.sort(key=lambda c: c.score, reverse=True)
        return ordered[:top_k]

    # Calibrated Hybrid: requires real domain-word overlap or high semantic match
    all_ids = set(semantic_scores.keys()) | set(keyword_ranks.keys())
    fused: list[tuple[float, RetrievedChunk]] = []
    for cid in all_ids:
        rc = chunk_records[cid]
        sem = semantic_scores.get(cid, 0.0)
        cov = _keyword_coverage(q_terms, f"{rc.title} {rc.heading} {rc.content}")
        title_cov = _keyword_coverage(q_terms, f"{rc.title} {rc.heading}")
        fts_bonus = (0.08 / (1.0 + 0.3 * (keyword_ranks[cid] - 1))) if cid in keyword_ranks else 0.0

        raw_score = 0.42 * sem + 0.38 * cov + 0.15 * title_cov + fts_bonus

        # Penalize weak topical overlap so unrelated articles trigger abstention/escalation
        if cov < 0.34 and title_cov == 0.0 and sem < 0.78:
            raw_score *= 0.55

        blended = round(min(1.0, max(0.0, raw_score)), 4)
        rc.score = blended
        fused.append((blended, rc))

    fused.sort(key=lambda x: x[0], reverse=True)
    return [rc for _, rc in fused[:top_k]]

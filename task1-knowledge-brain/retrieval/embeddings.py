import hashlib
import os
import re
from typing import Optional
import numpy as np

from app.config import settings


_EMBEDDER = None
_EMBEDDER_FAILED = False
FALLBACK_DIM = 384


def _use_lightweight() -> bool:
    return os.getenv("USE_LIGHTWEIGHT_EMBEDDINGS", "false").lower() in {"1", "true", "yes"}


def _get_embedder():
    global _EMBEDDER, _EMBEDDER_FAILED
    if _use_lightweight():
        return None
    if _EMBEDDER is not None:
        return _EMBEDDER
    if _EMBEDDER_FAILED:
        return None
    try:
        from fastembed import TextEmbedding

        _EMBEDDER = TextEmbedding(model_name=settings.embedding_model)
        return _EMBEDDER
    except Exception:
        _EMBEDDER_FAILED = True
        return None


def _hash_fallback_embed(text: str, dim: int = FALLBACK_DIM) -> np.ndarray:
    """Memory-safe (<5MB RAM) word + bigram + char-trigram projection embedder."""
    vec = np.zeros(dim, dtype=np.float32)
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    for i, tok in enumerate(tokens):
        idx = int(hashlib.md5(tok.encode("utf-8")).hexdigest(), 16) % dim
        vec[idx] += 1.5
        if i + 1 < len(tokens):
            bg = f"{tok}_{tokens[i + 1]}"
            b_idx = int(hashlib.md5(bg.encode("utf-8")).hexdigest(), 16) % dim
            vec[b_idx] += 1.0
        if len(tok) >= 4:
            for j in range(len(tok) - 2):
                tri = tok[j : j + 3]
                t_idx = int(hashlib.md5(tri.encode("utf-8")).hexdigest(), 16) % dim
                vec[t_idx] += 0.25
    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec /= norm
    return vec


def encode_texts(texts: list[str]) -> list[np.ndarray]:
    if not texts:
        return []
    embedder = _get_embedder()
    if embedder is not None:
        try:
            return [np.asarray(v, dtype=np.float32) for v in embedder.embed(texts)]
        except Exception:
            pass
    return [_hash_fallback_embed(t) for t in texts]


def serialize_vector(vec: np.ndarray) -> bytes:
    return np.asarray(vec, dtype=np.float32).tobytes()


def deserialize_vector(blob: Optional[bytes]) -> Optional[np.ndarray]:
    if not blob:
        return None
    return np.frombuffer(blob, dtype=np.float32)


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom == 0.0:
        return 0.0
    return float(np.dot(a, b) / denom)

import httpx
from app.config import settings


class KnowledgeBrainClient:
    def __init__(self, base_url: str | None = None, timeout: float = 15.0) -> None:
        raw = (base_url or settings.knowledge_brain_url).strip().rstrip("/")
        self.base_url = raw if raw.startswith(("http://", "https://")) else f"https://{raw}"
        self.timeout = timeout

    async def query_feature(self, description: str) -> dict:
        """Query Task 1 Knowledge Brain API to check existing product capabilities."""
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                resp = await client.post(
                    f"{self.base_url}/query",
                    json={
                        "question": f"Does the product support this capability or setting, and what are its limitations? {description}",
                        "top_k": 4,
                        "retrieval_mode": "hybrid",
                        "include_images": False,
                        "caller": "meeting-to-scope",
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                return {"available": True, **data}
        except Exception as exc:
            return {
                "available": False,
                "status": "error",
                "answer": f"Knowledge Brain unavailable: {str(exc)[:150]}",
                "sources": [],
                "needs_human": True,
            }

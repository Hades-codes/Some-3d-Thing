import hashlib
import json
from typing import Any


def compute_cache_key(images: list[bytes], seed: int, settings: dict[str, Any]) -> str:
    h = hashlib.sha256()
    for img in images:
        h.update(hashlib.sha256(img).digest())
        h.update(b"|")
    h.update(str(seed).encode("utf-8"))
    h.update(b"|")
    h.update(json.dumps(settings, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    return h.hexdigest()[:24]


class ContentCache:
    def __init__(self, max_entries: int = 128) -> None:
        self._store: dict[str, Any] = {}
        self.max_entries = max_entries
        self.hits = 0
        self.misses = 0

    def get(self, key: str) -> Any | None:
        if key not in self._store:
            self.misses += 1
            return None
        self.hits += 1
        return self._store[key]

    def set(self, key: str, value: Any) -> None:
        if len(self._store) >= self.max_entries and key not in self._store:
            oldest = next(iter(self._store))
            del self._store[oldest]
        self._store[key] = value

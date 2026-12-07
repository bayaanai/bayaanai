"""In-memory sliding-window rate limiter for authentication and public endpoints."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from app.config import get_settings

_lock = threading.Lock()
_hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def reset_rate_limits() -> None:
    """Clear all recorded rate-limit hits (used by automated tests)."""
    with _lock:
        _hits.clear()


def _client_ip(request: Request) -> str:
    settings = get_settings()
    if settings.trusted_proxy_headers:
        xff = request.headers.get("x-forwarded-for", "").strip()
        if xff:
            return xff.split(",")[0].strip()
        real_ip = request.headers.get("x-real-ip", "").strip()
        if real_ip:
            return real_ip
    return request.client.host if request.client else "unknown"


def enforce_rate_limit(bucket: str, max_requests: int | callable, window_seconds: int = 60):
    """Build a FastAPI dependency enforcing a per-IP sliding-window limit."""

    def _dependency(request: Request) -> None:
        limit = max_requests() if callable(max_requests) else max_requests
        if limit <= 0:
            return
        ip = _client_ip(request)
        now = time.monotonic()
        cutoff = now - window_seconds
        key = (bucket, ip)

        with _lock:
            q = _hits[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Too many requests. Please wait {retry_after}s and try again.",
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)

    return _dependency

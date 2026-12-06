"""StudyTrace API: upload notes -> course; answer history -> mastery + exam plan."""
from __future__ import annotations

import json
import os
import time
from collections import defaultdict, deque

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import kt, scheduler
from .llm import LLMError, generate_course

ROOT = os.path.join(os.path.dirname(__file__), "..")
DIST = os.path.join(ROOT, "frontend", "dist")
MAX_CHARS = 120_000
SHARED_KEY_LIMIT = int(os.environ.get("UPLOADS_PER_HOUR", "6"))

app = FastAPI(title="StudyTrace", docs_url=None, redoc_url=None, openapi_url=None)

# Same policy as vercel.json, so self-hosted and local runs are protected too.
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; "
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    ),
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for k, v in SECURITY_HEADERS.items():
        response.headers.setdefault(k, v)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response
_hits: dict[str, deque] = defaultdict(deque)


def _rate_limit(ip: str):
    q, now = _hits[ip], time.time()
    while q and now - q[0] > 3600:
        q.popleft()
    if len(q) >= SHARED_KEY_LIMIT:
        raise HTTPException(429, "Upload limit reached for this hour on the shared AI key. "
                                 "Add your own free Gemini key in Settings to keep going.")
    q.append(now)


@app.get("/api/health")
def health():
    return {"ok": True}


class CourseRequest(BaseModel):
    text: str = Field(max_length=200_000)
    filename: str = Field(default="", max_length=255)


@app.post("/api/course")
def create_course(req: CourseRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """The browser extracts text from the PDF/PPTX; this turns it into a course."""
    text = req.text.strip()
    if len(text) < 200:
        raise HTTPException(400, "Couldn't find enough text in that file. Scanned PDFs without a text layer aren't supported yet.")
    if x_gemini_key and (len(x_gemini_key) > 200 or not x_gemini_key.isascii()):
        raise HTTPException(400, "That API key doesn't look valid.")
    if not x_gemini_key:
        ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0]
        _rate_limit(ip)
    try:
        course = generate_course(text[:MAX_CHARS], x_gemini_key or None)
    except LLMError as e:
        raise HTTPException(502, str(e))
    course["source"] = req.filename
    return course


class Review(BaseModel):
    t: str = Field(max_length=40)
    correct: bool


class Topic(BaseModel):
    name: str = Field(max_length=200)
    prerequisites: list[str] = Field(default_factory=list, max_length=50)
    reviews: list[Review] = Field(default_factory=list, max_length=20_000)


class Answer(BaseModel):
    topic: str = Field(max_length=200)
    correct: bool


class MasteryRequest(BaseModel):
    topics: list[Topic] = Field(max_length=60)
    history: list[Answer] = Field(default_factory=list, max_length=20_000, description="all answers, oldest first")
    exam_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}")
    today: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}")
    per_day: int = Field(default=4, ge=1, le=12)


@app.post("/api/mastery")
def mastery(req: MasteryRequest):
    names = [t.name for t in req.topics]
    pred = kt.predict([a.model_dump() for a in req.history], names)
    out = scheduler.plan([t.model_dump() for t in req.topics], {n: pred[n]["p"] for n in names},
                         req.exam_date, req.today, max(1, min(req.per_day, 12)))
    for m in out["mastery"]:
        m["evidence"] = pred[m["name"]]["evidence"]
    return out


@app.get("/api/model-card")
def model_card():
    path = os.path.join(ROOT, "results", "summary.json")
    return json.load(open(path)) if os.path.exists(path) else {}


if os.path.isdir(DIST):
    app.mount("/assets", StaticFiles(directory=os.path.join(DIST, "assets")), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = os.path.join(DIST, path)
        if path and os.path.isfile(f) and os.path.realpath(f).startswith(os.path.realpath(DIST)):
            return FileResponse(f)
        return FileResponse(os.path.join(DIST, "index.html"))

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
from typing import Literal

from .llm import LLMError, explain, generate_course, generate_questions, grade_answer, read_pages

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
GRADES_PER_HOUR = int(os.environ.get("GRADES_PER_HOUR", "40"))
QUESTIONS_PER_HOUR = int(os.environ.get("QUESTIONS_PER_HOUR", "20"))
OCR_PER_HOUR = int(os.environ.get("OCR_PER_HOUR", "30"))  # requests of up to 4 pages each
EXPLAIN_PER_HOUR = int(os.environ.get("EXPLAIN_PER_HOUR", "40"))


def _rate_limit(ip: str, bucket: str = "upload", limit: int | None = None):
    limit = SHARED_KEY_LIMIT if limit is None else limit
    q, now = _hits[f"{bucket}:{ip}"], time.time()
    while q and now - q[0] > 3600:
        q.popleft()
    if len(q) >= limit:
        what = {"grade": "AI marking", "questions": "New-question", "ocr": "Photo-reading", "explain": "Explanation"}.get(bucket, "Upload")
        raise HTTPException(429, f"{what} limit reached for this hour on the shared AI key. "
                                 "Add your own free Gemini key in Settings to keep going.")
    q.append(now)


def _check_key(request: Request, key: str | None, bucket: str = "upload", limit: int | None = None):
    if key and (len(key) > 200 or not key.isascii()):
        raise HTTPException(400, "That API key doesn't look valid.")
    if not key:
        ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0]
        _rate_limit(ip.strip(), bucket, limit)


Format = Literal["mcq", "short", "long"]


@app.get("/api/health")
def health():
    return {"ok": True}


class CourseRequest(BaseModel):
    text: str = Field(max_length=200_000)
    filename: str = Field(default="", max_length=255)
    formats: list[Format] = Field(default_factory=lambda: ["mcq", "short", "long"], max_length=3)


@app.post("/api/course")
def create_course(req: CourseRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """The browser extracts text from the PDF/PPTX; this turns it into a course."""
    text = req.text.strip()
    if len(text) < 200:
        raise HTTPException(400, "Couldn't find enough readable material. Try clearer photos, or add more pages.")
    _check_key(request, x_gemini_key)
    try:
        course = generate_course(text[:MAX_CHARS], x_gemini_key or None, req.formats)
    except LLMError as e:
        raise HTTPException(502, str(e))
    course["source"] = req.filename
    return course


class PageImage(BaseModel):
    label: str = Field(default="", max_length=300)
    mime: Literal["image/jpeg", "image/png", "image/webp"]
    data: str = Field(max_length=3_600_000, description="base64")


class OcrRequest(BaseModel):
    images: list[PageImage] = Field(min_length=1, max_length=4)


@app.post("/api/ocr")
def ocr(req: OcrRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """Transcribe photos and scanned pages (the browser renders scanned PDF pages to images)."""
    if sum(len(i.data) for i in req.images) > 3_600_000:
        raise HTTPException(413, "Those pages are too large. Try fewer pages at once.")
    _check_key(request, x_gemini_key, "ocr", OCR_PER_HOUR)
    try:
        return {"pages": read_pages([i.model_dump() for i in req.images], x_gemini_key or None)}
    except LLMError as e:
        raise HTTPException(502, str(e))


class ExplainRequest(BaseModel):
    kind: Literal["quiz", "short", "long"]
    topic: str = Field(default="", max_length=200)
    question: str = Field(max_length=3000)
    options: list[str] = Field(default_factory=list, max_length=6)
    correct: int | None = Field(default=None, ge=0, le=5)
    chosen: int | None = Field(default=None, ge=0, le=5)
    model_answer: str = Field(default="", max_length=6000)
    missed: list[str] = Field(default_factory=list, max_length=15)
    student_answer: str = Field(default="", max_length=8000)
    context: str = Field(default="", max_length=8000, description="excerpts of the student's notes")


@app.post("/api/explain")
def explain_mistake(req: ExplainRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """Explain a wrong answer, grounded in excerpts of the student's own notes."""
    if any(len(o) > 1000 for o in req.options) or any(len(m) > 600 for m in req.missed):
        raise HTTPException(400, "Request too large.")
    _check_key(request, x_gemini_key, "explain", EXPLAIN_PER_HOUR)
    try:
        return explain(req.model_dump(), x_gemini_key or None)
    except LLMError as e:
        raise HTTPException(502, str(e))


class Card(BaseModel):
    front: str = Field(max_length=2000)
    back: str = Field(max_length=4000)


class TopicMaterial(BaseModel):
    name: str = Field(max_length=200)
    summary: str = Field(default="", max_length=4000)
    flashcards: list[Card] = Field(default_factory=list, max_length=30)
    existing: list[str] = Field(default_factory=list, max_length=150, description="questions to avoid repeating")
    counts: dict[Format, int] = Field(default_factory=dict)


class QuestionsRequest(BaseModel):
    topics: list[TopicMaterial] = Field(min_length=1, max_length=12)
    formats: list[Format] = Field(min_length=1, max_length=3)


@app.post("/api/questions")
def add_questions(req: QuestionsRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """Write questions for a newly chosen exam format, from the course's own topics and flashcards."""
    if any(len(q) > 600 for t in req.topics for q in t.existing):
        raise HTTPException(400, "Existing questions are too long.")
    _check_key(request, x_gemini_key, "questions", QUESTIONS_PER_HOUR)
    try:
        return generate_questions([t.model_dump() for t in req.topics], req.formats, x_gemini_key or None)
    except LLMError as e:
        raise HTTPException(502, str(e))


class GradeRequest(BaseModel):
    question: str = Field(max_length=3000)
    key_points: list[str] = Field(min_length=1, max_length=15)
    answer: str = Field(min_length=1, max_length=8000)


@app.post("/api/grade")
def grade(req: GradeRequest, request: Request, x_gemini_key: str | None = Header(default=None)):
    """Mark a written answer against the question's key points."""
    if any(len(p) > 600 for p in req.key_points):
        raise HTTPException(400, "Key points are too long.")
    _check_key(request, x_gemini_key, "grade", GRADES_PER_HOUR)
    try:
        return grade_answer(req.question, req.key_points, req.answer, x_gemini_key or None)
    except LLMError as e:
        raise HTTPException(502, str(e))


class Review(BaseModel):
    t: str = Field(max_length=40)
    correct: bool


class Topic(BaseModel):
    name: str = Field(max_length=200)
    prerequisites: list[str] = Field(default_factory=list, max_length=50)
    weight: int = Field(default=2, ge=1, le=3)
    reviews: list[Review] = Field(default_factory=list, max_length=20_000)


class Answer(BaseModel):
    topic: str = Field(max_length=200)
    correct: bool
    ms: int | None = Field(default=None, ge=0, le=86_400_000, description="time to answer")
    hint: bool = False   # asked to see the answer before trying
    retry: bool = False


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

"""StudyTrace API: upload notes -> course; answer history -> mastery + exam plan."""
from __future__ import annotations

import json
import os
import time
from collections import defaultdict, deque

from fastapi import FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import kt, scheduler
from .extract import extract_text
from .llm import LLMError, generate_course

ROOT = os.path.join(os.path.dirname(__file__), "..")
DIST = os.path.join(ROOT, "frontend", "dist")
MAX_UPLOAD = 15 * 1024 * 1024
SHARED_KEY_LIMIT = int(os.environ.get("UPLOADS_PER_HOUR", "6"))

app = FastAPI(title="StudyTrace")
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


@app.post("/api/course")
async def create_course(request: Request, file: UploadFile = File(...),
                        x_gemini_key: str | None = Header(default=None)):
    data = await file.read()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 15 MB.")
    try:
        text = extract_text(file.filename or "", data)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception:
        raise HTTPException(400, "Couldn't read that file. Is it a valid PDF or PPTX?")
    if not x_gemini_key:
        ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0]
        _rate_limit(ip)
    try:
        course = generate_course(text, x_gemini_key or None)
    except LLMError as e:
        raise HTTPException(502, str(e))
    course["source"] = file.filename
    return course


class Review(BaseModel):
    t: str
    correct: bool


class Topic(BaseModel):
    name: str
    prerequisites: list[str] = []
    reviews: list[Review] = []


class Answer(BaseModel):
    topic: str
    correct: bool


class MasteryRequest(BaseModel):
    topics: list[Topic]
    history: list[Answer] = Field(default_factory=list, description="all answers, oldest first")
    exam_date: str
    today: str | None = None
    per_day: int = 4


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

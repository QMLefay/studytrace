"""Generate topics, flashcards and quiz questions with Gemini (structured JSON output)."""
from __future__ import annotations

import json
import os

import httpx

import time

MODELS = os.environ.get("GEMINI_MODELS", "gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-3.1-flash-lite").split(",")
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "course_title": {"type": "STRING"},
        "topics": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "name": {"type": "STRING"},
                    "summary": {"type": "STRING"},
                    "prerequisites": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "flashcards": {
                        "type": "ARRAY",
                        "items": {"type": "OBJECT", "properties": {
                            "front": {"type": "STRING"}, "back": {"type": "STRING"}},
                            "required": ["front", "back"]},
                    },
                    "quiz": {
                        "type": "ARRAY",
                        "items": {"type": "OBJECT", "properties": {
                            "question": {"type": "STRING"},
                            "options": {"type": "ARRAY", "items": {"type": "STRING"}},
                            "answer_index": {"type": "INTEGER"},
                            "explanation": {"type": "STRING"},
                            "difficulty": {"type": "STRING", "enum": ["easy", "medium", "hard"]}},
                            "required": ["question", "options", "answer_index", "explanation", "difficulty"]},
                    },
                },
                "required": ["name", "summary", "prerequisites", "flashcards", "quiz"],
            },
        },
    },
    "required": ["course_title", "topics"],
}

PROMPT = """You are an expert teaching assistant. Below is a student's lecture material.

1. Split it into 4-10 distinct, exam-relevant topics, in teaching order. Use short topic names.
2. For each topic: a 2-3 sentence summary, prerequisite topics (names from your own list only),
   5-8 flashcards (concise front, precise back), and 4-6 multiple-choice questions with exactly
   4 options, one correct answer, an explanation, and a difficulty. Mix recall and application
   questions. Vary which option index is correct.
3. Use only what the material supports. Do not invent facts that it does not contain.

MATERIAL:
\"\"\"
{text}
\"\"\"
"""


class LLMError(Exception):
    pass


def generate_course(text: str, api_key: str | None = None) -> dict:
    key = api_key or os.environ.get("GEMINI_API_KEY")
    if not key:
        raise LLMError("No Gemini API key configured.")
    body = {
        "contents": [{"parts": [{"text": PROMPT.format(text=text)}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": SCHEMA,
                             "temperature": 0.4},
    }
    r = None
    for attempt, model in enumerate([m for m in MODELS for _ in range(2)]):
        r = httpx.post(URL.format(model=model), json=body, timeout=180,
                       headers={"x-goog-api-key": key})
        if r.status_code not in (500, 503, 404):
            break  # success, or an error that a retry won't fix
        time.sleep(min(2 ** attempt, 8))
    if r.status_code == 429:
        raise LLMError("The shared free AI quota is used up for now. Try again later, or add your own free Gemini key in Settings.")
    if r.status_code != 200:
        raise LLMError(f"Gemini error {r.status_code}: {r.text[:300]}")
    try:
        parts = r.json()["candidates"][0]["content"]["parts"]
        raw = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        return validate(json.loads(raw))
    except (KeyError, IndexError, json.JSONDecodeError) as e:
        raise LLMError(f"Couldn't read the AI response ({e}). Please try again.") from e


def validate(course: dict) -> dict:
    """Drop malformed items so the UI can trust the structure."""
    topics = []
    names = {t.get("name", "").strip() for t in course.get("topics", [])}
    for t in course.get("topics", []):
        quiz = [q for q in t.get("quiz", [])
                if len(q.get("options", [])) >= 2 and 0 <= q.get("answer_index", -1) < len(q["options"])]
        cards = [c for c in t.get("flashcards", []) if c.get("front") and c.get("back")]
        if not t.get("name") or not (quiz or cards):
            continue
        t["prerequisites"] = [p for p in t.get("prerequisites", []) if p in names and p != t["name"]]
        t["quiz"], t["flashcards"] = quiz, cards
        topics.append(t)
    if not topics:
        raise LLMError("The AI didn't return any usable topics. Please try again.")
    return {"course_title": course.get("course_title") or "My course", "topics": topics}

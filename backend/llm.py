"""Generate topics, flashcards and exam-style questions with Gemini (structured JSON output).

Students pick the exam format (multiple choice, short answer, long answer, or any mix),
and both the question types and the flashcard style follow that choice.
"""
from __future__ import annotations

import json
import os
import time

import httpx

MODELS = os.environ.get("GEMINI_MODELS", "gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-3.1-flash-lite").split(",")
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
FORMATS = ("mcq", "short", "long")

STR = {"type": "STRING"}
STRS = {"type": "ARRAY", "items": STR}
FLASHCARDS = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {"front": STR, "back": STR},
                                         "required": ["front", "back"]}}
MCQ = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
    "question": STR, "options": STRS, "answer_index": {"type": "INTEGER"}, "explanation": STR,
    "difficulty": {"type": "STRING", "enum": ["easy", "medium", "hard"]}},
    "required": ["question", "options", "answer_index", "explanation", "difficulty"]}}
WRITTEN = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
    "question": STR, "model_answer": STR, "key_points": STRS, "marks": {"type": "INTEGER"}},
    "required": ["question", "model_answer", "key_points", "marks"]}}
FIELD = {"mcq": ("quiz", MCQ), "short": ("short_answer", WRITTEN), "long": ("long_answer", WRITTEN)}

INSTRUCTIONS = {
    "mcq": "{n} multiple-choice questions (\"quiz\") with exactly 4 options, one correct answer, an explanation "
           "and a difficulty. Use plausible distractors built from common confusions, mix recall and "
           "application, and vary which option index is correct.",
    "short": "{n} short-answer questions (\"short_answer\"), the kind answered in 2-4 sentences for 2-4 marks: "
             "define, state, distinguish, give an example, or do a one-step calculation. Give a concise model "
             "answer and 2-4 key points an examiner would look for (one mark each, each a short phrase).",
    "long": "{n} long-answer questions (\"long_answer\"), essay or explain-in-detail questions worth 8-15 marks: "
            "explain, compare, derive, evaluate or discuss. Give a model answer as a structured outline "
            "(intro, main points, example, conclusion) and 5-8 key points from the marking scheme.",
}
CARD_STYLE = {
    "mcq": "fine distinctions between similar terms and the traps a multiple-choice question would use",
    "short": "precise definitions, exact wording and formulas a short answer must contain",
    "long": "the structure of a full answer: core argument, steps, examples and links between ideas",
}
COUNTS = {  # questions for a medium-sized topic, by how many formats the exam has
    1: {"mcq": "8-10", "short": "6-8", "long": "3-4"},
    2: {"mcq": "6", "short": "5", "long": "3"},
    3: {"mcq": "5", "short": "4", "long": "2-3"},
}

BASE = """You are an expert teaching assistant. Below is a student's study material. Their exam format is: {fmt}.
Tailor everything to that format.

1. Split it into 4-10 distinct, exam-relevant topics, in teaching order. Use short topic names.
2. Rate each topic: "size" is how much material it covers (small, medium or large), and "weight" is how
   likely and heavily it is to be examined (1 = minor, 2 = standard, 3 = core: definitions, theorems,
   methods the rest builds on, or anything the material stresses).
3. For each topic give: a 2-3 sentence summary; prerequisite topics (names from your own list only);
   6-10 flashcards (concise front, precise back) that focus on {cards}; and
{items}
   These counts are for a medium topic. Scale them to the topic: about half for a small or minor topic,
   and up to double for a large or core topic. Cover every distinct fact, method and example in the topic
   without repeating a question in different words.
4. Use only what the material supports. Do not invent facts that it does not contain.

MATERIAL:
\"\"\"
{text}
\"\"\"
"""

EXTRA = """You are an expert teaching assistant. A student's exam format is: {fmt}. Below are topics of
their course with summaries, flashcards and the questions they have already practised.
For each topic, write NEW questions in exactly the numbers asked for under that topic:
{items}
Every new question must test something different from the questions already listed, or the same idea
from a new angle (another example, application, or comparison). Never repeat or reword an existing question.
Keep the exact topic names. Use only what the topic material supports.

TOPICS:
{text}
"""

ITEM_RULES = {
    "mcq": "\"quiz\": multiple choice with exactly 4 options, one correct answer, an explanation and a difficulty. "
           "Use plausible distractors and vary which option index is correct.",
    "short": "\"short_answer\": 2-4 sentence questions for 2-4 marks, with a concise model answer and 2-4 key points.",
    "long": "\"long_answer\": 8-15 mark essay questions, with an outline model answer and 5-8 key points.",
}

NAMES = {"mcq": "multiple choice", "short": "short answer", "long": "long answer"}


class LLMError(Exception):
    pass


def clean_formats(formats) -> list[str]:
    f = [x for x in FORMATS if x in set(formats or [])]
    return f or list(FORMATS)


def _items(formats):
    n = COUNTS[len(formats)]
    return "\n".join(f"   - {INSTRUCTIONS[f].format(n=n[f])}" for f in formats)


def build_schema(formats, with_topic_fields=True):
    props = {"name": STR}
    required = ["name"]
    if with_topic_fields:
        props.update({"summary": STR, "prerequisites": STRS, "flashcards": FLASHCARDS,
                      "size": {"type": "STRING", "enum": ["small", "medium", "large"]},
                      "weight": {"type": "INTEGER"}})
        required += ["summary", "prerequisites", "flashcards", "size", "weight"]
    for f in formats:
        key, sch = FIELD[f]
        props[key] = sch
        required.append(key)
    topics = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": props, "required": required}}
    if not with_topic_fields:
        return {"type": "OBJECT", "properties": {"topics": topics}, "required": ["topics"]}
    return {"type": "OBJECT", "properties": {"course_title": STR, "topics": topics},
            "required": ["course_title", "topics"]}


def build_prompt(text, formats):
    return BASE.format(fmt=" + ".join(NAMES[f] for f in formats), cards="; ".join(CARD_STYLE[f] for f in formats),
                       items=_items(formats), text=text)


def _call(prompt, schema, key):
    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema, "temperature": 0.4},
    }
    r = None
    for attempt, model in enumerate([m for m in MODELS for _ in range(2)]):
        r = httpx.post(URL.format(model=model), json=body, timeout=180, headers={"x-goog-api-key": key})
        if r.status_code not in (500, 503, 404):
            break  # success, or an error that a retry won't fix
        time.sleep(min(2 ** attempt, 8))
    if r.status_code == 429:
        raise LLMError("The shared free AI quota is used up for now. Try again later, or add your own free Gemini key in Settings.")
    if r.status_code != 200:
        raise LLMError(f"Gemini error {r.status_code}: {r.text[:300]}")
    try:
        parts = r.json()["candidates"][0]["content"]["parts"]
        return json.loads("".join(p.get("text", "") for p in parts if not p.get("thought")))
    except (KeyError, IndexError, json.JSONDecodeError) as e:
        raise LLMError(f"Couldn't read the AI response ({e}). Please try again.") from e


def _key(api_key):
    key = api_key or os.environ.get("GEMINI_API_KEY")
    if not key:
        raise LLMError("No Gemini API key configured.")
    return key


def generate_course(text: str, api_key: str | None = None, formats=None) -> dict:
    formats = clean_formats(formats)
    course = validate(_call(build_prompt(text, formats), build_schema(formats), _key(api_key)))
    course["formats"] = formats
    return course


def generate_questions(topics: list[dict], formats, api_key: str | None = None) -> dict:
    """Write new questions for existing topics: for a newly chosen format, or fresh ones when a
    student has seen all of a topic's questions. Each topic may carry "counts" {format: n} and
    "existing" [question text] to avoid."""
    formats = clean_formats(formats)
    default = {f: int(COUNTS[len(formats)][f].split("-")[-1]) for f in formats}

    def block(t):
        given = t.get("counts") or {}
        counts = {f: max(0, min(int(given.get(f, 0 if given else default[f])), 15)) for f in formats}
        lines = [f"## {t['name']}", t.get("summary", "")]
        lines += [f"- {c['front']}: {c['back']}" for c in t.get("flashcards", [])[:12]]
        if t.get("existing"):
            lines.append("Already practised (do not repeat):")
            lines += [f"  * {q}" for q in t["existing"][:150]]
        lines.append("Write: " + ", ".join(f"{n} {NAMES[f]}" for f, n in counts.items() if n)
                     + ". For any other format, return an empty list.")
        return "\n".join(lines)

    text = "\n\n".join(block(t) for t in topics)
    items = "\n".join(f"   - {ITEM_RULES[f]}" for f in formats)
    prompt = EXTRA.format(fmt=" + ".join(NAMES[f] for f in formats), items=items, text=text)
    out = _call(prompt, build_schema(formats, with_topic_fields=False), _key(api_key))
    names = {t["name"] for t in topics}
    result = {}
    for t in out.get("topics", []):
        if t.get("name") in names:
            result[t["name"]] = {FIELD[f][0]: _clean_items(f, t.get(FIELD[f][0], [])) for f in formats}
    if not result:
        raise LLMError("The AI didn't return any usable questions. Please try again.")
    return {"topics": result, "formats": formats}


def _clean_items(fmt, items):
    if fmt == "mcq":
        return [q for q in items if q.get("question") and len(q.get("options", [])) >= 2
                and 0 <= q.get("answer_index", -1) < len(q["options"])]
    out = []
    for q in items:
        pts = [p.strip() for p in q.get("key_points", []) if isinstance(p, str) and p.strip()]
        if q.get("question") and q.get("model_answer") and pts:
            q["key_points"] = pts
            q["marks"] = max(1, min(int(q.get("marks") or len(pts)), 25))
            out.append(q)
    return out


def validate(course: dict) -> dict:
    """Drop malformed items so the UI can trust the structure."""
    topics = []
    names = {t.get("name", "").strip() for t in course.get("topics", [])}
    for t in course.get("topics", []):
        t["flashcards"] = [c for c in t.get("flashcards", []) if c.get("front") and c.get("back")]
        for f in FORMATS:
            key = FIELD[f][0]
            t[key] = _clean_items(f, t.get(key, []))
        if not t.get("name") or not any(t[k] for k in ("flashcards", "quiz", "short_answer", "long_answer")):
            continue
        t["prerequisites"] = [p for p in t.get("prerequisites", []) if p in names and p != t["name"]]
        t["size"] = t.get("size") if t.get("size") in ("small", "medium", "large") else "medium"
        try:
            t["weight"] = max(1, min(int(t.get("weight", 2)), 3))
        except (TypeError, ValueError):
            t["weight"] = 2
        topics.append(t)
    if not topics:
        raise LLMError("The AI didn't return any usable topics. Please try again.")
    return {"course_title": course.get("course_title") or "My course", "topics": topics}


GRADE_SCHEMA = {"type": "OBJECT", "properties": {
    "covered": {"type": "ARRAY", "items": {"type": "BOOLEAN"}},
    "feedback": STR, "missing": STR},
    "required": ["covered", "feedback", "missing"]}

GRADE = """You are a fair but strict examiner. Mark the student's answer against the marking scheme.
For each key point, decide whether the answer states it correctly (same meaning is enough; exact wording isn't needed).
Then give 1-2 sentences of feedback on how to earn more marks in the exam (structure, precision, examples),
and in "missing" name what was absent or wrong in one sentence (empty if nothing).

QUESTION: {question}
KEY POINTS:
{points}
STUDENT ANSWER:
\"\"\"
{answer}
\"\"\"
"""


def grade_answer(question: str, key_points: list[str], answer: str, api_key: str | None = None) -> dict:
    points = "\n".join(f"{i + 1}. {p}" for i, p in enumerate(key_points))
    out = _call(GRADE.format(question=question, points=points, answer=answer), GRADE_SCHEMA, _key(api_key))
    covered = [bool(x) for x in out.get("covered", [])][:len(key_points)]
    covered += [False] * (len(key_points) - len(covered))
    return {"covered": covered, "feedback": out.get("feedback", ""), "missing": out.get("missing", "")}


OCR_SCHEMA = {"type": "OBJECT", "properties": {"pages": {"type": "ARRAY", "items": STR}}, "required": ["pages"]}
OCR_PROMPT = """These are {n} images of a student's study material: photos of handwritten notes, whiteboards,
printed pages or slides. For each image, in order, transcribe all of its content as plain text in reading order.
Keep headings, lists and equations (write equations in plain text or LaTeX). Describe any diagram or chart
in one or two sentences in [square brackets]. If an image is unreadable, return "[unreadable]" for it.
Return exactly {n} strings in "pages", one per image. Do not add commentary."""


def read_pages(images: list[dict], api_key: str | None = None) -> list[str]:
    """OCR + transcription of page images (handwriting, scans, slide photos) with Gemini vision."""
    parts = [{"text": OCR_PROMPT.format(n=len(images))}]
    for im in images:
        parts.append({"inline_data": {"mime_type": im["mime"], "data": im["data"]}})
    key = _key(api_key)
    body = {"contents": [{"parts": parts}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": OCR_SCHEMA, "temperature": 0.1}}
    r = None
    for attempt, model in enumerate([m for m in MODELS for _ in range(2)]):
        r = httpx.post(URL.format(model=model), json=body, timeout=180, headers={"x-goog-api-key": key})
        if r.status_code not in (500, 503, 404):
            break
        time.sleep(min(2 ** attempt, 8))
    if r.status_code == 429:
        raise LLMError("The shared free AI quota is used up for now. Try again later, or add your own free Gemini key in Settings.")
    if r.status_code != 200:
        raise LLMError(f"Gemini error {r.status_code}: {r.text[:300]}")
    try:
        parts = r.json()["candidates"][0]["content"]["parts"]
        pages = json.loads("".join(p.get("text", "") for p in parts if not p.get("thought")))["pages"]
    except (KeyError, IndexError, json.JSONDecodeError) as e:
        raise LLMError(f"Couldn't read the AI response ({e}). Please try again.") from e
    pages = [str(p) for p in pages][:len(images)]
    return pages + [""] * (len(images) - len(pages))


EXPLAIN_SCHEMA = {"type": "OBJECT", "properties": {
    "why": STR, "misconception": STR, "memory_hook": STR, "from_notes": STR},
    "required": ["why", "misconception", "memory_hook", "from_notes"]}
EXPLAIN = """You are a patient tutor. A student got this {kind} question wrong. Explain it using their own notes.

TOPIC: {topic}
QUESTION: {question}
{answers}

EXCERPTS FROM THE STUDENT'S NOTES (most relevant first):
\"\"\"
{context}
\"\"\"

Return:
- "why": 2-4 sentences explaining the correct answer from first principles, in plain language.
- "misconception": 1-2 sentences on what the student's answer gets wrong, or the likely confusion behind it
  (empty if they gave no answer).
- "memory_hook": one short, memorable way to remember it (a contrast, mnemonic or analogy).
- "from_notes": the single most relevant sentence quoted word for word from the excerpts, or "" if none fits.
Use only facts supported by the notes or standard knowledge of the subject. Be concise and kind."""


def explain(payload: dict, api_key: str | None = None) -> dict:
    if payload.get("kind") == "quiz":
        opts = payload.get("options") or []
        letter = lambda i: "ABCDEF"[i] if isinstance(i, int) and 0 <= i < len(opts) else "?"
        ans = "OPTIONS:\n" + "\n".join(f"{'ABCDEF'[i]}. {o}" for i, o in enumerate(opts))
        ans += f"\nCORRECT: {letter(payload.get('correct'))}\nSTUDENT CHOSE: {letter(payload.get('chosen'))}"
        kind = "multiple-choice"
    else:
        ans = (f"MODEL ANSWER: {payload.get('model_answer', '')}\nMARKING POINTS MISSED: "
               + "; ".join(payload.get("missed") or []) + f"\nSTUDENT ANSWER: {payload.get('student_answer') or '(none)'}")
        kind = "written"
    prompt = EXPLAIN.format(kind=kind, topic=payload.get("topic", ""), question=payload.get("question", ""),
                            answers=ans, context=payload.get("context") or "(no excerpts available)")
    out = _call(prompt, EXPLAIN_SCHEMA, _key(api_key))
    quote = (out.get("from_notes") or "").strip().strip('"“”')
    norm = lambda t: " ".join(t.lower().split())
    if quote and norm(quote)[:50] not in norm(payload.get("context") or ""):
        quote = ""  # only show quotes that really are from the notes
    return {"why": out.get("why", ""), "misconception": out.get("misconception", ""),
            "memory_hook": out.get("memory_hook", ""), "from_notes": quote}

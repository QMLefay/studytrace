"""Exam-date-aware spaced repetition.

Two signals per topic are combined:
  * p_kt - TopicTrace's probability that the student answers the next question
           on this topic correctly (what they know right now).
  * S    - memory stability in days, updated after each review in the style of
           FSRS / Ebbinghaus: recall decays as exp(-days / S); successful reviews at
           low recall grow S most, and failures shrink it.

Predicted recall on exam day = p_kt * exp(-(days from last review to exam) / S).
The plan works backward from the exam: every topic is introduced early enough to
get several reviews, review intervals are capped so the last review lands just
before the exam, and each day's slots go to the topics whose exam-day recall
gains the most from a review today.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta

TARGET_R = 0.85      # review when retention falls below this
S0 = 1.0             # stability after first exposure (days)
GROWTH = 2.5
FAIL_MULT = 0.4


def _d(x) -> date:
    return x if isinstance(x, date) else datetime.fromisoformat(str(x)[:10]).date()


def stability(reviews: list[dict]) -> tuple[float, date | None]:
    """Replay a topic's reviews ([{"t": iso, "correct": bool}]) -> (S, last review date)."""
    S, last = None, None
    for r in sorted(reviews, key=lambda r: r["t"]):
        t = _d(r["t"])
        if S is None:
            S = S0 if r["correct"] else S0 * 0.5
        else:
            gap = (t - last).days
            if gap == 0:  # same-day repeats barely add stability
                S = S * (1.05 if r["correct"] else 0.9)
            else:
                R = math.exp(-gap / S)
                S = S * (1 + GROWTH * (1 - R)) + 0.5 if r["correct"] else max(0.5, S * FAIL_MULT)
        last = t
    return (S or 0.0), last


def status(p: float, n: int) -> str:
    if n == 0:
        return "new"
    return "solid" if p >= 0.8 else "shaky" if p >= 0.6 else "weak"


WEIGHT_MULT = {1: 0.8, 2: 1.0, 3: 1.3}  # exam weight the AI gave each topic (1 minor .. 3 core)


def plan(topics: list[dict], p_kt: dict[str, float], exam: str, today: str | None = None,
         per_day: int = 4) -> dict:
    """topics: [{"name", "prerequisites": [...], "reviews": [{"t", "correct"}]}] in course order."""
    today_d = _d(today or date.today())
    exam_d = _d(exam)
    days = max((exam_d - today_d).days, 0)
    state, report = {}, []
    for t in topics:
        S, last = stability(t.get("reviews", []))
        n = len(t.get("reviews", []))
        p = p_kt.get(t["name"], 0.5)
        state[t["name"]] = {"S": S, "last": last, "p": p, "n": n, "w": WEIGHT_MULT.get(t.get("weight", 2), 1.0)}
        to_exam = (exam_d - last).days if last else None
        p_exam = p * math.exp(-to_exam / S) if last and S else 0.0
        report.append({"name": t["name"], "p_now": round(p, 3), "p_exam": round(p_exam, 3),
                       "stability_days": round(S, 1), "reviews": n, "status": status(p, n)})

    # introduce new topics in prerequisite order across the first 60% of the time left
    order = _topo([t for t in topics if state[t["name"]]["n"] == 0])
    intro_days = max(1, int(days * 0.6)) if days else 1
    intro = {name: today_d + timedelta(days=(i * intro_days) // max(len(order), 1)) for i, name in enumerate(order)}

    schedule = []
    sim = {k: dict(v) for k, v in state.items()}
    for k in range(max(days, 1)):
        day = today_d + timedelta(days=k)
        left = (exam_d - day).days
        cands = []
        for name, s in sim.items():
            if s["n"] == 0:
                if intro.get(name, day) <= day:
                    cands.append((10.0, name, "new topic"))
                continue
            gap = (day - s["last"]).days
            if gap == 0:
                continue
            R = math.exp(-gap / s["S"])
            cap = max(1, left // 2)  # keep intervals short enough to review again before the exam
            due = R < TARGET_R or gap >= cap or left <= 1
            # value of a review today: how much it raises exam-day recall
            S_new = s["S"] * (1 + GROWTH * (1 - R)) + 0.5
            gain = s["p"] * (math.exp(-max(left, 0) / S_new) - math.exp(-(left + gap) / s["S"]))
            gain += (1 - s["p"]) * 0.5  # weak topics need practice regardless of decay
            gain *= s["w"]  # core topics carry more marks, so their reviews are worth more
            if due:
                reason = "final review before exam" if left <= 1 else ("weak topic" if s["p"] < 0.6 else "due for review")
                cands.append((gain, name, reason))
        cands.sort(reverse=True)
        chosen = cands[:per_day] if left > 1 else cands  # day before exam: review everything due
        for _, name, _r in chosen:  # simulate a successful review
            s = sim[name]
            if s["n"] == 0:
                s.update(S=S0, last=day, n=1)
            else:
                R = math.exp(-(day - s["last"]).days / s["S"])
                s.update(S=s["S"] * (1 + GROWTH * (1 - R)) + 0.5, last=day, n=s["n"] + 1)
                s["p"] = min(0.95, s["p"] + 0.05)
        if chosen:
            schedule.append({"date": day.isoformat(), "topics": [{"name": n, "reason": r} for _, n, r in chosen]})
    return {"days_left": days, "mastery": report, "schedule": schedule}


def _topo(topics: list[dict]) -> list[str]:
    names = [t["name"] for t in topics]
    pre = {t["name"]: [p for p in t.get("prerequisites", []) if p in names] for t in topics}
    out, seen = [], set()

    def visit(n):
        if n in seen:
            return
        seen.add(n)
        for p in pre[n]:
            visit(p)
        out.append(n)

    for n in names:
        visit(n)
    return out

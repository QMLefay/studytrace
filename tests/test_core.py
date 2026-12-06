import torch

from backend.llm import validate
from backend.scheduler import plan, stability
from ml.models import DKT, SAKT, TopicTrace


def _batch(L=30, n=10, seed=0):
    g = torch.Generator().manual_seed(seed)
    S = torch.randint(1, n + 1, (2, L), generator=g)
    C = torch.randint(0, 2, (2, L), generator=g)
    return S, C, torch.ones(2, L, dtype=torch.bool)


def test_models_do_not_peek_at_the_answer_they_predict():
    """Changing answer j must not change predictions at positions <= j (no label leakage)."""
    for m in (DKT(10), SAKT(10), TopicTrace()):
        m.eval()
        S, C, M = _batch()
        base = m(S, C, M)
        C2 = C.clone()
        C2[:, 15:] = 1 - C2[:, 15:]
        out = m(S, C2, M)
        assert torch.allclose(base[:, :16], out[:, :16], atol=1e-5), type(m).__name__


def test_topictrace_ignores_topic_ids():
    m = TopicTrace().eval()
    S, C, M = _batch()
    relabel = torch.tensor([0, 5, 3, 9, 1, 10, 2, 8, 4, 7, 6])  # a permutation of topics 1..10
    assert torch.allclose(m(S, C, M), m(relabel[S], C, M), atol=1e-5)


def test_stability_grows_with_spaced_success_and_shrinks_on_failure():
    s1, _ = stability([{"t": "2026-01-01", "correct": True}, {"t": "2026-01-03", "correct": True}])
    s2, _ = stability([{"t": "2026-01-01", "correct": True}, {"t": "2026-01-03", "correct": False}])
    assert s1 > 1.0 > s2


def test_plan_introduces_prerequisites_first_and_stops_before_exam():
    topics = [{"name": "B", "prerequisites": ["A"]}, {"name": "A", "prerequisites": []}]
    out = plan(topics, {"A": 0.5, "B": 0.5}, "2026-01-11", "2026-01-01", per_day=1)
    first = [t["name"] for d in out["schedule"] for t in d["topics"] if t["reason"] == "new topic"]
    assert first == ["A", "B"]
    assert all(d["date"] < "2026-01-11" for d in out["schedule"])


def test_validate_drops_bad_questions_and_unknown_prereqs():
    course = {"course_title": "x", "topics": [{
        "name": "T", "summary": "", "prerequisites": ["T", "Nope"],
        "flashcards": [{"front": "a", "back": "b"}],
        "quiz": [{"question": "q", "options": ["1", "2"], "answer_index": 5, "explanation": "", "difficulty": "easy"}],
    }]}
    t = validate(course)["topics"][0]
    assert t["quiz"] == [] and t["prerequisites"] == [] and len(t["flashcards"]) == 1


def test_formats_shape_schema_and_written_items():
    from backend.llm import build_schema, build_prompt, validate, clean_formats
    assert clean_formats([]) == ["mcq", "short", "long"]
    assert clean_formats(["long", "mcq", "bogus"]) == ["mcq", "long"]
    props = build_schema(["short", "long"])["properties"]["topics"]["items"]["properties"]
    assert "quiz" not in props and "short_answer" in props and "long_answer" in props
    assert "multiple-choice" not in build_prompt("x", ["long"]) and "long-answer" in build_prompt("x", ["long"])
    course = {"course_title": "c", "topics": [{"name": "A", "summary": "", "prerequisites": [], "flashcards": [],
              "short_answer": [{"question": "q", "model_answer": "m", "key_points": ["p1", " "], "marks": 99},
                               {"question": "q2", "model_answer": "", "key_points": ["p"], "marks": 2}]}]}
    t = validate(course)["topics"][0]
    assert len(t["short_answer"]) == 1 and t["short_answer"][0]["key_points"] == ["p1"]
    assert t["short_answer"][0]["marks"] == 25 and t["quiz"] == [] and t["long_answer"] == []

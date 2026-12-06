"""Run the trained TopicTrace model on a student's answer history.

TopicTrace never uses topic ids, only whether two answers share a topic, so it
works on any topics the LLM extracts from a new upload.
"""
from __future__ import annotations

import os

import torch

from ml.models import TopicTrace

WEIGHTS = os.environ.get("KT_WEIGHTS", os.path.join(os.path.dirname(__file__), "..", "results", "topictrace.pt"))
MAX_HIST = 199

_model: TopicTrace | None = None


def model() -> TopicTrace:
    global _model
    if _model is None:
        m = TopicTrace()
        m.load_state_dict(torch.load(WEIGHTS, map_location="cpu"))
        m.eval()
        _model = m
    return _model


@torch.no_grad()
def predict(history: list[dict], topics: list[str]) -> dict[str, dict]:
    """history: [{"topic": str, "correct": bool}] oldest first.

    Returns {topic: {"p": prob next answer correct, "evidence": [history indices that
    the model attended to most]}}.
    """
    if not topics:
        return {}
    hist = history[-MAX_HIST:]
    offset = len(history) - len(hist)
    ids = {t: i + 1 for i, t in enumerate(sorted({h["topic"] for h in hist} | set(topics)))}
    L = len(hist) + 1
    S = torch.zeros(len(topics), L, dtype=torch.long)
    C = torch.zeros(len(topics), L, dtype=torch.long)
    for j, h in enumerate(hist):
        S[:, j] = ids[h["topic"]]
        C[:, j] = int(bool(h["correct"]))
    for b, t in enumerate(topics):
        S[b, -1] = ids[t]
    M = torch.ones_like(S, dtype=torch.bool)
    logit, attn = model()(S, C, M, return_attn=True)
    p = torch.sigmoid(logit[:, -1])
    out = {}
    for b, t in enumerate(topics):
        ev = []
        if hist:
            w = attn[b, -1].mean(0)[:-1]  # average over heads, history positions only
            top = torch.topk(w, min(3, len(hist))).indices.tolist()
            ev = [offset + i for i in top]
        out[t] = {"p": float(p[b]), "evidence": ev}
    return out

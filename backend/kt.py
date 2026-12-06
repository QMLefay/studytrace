"""Run the trained TopicTrace model on a student's answer history.

TopicTrace never uses topic ids, only whether two answers share a topic, so it
works on any topics the LLM extracts from a new upload.
"""
from __future__ import annotations

import os

import numpy as np

from .topictrace_np import TopicTraceNP

WEIGHTS = os.environ.get("KT_WEIGHTS", os.path.join(os.path.dirname(__file__), "..", "results", "topictrace.npz"))
MAX_HIST = 199

_model: TopicTraceNP | None = None


def model() -> TopicTraceNP:
    global _model
    if _model is None:
        _model = TopicTraceNP(WEIGHTS)
    return _model


def behaviour(history: list[dict]) -> np.ndarray:
    """[N,3] per answer: asked for help first, needed a retry, and response time relative to the
    student's own past pace (log seconds minus the running mean of earlier answers), as in training."""
    X = np.zeros((len(history), 3))
    total, n = 0.0, 0
    for i, h in enumerate(history):
        X[i, 0] = float(bool(h.get("hint")))
        X[i, 1] = float(bool(h.get("retry")))
        ms = h.get("ms")
        if ms and ms > 0:
            lt = np.log(min(ms, 3.6e6) / 1000 + 1)
            if n:
                X[i, 2] = np.clip(lt - total / n, -3, 3) / 3
            total, n = total + lt, n + 1
    return X


def predict(history: list[dict], topics: list[str]) -> dict[str, dict]:
    """history: [{"topic": str, "correct": bool, "ms"?: int, "hint"?: bool, "retry"?: bool}] oldest first.

    Returns {topic: {"p": prob next answer correct, "evidence": [history indices that
    the model attended to most]}}.
    """
    if not topics:
        return {}
    Xall = behaviour(history)
    hist = history[-MAX_HIST:]
    offset = len(history) - len(hist)
    ids = {t: i + 1 for i, t in enumerate(sorted({h["topic"] for h in hist} | set(topics)))}
    L = len(hist) + 1
    S = np.zeros((len(topics), L), np.int64)
    C = np.zeros((len(topics), L), np.int64)
    for j, h in enumerate(hist):
        S[:, j] = ids[h["topic"]]
        C[:, j] = int(bool(h["correct"]))
    for b, t in enumerate(topics):
        S[b, -1] = ids[t]
    M = np.ones_like(S, dtype=bool)
    X = np.zeros((len(topics), L, 3))
    X[:, :-1] = Xall[offset:]
    logit, attn = model().forward(S, C, M, X)
    p = 1 / (1 + np.exp(-logit[:, -1]))
    out = {}
    for b, t in enumerate(topics):
        ev = []
        if hist:
            w = attn[b, -1].mean(0)[:-1]  # average over heads, history positions only
            top = np.argsort(-w)[: min(3, len(hist))].tolist()
            ev = [offset + i for i in top]
        out[t] = {"p": float(p[b]), "evidence": ev}
    return out

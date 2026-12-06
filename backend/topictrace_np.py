"""Dependency-light NumPy port of TopicTrace inference (mirrors ml/models.py, eval mode).

Serving with NumPy instead of PyTorch keeps the deploy bundle small enough for
free serverless hosting. tests/test_numpy_port.py checks it matches PyTorch.
"""
from __future__ import annotations

import numpy as np

N_DIST = 9


def dist_bucket(d):
    d = np.maximum(d, 1).astype(np.float64)
    return np.clip(np.ceil(np.log2(d)).astype(np.int64), 0, N_DIST - 1)


def query_features(S, C, M, X=None):
    B, L = S.shape
    same = S[:, :, None] == S[:, None, :]
    causal = np.tril(np.ones((L, L), bool), -1)
    valid = M[:, None, :] & causal[None]
    same_hist = same & valid
    Cf = C.astype(np.float64)
    n_same = same_hist.sum(-1).astype(np.float64)
    k_same = (same_hist * Cf[:, None, :]).sum(-1)
    n_all = valid.sum(-1).astype(np.float64)
    k_all = (valid * Cf[:, None, :]).sum(-1)
    idx = np.arange(L)
    last_i = np.where(same_hist, idx[None, None, :], -1).max(-1)
    has_last = last_i >= 0
    last_c = np.take_along_axis(Cf, np.maximum(last_i, 0), 1) * has_last
    gap = dist_bucket(idx[None, :] - last_i) * has_last
    recent = valid & ((idx[None, :, None] - idx[None, None, :]) <= 10)
    n_rec = recent.sum(-1).astype(np.float64)
    k_rec = (recent * Cf[:, None, :]).sum(-1)
    cols = [
        np.log1p(n_same), (k_same + 1) / (n_same + 2), np.log1p(n_all),
        (k_all + 1) / (n_all + 2), (k_rec + 1) / (n_rec + 2),
        has_last.astype(np.float64), last_c, gap / N_DIST, (n_same == 0).astype(np.float64),
    ]
    if X is not None:  # behaviour of past answers: hint, retry, relative response time
        sh, rc = same_hist.astype(np.float64), recent.astype(np.float64)
        cols += [
            (sh * X[:, None, :, 0]).sum(-1) / np.maximum(n_same, 1),
            np.take_along_axis(X[..., 2], np.maximum(last_i, 0), 1) * has_last,
            (rc * X[:, None, :, 2]).sum(-1) / np.maximum(n_rec, 1),
            (rc * X[:, None, :, :2].max(-1)).sum(-1) / np.maximum(n_rec, 1),
        ]
    return np.stack(cols, -1), valid


class TopicTraceNP:
    def __init__(self, path: str):
        w = np.load(path)
        self.w = {k: w[k].astype(np.float64) for k in w.files}
        self.h = int(w["heads"])
        self.d = self.w["krel"].shape[1]
        self.dk = self.d // self.h
        self.n_rel = self.w["krel"].shape[0]
        self.behaviour = "kb" in self.w
        self.n_mlp = sum(1 for k in self.w if k.startswith("mlp.") and k.endswith(".weight"))

    def _lin(self, x, name):
        return x @ self.w[name + ".weight"].T + self.w[name + ".bias"]

    def forward(self, S, C, M, X=None):
        """Return (logits [B,L], attention [B,L,H,L]). X: behaviour [B,L,3], used if the model has it."""
        B, L = S.shape
        if self.behaviour:
            X = np.zeros((B, L, 3)) if X is None else X.astype(np.float64)
        else:
            X = None
        feats, valid = query_features(S, C, M, X)
        same = S[:, :, None] == S[:, None, :]
        idx = np.arange(L)
        dist = dist_bucket(idx[:, None] - idx[None, :])
        rel = (C[:, None, :] * 2 + same) * N_DIST + dist[None]                    # [B,j,i]
        q = self._lin(np.maximum(self._lin(feats, "qnet.0"), 0), "qnet.2").reshape(B, L, self.h, self.dk)
        k = self.w["krel"].reshape(self.n_rel, self.h, self.dk)
        qk = np.einsum("bjhd,rhd->bjhr", q, k) / np.sqrt(self.dk)               # [B,j,H,R]
        relx = np.broadcast_to(rel[:, :, None, :], (B, L, self.h, L))
        scores = np.take_along_axis(qk, relx, 3)
        if X is not None:
            qb = np.einsum("bjhd,nhd->bjhn", q, self.w["kb"].reshape(-1, self.h, self.dk)) / np.sqrt(self.dk)
            scores = scores + np.einsum("bjhn,bin->bjhi", qb, X)
        scores = np.where(valid[:, :, None, :], scores, -1e9)
        scores -= scores.max(-1, keepdims=True)
        a = np.exp(scores)
        a /= a.sum(-1, keepdims=True)
        a *= valid[:, :, None, :].any(-1, keepdims=True)
        mass = np.zeros((B, L, self.h, self.n_rel))
        bi, ji, hi, ii = np.indices((B, L, self.h, L), sparse=False)
        np.add.at(mass, (bi, ji, hi, relx), a)
        out = np.einsum("bjhr,rhd->bjhd", mass, self.w["vrel"].reshape(self.n_rel, self.h, self.dk))
        if X is not None:
            ab = np.einsum("bjhi,bin->bjhn", a, X)
            out = out + np.einsum("bjhn,nhd->bjhd", ab, self.w["vb"].reshape(-1, self.h, self.dk))
        x = np.concatenate([out.reshape(B, L, -1), feats], -1)
        for i in range(self.n_mlp - 1):  # Linear, ReLU, Dropout blocks, then the output layer
            x = np.maximum(self._lin(x, f"mlp.{3 * i}"), 0)
        return self._lin(x, f"mlp.{3 * (self.n_mlp - 1)}")[..., 0], a

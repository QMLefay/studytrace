"""Knowledge-tracing models.

DKT  - Piech et al. 2015, LSTM over (skill, correct) tokens.
SAKT - Pandey & Karypis 2019, self-attention over past interactions.
TopicTrace - our skill-agnostic model. It never sees a skill id, only whether
       two interactions share a skill. That lets it work on topics it was never
       trained on, which is exactly what happens when a student uploads new
       lecture notes.

Every model takes (S, C, M): skills [B,L], correctness [B,L], mask [B,L], and
returns logits [B,L] where logit[:, j] predicts C[:, j] from the history < j.
Position 0 has no history, so it is not scored.
"""
from __future__ import annotations

import math

import torch
import torch.nn as nn
import torch.nn.functional as F


class DKT(nn.Module):
    def __init__(self, n_skills: int, d: int = 128):
        super().__init__()
        self.n = n_skills
        self.emb = nn.Embedding(2 * (n_skills + 1), d)
        self.rnn = nn.LSTM(d, d, batch_first=True)
        self.drop = nn.Dropout(0.2)
        self.out = nn.Linear(d, n_skills + 1)

    def forward(self, S, C, M):
        x = self.emb(S + C * (self.n + 1))
        h, _ = self.rnn(x)
        y = self.out(self.drop(h))                       # [B,L,n+1]: state after step t
        nxt = torch.gather(y[:, :-1], 2, S[:, 1:, None]).squeeze(-1)
        return F.pad(nxt, (1, 0))                       # align: logit[j] uses h[j-1]


class SAKT(nn.Module):
    def __init__(self, n_skills: int, d: int = 128, heads: int = 8, max_len: int = 200):
        super().__init__()
        self.n = n_skills
        self.inter = nn.Embedding(2 * (n_skills + 1), d)
        self.ex = nn.Embedding(n_skills + 1, d)
        self.pos = nn.Embedding(max_len, d)
        self.attn = nn.MultiheadAttention(d, heads, dropout=0.2, batch_first=True)
        self.ln1, self.ln2 = nn.LayerNorm(d), nn.LayerNorm(d)
        self.ff = nn.Sequential(nn.Linear(d, d), nn.ReLU(), nn.Dropout(0.2), nn.Linear(d, d))
        self.out = nn.Linear(d, 1)

    def forward(self, S, C, M):
        B, L = S.shape
        pos = self.pos(torch.arange(L, device=S.device))
        # key/value at position i is interaction i-1 (shift right), query is exercise j
        kv = self.inter(S + C * (self.n + 1)) + pos
        kv = F.pad(kv[:, :-1], (0, 0, 1, 0))
        q = self.ex(S)
        causal = torch.triu(torch.ones(L, L, dtype=torch.bool, device=S.device), 1)
        causal[:, 0] = False  # the padded slot keeps row 0 from being all-masked
        h, _ = self.attn(q, kv, kv, attn_mask=causal, need_weights=False)
        h = self.ln1(h + q)
        h = self.ln2(h + self.ff(h))
        return self.out(h).squeeze(-1)


# ---------------------------------------------------------------- TopicTrace

N_DIST = 9  # distance buckets: 1,2,3-4,5-8,...,129+


def dist_bucket(dist: torch.Tensor) -> torch.Tensor:
    return torch.clamp(torch.ceil(torch.log2(dist.clamp(min=1).float())).long(), 0, N_DIST - 1)


def query_features(S, C, M):
    """ID-free features of each position j, computed from history < j only.

    Returns [B,L,F] float and the same-skill matrix [B,L,L] (bool, i<j).
    """
    B, L = S.shape
    same = (S[:, :, None] == S[:, None, :])            # [B,j,i]
    causal = torch.tril(torch.ones(L, L, dtype=torch.bool, device=S.device), -1)
    valid = M[:, None, :] & causal[None]
    same_hist = same & valid
    Cf = C.float()
    n_same = same_hist.sum(-1).float()
    k_same = (same_hist.float() * Cf[:, None, :]).sum(-1)
    n_all = valid.sum(-1).float()
    k_all = (valid.float() * Cf[:, None, :]).sum(-1)
    # last same-skill attempt: index and outcome
    idx = torch.arange(L, device=S.device)
    last_i = torch.where(same_hist, idx[None, None, :], -1).max(-1).values   # [B,L]
    has_last = last_i >= 0
    last_c = torch.gather(Cf, 1, last_i.clamp(min=0)) * has_last
    gap = dist_bucket(idx[None, :] - last_i).float() * has_last
    # recent accuracy over the last 10 interactions
    recent = valid & (idx[None, :, None] - idx[None, None, :] <= 10)
    n_rec = recent.sum(-1).float()
    k_rec = (recent.float() * Cf[:, None, :]).sum(-1)
    feats = torch.stack([
        torch.log1p(n_same), (k_same + 1) / (n_same + 2), torch.log1p(n_all),
        (k_all + 1) / (n_all + 2), (k_rec + 1) / (n_rec + 2),
        has_last.float(), last_c, gap / N_DIST, (n_same == 0).float(),
    ], -1)
    return feats, same_hist, valid


N_FEATS = 9


class TopicTrace(nn.Module):
    """Skill-agnostic attentive knowledge tracing.

    Each past interaction i is described, relative to the target j, by a small
    discrete "relation": (correct_i, same_skill(i,j), distance bucket(j-i)).
    Attention keys and values are learned embeddings of that relation, and the
    query comes from ID-free features of j. Computation stays O(L^2) scalars
    because keys/values are looked up per relation type, not per pair.
    """

    def __init__(self, d: int = 64, heads: int = 4, layers_mlp: int = 2):
        super().__init__()
        self.h, self.dk = heads, d // heads
        self.n_rel = 2 * 2 * N_DIST
        self.qnet = nn.Sequential(nn.Linear(N_FEATS, d), nn.ReLU(), nn.Linear(d, d))
        self.krel = nn.Parameter(torch.randn(self.n_rel, d) * 0.1)
        self.vrel = nn.Parameter(torch.randn(self.n_rel, d) * 0.1)
        mlp = [nn.Linear(d + N_FEATS, d), nn.ReLU(), nn.Dropout(0.1)]
        for _ in range(layers_mlp - 1):
            mlp += [nn.Linear(d, d), nn.ReLU(), nn.Dropout(0.1)]
        self.mlp = nn.Sequential(*mlp, nn.Linear(d, 1))

    def forward(self, S, C, M, return_attn: bool = False):
        B, L = S.shape
        feats, same, valid = query_features(S, C, M)
        idx = torch.arange(L, device=S.device)
        dist = dist_bucket(idx[:, None] - idx[None, :])                   # [j,i]
        rel = (C[:, None, :] * 2 + same.long()) * N_DIST + dist[None]     # [B,j,i]
        q = self.qnet(feats).view(B, L, self.h, self.dk)                  # [B,L,H,dk]
        k = self.krel.view(self.n_rel, self.h, self.dk)
        qk = torch.einsum("bjhd,rhd->bjhr", q, k) / math.sqrt(self.dk)    # [B,L,H,R]
        relx = rel[:, :, None, :].expand(B, L, self.h, L)                 # [B,j,H,i]
        scores = torch.gather(qk, 3, relx)                                # [B,j,H,i]
        scores = scores.masked_fill(~valid[:, :, None, :], -1e9)
        a = torch.softmax(scores, -1) * valid[:, :, None, :].any(-1, keepdim=True)
        # aggregate attention mass per relation type, then mix relation values
        mass = torch.zeros(B, L, self.h, self.n_rel, device=S.device).scatter_add_(3, relx, a)
        v = self.vrel.view(self.n_rel, self.h, self.dk)
        out = torch.einsum("bjhr,rhd->bjhd", mass, v).reshape(B, L, -1)
        logit = self.mlp(torch.cat([out, feats], -1)).squeeze(-1)
        return (logit, a) if return_attn else logit

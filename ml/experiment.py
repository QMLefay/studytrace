"""Ablations for TopicTrace upgrades: behaviour signals and topic similarity.

Variants (all ID-free):
  base      - TopicTrace as published (0.768 new-topic AUC over 3 seeds)
  +behav    - past hints, retries and relative response time
  +related  - semantic similarity between topic names (Gemini embeddings)
  +both     - both
Results are appended per (setting, seed, variant) to results/experiments.json, so runs resume.

Usage: python -m ml.experiment --variants base,behav,related,both --seeds 0 --settings new_topic,standard
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import torch
import torch.nn.functional as F

from .data import load_interactions, pad_batch, skill_names, split_skills, split_students, to_sequences
from .models import TopicTrace
from .train import eval_mask, metrics

torch.set_num_threads(os.cpu_count() or 4)
VARIANTS = {"base": {}, "behav": {"behaviour": True}, "related": {"related": True},
            "both": {"behaviour": True, "related": True},
            "behav_d96": {"behaviour": True, "d": 96}, "behav_d128": {"behaviour": True, "d": 128, "heads": 8}}
SIM_THRESHOLD = 0.88  # cosine; about the 95th percentile of pairs of different ASSISTments skills


def related_table(d, path="results/skill_embeddings.npz", thr=SIM_THRESHOLD):
    z = np.load(path)
    emb = dict(zip(z["names"].tolist(), z["emb"]))
    names = skill_names(d)
    n = int(d.skill.max())
    E = np.zeros((n + 1, z["emb"].shape[1]), np.float32)
    for k, name in names.items():
        if name in emb:
            E[k] = emb[name]
    T = (E @ E.T) >= thr
    np.fill_diagonal(T, False)
    return torch.from_numpy(T)


def tensors(batch, T):
    S, C, M, X = map(torch.from_numpy, batch)
    return S, C, M, X, T[S[:, :, None], S[:, None, :]]


def batches(seqs, bs, rng=None):
    order = np.arange(len(seqs))
    if rng is not None:
        rng.shuffle(order)
    for i in range(0, len(order), bs):
        yield pad_batch([seqs[k] for k in order[i:i + bs]])


@torch.no_grad()
def evaluate(model, seqs, T, held=None, bs=128):
    model.eval()
    ys, ps = [], []
    for b in batches(seqs, bs):
        S, C, M, X, R = tensors(b, T)
        E = eval_mask(b[0], b[2], held)
        logit = model(S, C, M, X, R).numpy()
        ys.append(b[1][E]); ps.append(1 / (1 + np.exp(-logit[E])))
    return metrics(np.concatenate(ys), np.concatenate(ps))


def train(model, tr, va, T, epochs=30, bs=64, lr=1e-3, patience=4, seed=0):
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    opt = torch.optim.Adam(model.parameters(), lr=lr)
    best, best_state, bad = -1, None, 0
    for ep in range(epochs):
        model.train()
        t0 = time.time()
        for b in batches(tr, bs, rng):
            S, C, M, X, R = tensors(b, T)
            E = M.clone(); E[:, 0] = False
            loss = F.binary_cross_entropy_with_logits(model(S, C, M, X, R)[E], C[E].float())
            opt.zero_grad(); loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        auc = evaluate(model, va, T)["auc"]
        print(f"  epoch {ep} val auc {auc:.4f} ({time.time() - t0:.0f}s)", flush=True)
        if auc > best:
            best, bad, best_state = auc, 0, {k: v.clone() for k, v in model.state_dict().items()}
        else:
            bad += 1
            if bad >= patience:
                break
    model.load_state_dict(best_state)
    return model


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/assist2009_raw.csv")
    ap.add_argument("--variants", default="base,behav,related,both")
    ap.add_argument("--seeds", default="0")
    ap.add_argument("--settings", default="new_topic,standard")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--out", default="results/experiments.json")
    ap.add_argument("--tag", default="", help="suffix for result keys, e.g. e60")
    ap.add_argument("--save", default="", help="save weights of this variant (standard, seed 0)")
    a = ap.parse_args()
    res = json.load(open(a.out)) if os.path.exists(a.out) else {}
    d = load_interactions(a.data, extra=True)
    T = related_table(d)
    print(f"related pairs: {int(T.sum())} of {T.numel()}", flush=True)
    for setting in a.settings.split(","):
        for seed in map(int, a.seeds.split(",")):
            held = split_skills(d, seed=seed) if setting == "new_topic" else None
            tr, va, te = split_students(d, seed=seed)
            if held is not None:
                tr, va = tr[~tr.skill.isin(held)], va[~va.skill.isin(held)]
            tr, va, te = (to_sequences(x, extra=True) for x in (tr, va, te))
            for v in a.variants.split(","):
                key = f"{setting}|{seed}|{v}{('@' + a.tag) if a.tag else ''}"
                if key in res:
                    print("skip", key, res[key]); continue
                print(f"[{key}]", flush=True)
                kw = dict(VARIANTS[v])
                m = train(TopicTrace(**kw), tr, va, T, epochs=a.epochs, seed=seed)
                res[key] = evaluate(m, te, T, held)
                print(f"  {key}: {res[key]}", flush=True)
                json.dump(res, open(a.out, "w"), indent=1)
                if v == a.save and setting == "standard" and seed == 0:
                    torch.save({"config": kw, "state": m.state_dict()}, f"results/topictrace_{v}.pt")


if __name__ == "__main__":
    main()

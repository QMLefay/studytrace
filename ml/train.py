"""Train and evaluate knowledge-tracing models and baselines.

Two settings:
  standard  - split by student; all skills seen in training (the usual KT benchmark)
  new_topic - also hold out 20% of skills; training never sees them, and test
              predictions are scored only on those unseen skills. This is the
              situation in the app, where every uploaded course is a new topic.

Usage: python -m ml.train --data data/assist2009_raw.csv --out results
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import scipy.sparse as sp
import torch
import torch.nn.functional as F
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, roc_auc_score

from .data import load_interactions, pad_batch, split_skills, split_students, to_sequences
from .models import DKT, SAKT, TopicTrace, query_features

torch.set_num_threads(os.cpu_count() or 4)


# ------------------------------------------------------------------ helpers

def eval_mask(S, M, held=None):
    """Positions scored: has history (j>=1), real, and (optionally) a held-out skill."""
    E = M.copy()
    E[:, 0] = False
    if held is not None:
        E &= np.isin(S, list(held))
    return E


def metrics(y, p):
    return {"auc": float(roc_auc_score(y, p)), "acc": float(accuracy_score(y, p > 0.5)), "n": int(len(y))}


def batches(seqs, bs, shuffle, rng=None):
    order = np.arange(len(seqs))
    if shuffle:
        rng.shuffle(order)
    for i in range(0, len(order), bs):
        yield pad_batch([seqs[k] for k in order[i:i + bs]])


# ------------------------------------------------------------------ neural

def train_neural(model, train, val, epochs=30, bs=64, lr=1e-3, patience=4, seed=0):
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    opt = torch.optim.Adam(model.parameters(), lr=lr)
    best, best_state, bad = -1, None, 0
    for ep in range(epochs):
        model.train()
        t0 = time.time()
        for S, C, M in batches(train, bs, True, rng):
            S, C, M = map(torch.from_numpy, (S, C, M))
            E = M.clone()
            E[:, 0] = False
            logit = model(S, C, M)
            loss = F.binary_cross_entropy_with_logits(logit[E], C[E].float())
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        auc = predict_neural(model, val)["auc"]
        print(f"  epoch {ep} val auc {auc:.4f} ({time.time() - t0:.0f}s)", flush=True)
        if auc > best:
            best, bad = auc, 0
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        else:
            bad += 1
            if bad >= patience:
                break
    model.load_state_dict(best_state)
    return model


@torch.no_grad()
def predict_neural(model, seqs, held=None, bs=128):
    model.eval()
    ys, ps = [], []
    for S, C, M in batches(seqs, bs, False):
        E = eval_mask(S, M, held)
        logit = model(*map(torch.from_numpy, (S, C, M))).numpy()
        ys.append(C[E])
        ps.append(1 / (1 + np.exp(-logit[E])))
    return metrics(np.concatenate(ys), np.concatenate(ps))


# ------------------------------------------------------------------ baselines

def skill_mean(train, test, held=None):
    k, n = {}, {}
    for _, s, c in train:
        for a, b in zip(s, c):
            k[a] = k.get(a, 0) + b
            n[a] = n.get(a, 0) + 1
    glob = sum(k.values()) / sum(n.values())
    ys, ps = [], []
    for S, C, M in batches(test, 512, False):
        E = eval_mask(S, M, held)
        P = np.vectorize(lambda a: (k.get(a, 0) + glob * 5) / (n.get(a, 0) + 5))(S)
        ys.append(C[E]); ps.append(P[E])
    return metrics(np.concatenate(ys), np.concatenate(ps))


def pfa_features(seqs, n_skills, held=None, train_mode=True):
    """Performance Factors Analysis: per-skill intercept + per-skill log success / failure counts."""
    rows, cols, vals, ys = [], [], [], []
    r = 0
    for _, s, c in seqs:
        succ, fail = {}, {}
        for j, (a, b) in enumerate(zip(s, c)):
            if j >= 1 and (held is None or a in held or train_mode):
                ns, nf = succ.get(a, 0), fail.get(a, 0)
                rows += [r, r, r]
                cols += [a, n_skills + 1 + a, 2 * (n_skills + 1) + a]
                vals += [1.0, np.log1p(ns), np.log1p(nf)]
                ys.append(b)
                r += 1
            if b:
                succ[a] = succ.get(a, 0) + 1
            else:
                fail[a] = fail.get(a, 0) + 1
    X = sp.csr_matrix((vals, (rows, cols)), shape=(r, 3 * (n_skills + 1)))
    return X, np.array(ys)


def pfa(train, test, n_skills, held=None):
    X, y = pfa_features(train, n_skills)
    Xt, yt = pfa_features(test, n_skills, held, train_mode=False)
    lr = LogisticRegression(max_iter=2000, C=1.0).fit(X, y)
    return metrics(yt, lr.predict_proba(Xt)[:, 1])


def idfree_lr_data(seqs, held=None):
    Xs, ys = [], []
    for S, C, M in batches(seqs, 256, False):
        E = eval_mask(S, M, held)
        f, _, _ = query_features(*map(torch.from_numpy, (S, C, M)))
        Xs.append(f.numpy()[E]); ys.append(C[E])
    return np.concatenate(Xs), np.concatenate(ys)


def idfree_lr(train, test, held=None):
    X, y = idfree_lr_data(train)
    Xt, yt = idfree_lr_data(test, held)
    lr = LogisticRegression(max_iter=2000).fit(X, y)
    return metrics(yt, lr.predict_proba(Xt)[:, 1])


# ------------------------------------------------------------------ main

def run_setting(name, d, n_skills, held, seed, out, epochs):
    """Run every model for one (setting, seed). Each model's result is saved as soon as it
    finishes, so an interrupted run resumes at the next unfinished model."""
    tr, va, te = split_students(d, seed=seed)
    if held is not None:  # training never sees held-out skills
        tr, va = tr[~tr.skill.isin(held)], va[~va.skill.isin(held)]
    tr, va, te = to_sequences(tr), to_sequences(va), to_sequences(te)
    print(f"[{name} seed={seed}] train {len(tr)} val {len(va)} test {len(te)} sequences", flush=True)
    part = os.path.join(out, "runs", f"{name}_{seed}.partial.json")
    res = json.load(open(part)) if os.path.exists(part) else {}

    def done(mname, fn):
        if mname not in res:
            res[mname] = fn()
            print(f"  {mname}: {res[mname]}", flush=True)
            json.dump(res, open(part, "w"), indent=1)

    done("Per-skill mean", lambda: skill_mean(tr, te, held))
    done("PFA (logistic regression)", lambda: pfa(tr, te, n_skills, held))
    done("ID-free logistic regression", lambda: idfree_lr(tr, te, held))
    for mname, ctor in [("DKT", lambda: DKT(n_skills)), ("SAKT", lambda: SAKT(n_skills)),
                        ("TopicTrace (ours)", lambda: TopicTrace())]:
        def fit(mname=mname, ctor=ctor):
            print(f" training {mname}", flush=True)
            m = train_neural(ctor(), tr, va, epochs=epochs, seed=seed)
            if mname.startswith("TopicTrace") and held is None and seed == 0 \
                    and not os.path.exists(os.path.join(out, "topictrace.pt")):
                torch.save(m.state_dict(), os.path.join(out, "topictrace.pt"))
            return predict_neural(m, te, held)
        done(mname, fit)
    os.remove(part)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/assist2009_raw.csv")
    ap.add_argument("--out", default="results")
    ap.add_argument("--seeds", type=int, default=3)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--settings", default="standard,new_topic")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    d = load_interactions(a.data)
    n_skills = int(d.skill.max())
    print(f"{len(d)} interactions, {d.user_id.nunique()} students, {n_skills} skills")
    # one file per (setting, seed) so an interrupted run resumes where it stopped
    runs_dir = os.path.join(a.out, "runs")
    os.makedirs(runs_dir, exist_ok=True)
    for setting in a.settings.split(","):
        for seed in range(a.seeds):
            f = os.path.join(runs_dir, f"{setting}_{seed}.json")
            if os.path.exists(f) and not f.endswith(".partial.json"):
                print(f"skip {setting} seed {seed} (done)")
                continue
            held = split_skills(d, seed=seed) if setting == "new_topic" else None
            res = run_setting(setting, d, n_skills, held, seed, a.out, a.epochs)
            json.dump(res, open(f, "w"), indent=1)
    all_res = {}
    for f in sorted(x for x in os.listdir(runs_dir) if not x.endswith(".partial.json")):
        setting = f.rsplit("_", 1)[0]
        all_res.setdefault(setting, []).append(json.load(open(os.path.join(runs_dir, f))))
    json.dump(all_res, open(os.path.join(a.out, "results.json"), "w"), indent=1)


if __name__ == "__main__":
    main()

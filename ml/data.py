"""Load ASSISTments 2009 skill-builder data and build student sequences.

Cleaning follows common KT practice:
  * drop rows with no skill id
  * drop the known duplicate rows of the 2009 release (same order_id + skill_id)
  * order each student's interactions by order_id
  * drop students with fewer than 3 interactions
"""
from __future__ import annotations

import numpy as np
import pandas as pd

MAX_LEN = 200  # long sequences are cut into windows of this length


BEHAVIOUR = ["hint", "retry", "rt"]  # per-interaction signals, used only for *past* interactions


def load_interactions(path: str, extra: bool = False) -> pd.DataFrame:
    cols = ["order_id", "user_id", "skill_id", "correct"]
    if extra:
        cols += ["hint_count", "attempt_count", "ms_first_response", "skill_name"]
    d = pd.read_csv(path, encoding="latin1", low_memory=False, usecols=cols)
    d = d.dropna(subset=["skill_id"])
    d["skill_id"] = d["skill_id"].astype(int)
    d = d.drop_duplicates(subset=["order_id", "skill_id"])
    d = d.sort_values(["user_id", "order_id"], kind="stable")
    counts = d.groupby("user_id").size()
    d = d[d.user_id.isin(counts[counts >= 3].index)]
    # dense skill index starting at 1 (0 = padding)
    skills = np.sort(d.skill_id.unique())
    d["skill"] = d.skill_id.map({s: i + 1 for i, s in enumerate(skills)})
    if extra:
        d["hint"] = (d.hint_count.fillna(0) > 0).astype(np.float32)
        d["retry"] = (d.attempt_count.fillna(1) > 1).astype(np.float32)
        # response time relative to the student's own past pace (causal running mean of log seconds)
        lt = np.log(d.ms_first_response.where(d.ms_first_response > 0).clip(upper=3.6e6) / 1000 + 1)
        d["_lt"] = lt
        prev_mean = d.groupby("user_id")["_lt"].transform(lambda x: x.expanding().mean().shift(1))
        d["rt"] = ((lt - prev_mean).fillna(0).clip(-3, 3) / 3).astype(np.float32)
        d = d.drop(columns=["_lt"])
    return d.reset_index(drop=True)


def skill_names(d: pd.DataFrame) -> dict:
    """Dense skill index -> its most common name."""
    return d.groupby("skill").skill_name.agg(lambda x: x.mode().iat[0] if len(x.mode()) else "").to_dict()


def to_sequences(d: pd.DataFrame, max_len: int = MAX_LEN, extra: bool = False):
    """Return a list of (user_id, skills[np.int64], correct[np.int64]) windows,
    plus behaviour[L,3] float32 as a 4th element when extra=True."""
    seqs = []
    for uid, g in d.groupby("user_id", sort=False):
        s = g.skill.to_numpy(np.int64)
        c = g.correct.to_numpy(np.int64)
        x = g[BEHAVIOUR].to_numpy(np.float32) if extra else None
        for start in range(0, len(s), max_len):
            if len(s[start:start + max_len]) >= 2:
                w = slice(start, start + max_len)
                seqs.append((uid, s[w], c[w]) + ((x[w],) if extra else ()))
    return seqs


def split_students(d: pd.DataFrame, test_frac=0.2, val_frac=0.1, seed=0):
    rng = np.random.default_rng(seed)
    users = d.user_id.unique()
    rng.shuffle(users)
    n_test, n_val = int(len(users) * test_frac), int(len(users) * val_frac)
    test, val, train = users[:n_test], users[n_test:n_test + n_val], users[n_test + n_val:]
    return (d[d.user_id.isin(train)], d[d.user_id.isin(val)], d[d.user_id.isin(test)])


def split_skills(d: pd.DataFrame, frac=0.2, seed=0):
    """Hold out a set of skills entirely (the "new topic" setting of the app).

    Training students see only the training skills; test students are disjoint
    and are evaluated only on predictions for held-out skills.
    """
    rng = np.random.default_rng(seed)
    skills = d.skill.unique()
    rng.shuffle(skills)
    held = set(skills[: int(len(skills) * frac)].tolist())
    return held


def pad_batch(seqs, max_len=MAX_LEN):
    n = len(seqs)
    S = np.zeros((n, max_len), np.int64)
    C = np.zeros((n, max_len), np.int64)
    M = np.zeros((n, max_len), bool)
    extra = len(seqs[0]) > 3
    X = np.zeros((n, max_len, len(BEHAVIOUR)), np.float32) if extra else None
    for i, row in enumerate(seqs):
        s, c = row[1], row[2]
        S[i, :len(s)], C[i, :len(c)], M[i, :len(s)] = s, c, True
        if extra:
            X[i, :len(s)] = row[3]
    return (S, C, M, X) if extra else (S, C, M)

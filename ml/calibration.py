"""Calibration of TopicTrace on held-out students (standard split, seed 0).

The app shows the predicted probability to students ("64% chance you get the next
one right"), so it matters that 64% really means 64%. This computes the expected
calibration error (ECE) and draws a reliability diagram.
"""
import json
import os

import matplotlib
import numpy as np
import torch

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from .data import load_interactions, split_students, to_sequences  # noqa: E402
from .models import TopicTrace  # noqa: E402
from .train import batches, eval_mask  # noqa: E402

d = load_interactions("data/assist2009_raw.csv")
_, _, te = split_students(d, seed=0)
te = to_sequences(te)
m = TopicTrace()
m.load_state_dict(torch.load("results/topictrace.pt", map_location="cpu"))
m.eval()
ys, ps = [], []
with torch.no_grad():
    for S, C, M in batches(te, 128, False):
        E = eval_mask(S, M)
        p = torch.sigmoid(m(*map(torch.from_numpy, (S, C, M)))).numpy()
        ys.append(C[E]); ps.append(p[E])
y, p = np.concatenate(ys), np.concatenate(ps)

edges = np.linspace(0, 1, 11)
idx = np.clip(np.digitize(p, edges) - 1, 0, 9)
bins = []
for b in range(10):
    k = idx == b
    if k.sum():
        bins.append({"lo": float(edges[b]), "hi": float(edges[b + 1]), "n": int(k.sum()),
                     "mean_pred": float(p[k].mean()), "frac_correct": float(y[k].mean())})
ece = sum(b["n"] * abs(b["mean_pred"] - b["frac_correct"]) for b in bins) / len(y)
json.dump({"ece": ece, "n": int(len(y)), "bins": bins}, open("results/calibration.json", "w"), indent=1)
print(f"ECE = {ece:.4f} over {len(y)} predictions")

BLUE, INK, MUTED, GRID = "#2f6fde", "#1f2933", "#616e7c", "#e4e7eb"
fig, ax = plt.subplots(figsize=(5.2, 5), dpi=150)
ax.plot([0, 1], [0, 1], color="#9aa5b1", lw=1.2, ls="--", zorder=1)
ax.text(0.62, 0.55, "perfect calibration", color=MUTED, fontsize=8, rotation=45)
mp = [b["mean_pred"] for b in bins]; fc = [b["frac_correct"] for b in bins]
ax.plot(mp, fc, color=BLUE, lw=2, zorder=2)
sizes = [20 + 180 * b["n"] / max(x["n"] for x in bins) for b in bins]
ax.scatter(mp, fc, s=sizes, color=BLUE, edgecolor="white", linewidth=2, zorder=3)
ax.set_xlim(0, 1); ax.set_ylim(0, 1)
ax.set_xlabel("Predicted probability of a correct answer", color=INK, fontsize=9)
ax.set_ylabel("Observed fraction correct", color=INK, fontsize=9)
ax.set_title(f"TopicTrace calibration on held-out students\nECE = {ece:.3f} · marker area ∝ predictions in bin",
             color=INK, fontsize=10, loc="left")
ax.grid(color=GRID, lw=0.8); ax.set_axisbelow(True)
for s in ax.spines.values():
    s.set_color(GRID)
ax.tick_params(colors=MUTED, labelsize=8)
fig.tight_layout()
os.makedirs("docs", exist_ok=True)
fig.savefig("docs/calibration.png")

"""Summarise results/experiments.json (TopicTrace ablations) and add the served model to summary.json.

Prints a Markdown table: mean ± std AUC over seeds for each (setting, variant).
"""
import json
from collections import defaultdict

import numpy as np

NAMES = {"base": "TopicTrace v1 (relations only)", "behav": "+ behaviour (hints, retries, pace)",
         "related": "+ topic similarity (name embeddings)", "both": "+ behaviour + similarity",
         "behav_d96": "v2: + behaviour, d=96", "behav_d128": "+ behaviour, d=128"}

res = json.load(open("results/experiments.json"))
groups = defaultdict(list)
for key, r in res.items():
    setting, seed, var = key.split("|")
    groups[(setting, var)].append((int(seed), r))

rows = []
for (setting, var), runs in sorted(groups.items()):
    a = np.array([r["auc"] for _, r in runs])
    rows.append({"setting": setting, "variant": var, "auc": float(a.mean()), "auc_std": float(a.std()),
                 "acc": float(np.mean([r["acc"] for _, r in runs])), "seeds": sorted(s for s, _ in runs)})
json.dump(rows, open("results/experiments_summary.json", "w"), indent=1)

print("| Setting | Variant | Epochs | Seeds | AUC |\n|---|---|---|---|---|")
for r in rows:
    var, _, tag = r["variant"].partition("@")
    print(f"| {r['setting']} | {NAMES.get(var, var)} | {60 if tag == 'e60' else 30} | {len(r['seeds'])} | "
          f"{r['auc']:.3f}" + (f" ± {r['auc_std']:.3f}" if len(r["seeds"]) > 1 else "") + " |")

# add the served model (3 seeds, 60 epochs) to the main results table
summary = json.load(open("results/summary.json"))
for setting in ("new_topic", "standard"):
    v2 = next((r for r in rows if r["setting"] == setting and r["variant"] == "behav_d96@e60" and len(r["seeds"]) == 3), None)
    if not v2:
        continue
    table = [r for r in summary[setting] if not r["model"].startswith("TopicTrace v2")]
    for r in table:
        if r["model"] == "TopicTrace (ours)":
            r["model"] = "TopicTrace v1"
    table.append({"model": "TopicTrace v2 (ours)", "auc": v2["auc"], "auc_std": v2["auc_std"], "acc": v2["acc"],
                  "runs": 3, "uses_skill_ids": False})
    summary[setting] = table
json.dump(summary, open("results/summary.json", "w"), indent=1)

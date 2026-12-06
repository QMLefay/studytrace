"""results/results.json -> results/summary.json + a Markdown table for the README."""
import json
import sys

import numpy as np

src = sys.argv[1] if len(sys.argv) > 1 else "results/results.json"
res = json.load(open(src))
summary = {}
md = []
for setting, runs in res.items():
    models = list(runs[0].keys())
    rows = []
    for m in models:
        aucs = [r[m]["auc"] for r in runs if m in r]
        accs = [r[m]["acc"] for r in runs if m in r]
        rows.append({"model": m, "auc": float(np.mean(aucs)), "auc_std": float(np.std(aucs)),
                     "acc": float(np.mean(accs)), "runs": len(aucs),
                     "uses_skill_ids": m not in ("ID-free logistic regression", "TopicTrace (ours)")})
    summary[setting] = rows
    md.append(f"\n**{setting}** ({len(runs)} seeds)\n\n| Model | Uses topic IDs | AUC | Accuracy |\n|---|---|---|---|")
    best = max(r["auc"] for r in rows)
    for r in rows:
        auc = f"{r['auc']:.3f} ± {r['auc_std']:.3f}"
        md.append(f"| {r['model']} | {'yes' if r['uses_skill_ids'] else 'no'} | {'**' + auc + '**' if r['auc'] == best else auc} | {r['acc']:.3f} |")
json.dump(summary, open("results/summary.json", "w"), indent=1)
print("\n".join(md))

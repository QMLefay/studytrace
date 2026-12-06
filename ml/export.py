"""Export TopicTrace weights (PyTorch) to a NumPy .npz for serving.

Accepts a plain state dict (original model, 4 heads) or {"config", "state"} from ml/experiment.py.
"""
import sys

import numpy as np
import torch

src = sys.argv[1] if len(sys.argv) > 1 else "results/topictrace.pt"
dst = sys.argv[2] if len(sys.argv) > 2 else "results/topictrace.npz"
ck = torch.load(src, map_location="cpu")
cfg, sd = (ck["config"], ck["state"]) if "state" in ck else ({}, ck)
assert not cfg.get("related"), "the NumPy port supports behaviour features, not topic similarity"
np.savez(dst, heads=np.array(cfg.get("heads", 4)), **{k: v.numpy() for k, v in sd.items()})
print("wrote", dst, cfg, list(sd.keys()))

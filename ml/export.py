"""Export TopicTrace weights (PyTorch state dict) to a NumPy .npz for serving."""
import sys

import numpy as np
import torch

src = sys.argv[1] if len(sys.argv) > 1 else "results/topictrace.pt"
dst = sys.argv[2] if len(sys.argv) > 2 else "results/topictrace.npz"
sd = torch.load(src, map_location="cpu")
np.savez(dst, heads=np.array(4), **{k: v.numpy() for k, v in sd.items()})
print("wrote", dst, list(sd.keys()))

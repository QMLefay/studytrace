import os

import numpy as np
import pytest
import torch

from backend.topictrace_np import TopicTraceNP
from ml.models import TopicTrace

W = "results/topictrace.pt"


@pytest.mark.skipif(not os.path.exists(W), reason="no trained weights")
def test_numpy_matches_torch(tmp_path):
    m = TopicTrace()
    m.load_state_dict(torch.load(W, map_location="cpu"))
    m.eval()
    np.savez(tmp_path / "w.npz", heads=np.array(4), **{k: v.numpy() for k, v in m.state_dict().items()})
    g = torch.Generator().manual_seed(1)
    S = torch.randint(1, 6, (3, 40), generator=g)
    C = torch.randint(0, 2, (3, 40), generator=g)
    M = torch.ones(3, 40, dtype=torch.bool)
    M[2, 30:] = False
    with torch.no_grad():
        ref = m(S, C, M)
    out, _ = TopicTraceNP(str(tmp_path / "w.npz")).forward(S.numpy(), C.numpy(), M.numpy())
    assert np.allclose(ref.numpy()[M.numpy()], out[M.numpy()], atol=1e-4)

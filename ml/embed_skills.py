"""Embed ASSISTments skill names with Gemini (gemini-embedding-001, 256 dims).

Topic similarity is ID-free: it comes from the meaning of the topic's name, which the
app also has for every topic a student uploads.
Output: results/skill_embeddings.npz with names[] and emb[N,256] (unit-normalised).
"""
import os
import sys

import time

import httpx
import numpy as np
import pandas as pd

MODEL = "gemini-embedding-001"
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:batchEmbedContents"


def embed(texts, key, dim=256):
    out = []
    for i in range(0, len(texts), 20):
        for wait in (0, 15, 30, 60, 60):  # free tier: a few requests per minute
            time.sleep(wait)
            r = httpx.post(URL, headers={"x-goog-api-key": key}, timeout=120, json={"requests": [
                {"model": f"models/{MODEL}", "content": {"parts": [{"text": t}]}, "outputDimensionality": dim,
                 "taskType": "SEMANTIC_SIMILARITY"} for t in texts[i:i + 20]]})
            if r.status_code != 429:
                break
        r.raise_for_status()
        out += [e["values"] for e in r.json()["embeddings"]]
    e = np.array(out, np.float32)
    return e / np.linalg.norm(e, axis=1, keepdims=True)


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "data/assist2009_raw.csv"
    d = pd.read_csv(path, encoding="latin1", low_memory=False, usecols=["skill_name"])
    names = sorted(d.skill_name.dropna().astype(str).unique())
    emb = embed(names, os.environ["GEMINI_API_KEY"])
    np.savez("results/skill_embeddings.npz", names=np.array(names), emb=emb)
    print(len(names), "skills embedded")

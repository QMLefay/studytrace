"""Turn uploaded lecture material (PDF, PPTX, TXT/MD) into plain text."""
from __future__ import annotations

import io

from pypdf import PdfReader
from pptx import Presentation

MAX_CHARS = 120_000  # keeps one request well inside the LLM context and free quota


def extract_text(filename: str, data: bytes) -> str:
    name = filename.lower()
    if name.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(data))
        parts = [f"[page {i + 1}]\n{p.extract_text() or ''}" for i, p in enumerate(reader.pages)]
    elif name.endswith(".pptx"):
        prs = Presentation(io.BytesIO(data))
        parts = []
        for i, slide in enumerate(prs.slides):
            texts = [sh.text_frame.text for sh in slide.shapes if sh.has_text_frame]
            if slide.has_notes_slide:
                texts.append(slide.notes_slide.notes_text_frame.text)
            parts.append(f"[slide {i + 1}]\n" + "\n".join(t for t in texts if t.strip()))
    elif name.endswith((".txt", ".md")):
        parts = [data.decode("utf-8", errors="ignore")]
    else:
        raise ValueError("Unsupported file type. Upload a PDF, PPTX, TXT or MD file.")
    text = "\n\n".join(parts).strip()
    if len(text) < 200:
        raise ValueError("Couldn't find enough text in that file. Scanned PDFs without a text layer aren't supported yet.")
    return text[:MAX_CHARS]

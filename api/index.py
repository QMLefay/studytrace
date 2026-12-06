# Vercel serverless entry point: every /api/* request is routed here (see vercel.json).
from backend.main import app  # noqa: F401

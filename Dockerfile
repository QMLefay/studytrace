# Hugging Face Spaces (Docker SDK) image: builds the React app, serves it plus the API on port 7860.
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r requirements.txt
COPY ml/ ml/
COPY backend/ backend/
COPY results/ results/
COPY --from=web /web/dist frontend/dist
RUN useradd -m app && chown -R app /app
USER app
EXPOSE 7860
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "7860"]

# StudyTrace 📚

**Upload your lecture notes. Get flashcards, quizzes and an exam plan that adapts to what you actually know.**

🔗 **Live app: [studytrace-gamma.vercel.app](https://studytrace-gamma.vercel.app)** · Free, no sign-up, and your progress stays in your browser.

StudyTrace is more than an LLM wrapper. The LLM only writes the study material. Deciding *what you know* and *what to study next* is done by **TopicTrace**, a knowledge-tracing model trained here on 337k real student answers. A spaced-repetition scheduler then plans every review backward from your exam date.

![Landing page](docs/landing.png)

| Mastery map and exam plan | Quiz with explanations |
|---|---|
| ![Course dashboard](docs/mastery_after_session.png) | ![Quiz](docs/quiz.png) |

## What it does

1. **Upload** a PDF, PPTX, TXT or Markdown file, set your exam date, and pick the exam format: multiple choice, short answer, long answer, or any combination.
2. **Gemini** splits the material into topics with prerequisites, flashcards and questions in those formats, constrained to a JSON schema. Flashcards are tuned to the format too: traps between similar terms for MCQ, exact definitions for short answers, structure and links between ideas for long answers.
3. **Study.** Sessions mix question types to match the exam. Written answers are marked against an examiner-style list of key points (AI marking, with a keyword fallback, and the student can adjust the ticks); 60% of the points counts as correct. If one format lags behind the others, sessions add extra practice in it. Every answer goes to TopicTrace, which predicts the probability that you'll answer the next question on each topic correctly.
4. **Mastery map.** A prerequisite graph is coloured solid / shaky / weak, so you can see where the gaps are.
5. **Exam-date plan.** Each day's session goes to the topics where a review today raises your *exam-day* recall the most.

### More features

- **Mock exams.** A timed paper in the exam's format and length, with questions spread across topics by exam weight. It is marked only at hand-in, then shows a grade, the topics to fix first, and a full review.
- **Photos and scanned notes.** Image-only PDF pages are rendered in the browser and sent, with photos of handwritten notes or whiteboards, to Gemini vision for transcription a few pages at a time.
- **Explain my mistake.** After a wrong answer, the most relevant passages of the student's own notes are retrieved in the browser (idf-weighted keyword overlap), and Gemini explains the answer from them, names the misconception, gives a memory hook and quotes the notes. A quote is shown only if it really appears in the notes.
- **Installable and offline.** A web app manifest and service worker let students install StudyTrace and practise flashcards and multiple choice offline. The last mastery estimate is cached per course.

## The ML part

### Problem: classic knowledge tracing can't handle new topics

DKT ([Piech et al., 2015](https://arxiv.org/abs/1506.05908)) and SAKT ([Pandey & Karypis, 2019](https://arxiv.org/abs/1907.06837)) learn an embedding per skill ID. In this app, every uploaded course is made of topics the model has **never seen**, so those embeddings don't exist.

### TopicTrace: skill-agnostic attentive knowledge tracing

TopicTrace never sees a topic ID. To predict an answer on topic *j*, each past answer *i* is described only by its **relation** to *j*:

* was answer *i* correct?
* was it on the **same topic** as *j*?
* how long ago was it (log-bucketed distance)?

Attention keys and values are learned embeddings of these 36 relation types. Queries come from ID-free features of the target (attempts and accuracy on the same topic, overall and recent accuracy, outcome of the last same-topic attempt, gap since it). Because relation-type embeddings are shared, attention is computed as O(L²) scalar look-ups rather than O(L²·d) tensors. The model has ~20k parameters, so it trains in minutes on a CPU and serves predictions in milliseconds.

The attention weights are also used for explanations: the app can point to the past answers that most influenced each prediction.

### Evaluation

Data: [ASSISTments 2009–2010 skill builder](https://sites.google.com/site/assistmentsdata/home/2009-2010-assistment-data). Rows without a skill and the known duplicate rows were removed, leaving 337,559 interactions from 3,884 students on 123 skills. Students are split 70/10/20 into train/validation/test. Every model is scored on the same positions (every answer after a student's first), with early stopping on validation AUC.

Two settings:

* **Standard:** test students are new, but all skills appear in training. This is the usual KT benchmark.
* **New topic:** 20% of skills are removed from training entirely, and test predictions are scored **only on those unseen skills**. This is the situation the app is actually in.

#### Results (AUC on held-out students, mean ± std over 3 seeds)

**New topic: skills never seen in training.** This is the setting the app is in.

| Model | Uses topic IDs | AUC | Accuracy |
|---|---|---|---|
| Per-skill mean | yes | 0.500 ± 0.000 | 0.661 |
| PFA (logistic regression) | yes | 0.500 ± 0.000 | 0.661 |
| ID-free logistic regression | no | 0.721 ± 0.007 | 0.718 |
| DKT | yes | 0.545 ± 0.032 | 0.542 |
| SAKT | yes | 0.558 ± 0.031 | 0.606 |
| TopicTrace v1 | no | 0.768 ± 0.017 | 0.751 |
| TopicTrace v2 (ours, served) | no | **0.772 ± 0.018** | 0.753 |

**Standard: new students, all skills seen in training.**

| Model | Uses topic IDs | AUC | Accuracy |
|---|---|---|---|
| Per-skill mean | yes | 0.618 ± 0.002 | 0.664 |
| PFA (logistic regression) | yes | 0.715 ± 0.004 | 0.708 |
| ID-free logistic regression | no | 0.721 ± 0.004 | 0.717 |
| DKT | yes | **0.823 ± 0.002** | 0.773 |
| SAKT | yes | 0.753 ± 0.006 | 0.732 |
| TopicTrace v1 | no | 0.778 ± 0.002 | 0.757 |
| TopicTrace v2 (ours, served) | no | 0.785 ± 0.002 | 0.761 |

**What this shows**

* On **unseen topics**, models that rely on topic IDs collapse. PFA and per-skill means fall to random (0.50), and DKT and SAKT reach only 0.55–0.56. **TopicTrace keeps 0.77 AUC, about 99% of its standard-setting score**, and beats the ID-free logistic regression by 0.05. So the attention over answer relations adds real signal beyond hand-made features.
* On **seen topics**, DKT is still best (0.82). It can learn skill-specific difficulty and cross-skill correlations that an ID-free model can't, by design. TopicTrace gives up 0.045 AUC there to gain 0.22 AUC on new topics, which is the right trade for an app where every course is new. It also beats SAKT and PFA even in the standard setting.
* The app serves TopicTrace v2 from the standard split (seed 0).

### TopicTrace v2: what helped and what didn't

v2 adds **behaviour signals** from each past answer: whether the student asked for help first, needed a retry, and how fast they answered relative to their own usual pace (log time minus the running mean of their earlier answers). They enter attention both as extra key terms and as extra values, plus four query features, and use only *past* answers, so nothing leaks from the answer being predicted. The app records the same signals: time to reveal, pick or check, and "show me" on written questions.

Ablations, AUC (3 seeds where shown with ±; v1 and v2 compared with the same 60-epoch budget):

| Variant | New topic | Standard |
|---|---|---|
| v1: relations only | 0.769 ± 0.017 | 0.780 ± 0.002 |
| **v2: + behaviour, d=96** | **0.772 ± 0.018** (better on all 3 seeds) | **0.785 ± 0.002** |
| + topic similarity from Gemini name embeddings (1 seed) | 0.773 vs 0.787 for v1 on that seed | – |

* Behaviour signals help in both settings and on every seed, and calibration improves (ECE 0.011 → 0.006).
* **Topic similarity was a negative result.** Marking past answers on semantically close topics (cosine ≥ 0.88 between `gemini-embedding-001` vectors of skill names) raised validation AUC but *lowered* AUC on held-out topics: the model learned which training topics relate, and that didn't transfer. It is in `ml/experiment.py` but not used.

Reproduce: `python -m ml.embed_skills` (only for the similarity ablation), `python -m ml.experiment --variants base,behav_d96 --epochs 60 --tag e60 --seeds 0,1,2`, then `python ml/summarize_experiments.py` and `python ml/export.py results/topictrace_behav_d96.pt`.

### Calibration

The app shows students the predicted probability directly ("64% chance you get the next one right"), so the numbers have to mean what they say. On 67k held-out predictions, TopicTrace has an **expected calibration error of 0.011**. When it says 70%, students get about 70% right. v2 lowers this to **0.006**.

<img src="docs/calibration.png" width="420" alt="Reliability diagram: TopicTrace predictions lie close to the diagonal">

Reproduce with `python -m ml.calibration`.

### Spaced repetition backward from the exam date

Each topic has a memory stability *S* (in days), replayed from its review history in the style of FSRS / Ebbinghaus. Recall decays as `exp(-Δt / S)`. A successful review at low recall grows *S* the most, and a failure shrinks it. Predicted exam-day recall is `p_TopicTrace × exp(-days_until_exam / S)`. The planner:

* introduces new topics in prerequisite order across the first 60% of the time left,
* caps review intervals at half the remaining days, so the last review lands before the exam,
* fills each day's slots with the topics whose exam-day recall gains most from a review today,
* and on the day before the exam schedules a final pass over everything.

## Privacy, security and data safety

There are no accounts and no server database. Courses and answers live only in the student's browser, so the browser has to keep them safe.

* **Durable storage.** IndexedDB is the primary store, with a localStorage mirror; on load the newer copy wins, so one failed write never loses data. The app asks the browser for persistent storage (`navigator.storage.persist()`) so data isn't evicted under storage pressure. Edits are flushed when the tab is hidden or closed.
* **Automatic snapshots.** A snapshot is taken every 10 minutes of study, and before any delete or restore. The last 20 are kept and can be restored from Settings.
* **Multi-tab safety.** A `BroadcastChannel` reloads other open tabs after a save, so a stale tab can't overwrite newer progress.
* **Encrypted backups.** Export uses AES-256-GCM through the Web Crypto API, with a key derived from the student's passphrase by PBKDF2-SHA-256 (600,000 iterations, random salt and IV). GCM authenticates the file, so a wrong passphrase or a tampered backup is rejected rather than half-imported.
* **Secrets at rest.** An optional personal Gemini key is encrypted with a non-extractable AES-GCM device key held in IndexedDB. It never sits in storage as plain text, and it is never copied into snapshots or backups.
* **Minimal data to the server.** PDFs and slides are parsed in the browser. Only the extracted text is sent to generate questions, and the server doesn't store it. Mastery requests carry only topic names and right/wrong outcomes.
* **HTTP hardening.** A strict Content-Security-Policy (same-origin scripts only, no framing), HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and COOP headers are set both on Vercel and in the FastAPI app. API inputs have length limits, and requests that use the shared key are rate-limited per IP.

## Architecture

```
Browser: React + Vite, pdf.js / JSZip text extraction, progress in localStorage
   │  text                         │  answer history
   ▼                               ▼
FastAPI on Vercel serverless (free Hobby tier)
   ├─► Gemini (JSON schema) → topics, prerequisites, flashcards, quiz
   ├─► TopicTrace v2 (NumPy port of the PyTorch model, ~38k params) → mastery per topic
   └─► Scheduler → day-by-day plan until the exam
```

The model is trained in PyTorch, then exported to a `.npz` and served by a dependency-light NumPy implementation. A parity test checks it against PyTorch. This keeps the serverless bundle small, so it runs on free hosting. GitHub Actions runs the tests and the frontend build on every push. A `Dockerfile` is included for self-hosting.

## Run it yourself

```bash
# 1. train (about 1 hour on a laptop CPU for all models and seeds)
pip install -r requirements-train.txt
mkdir -p data && curl -L -o data/assist2009_raw.csv <ASSISTments 2009 skill_builder_data.csv URL>
python -m ml.train --data data/assist2009_raw.csv --out results
python -m ml.summarize

# 2. run the app
python -m ml.export            # results/topictrace.pt -> results/topictrace.npz
cd frontend && npm install && npx vite build && cd ..
GEMINI_API_KEY=... uvicorn backend.main:app --port 7860
```

Or with Docker: `docker build -t studytrace . && docker run -p 7860:7860 -e GEMINI_API_KEY=... studytrace`

## Repository layout

| Path | What's in it |
|---|---|
| `ml/data.py` | ASSISTments loading, cleaning, student and skill splits |
| `ml/models.py` | DKT, SAKT and TopicTrace |
| `ml/train.py` | Baselines (per-skill mean, PFA, ID-free LR), training, both evaluation settings |
| `ml/export.py` | Export trained weights for serving |
| `backend/` | FastAPI app: Gemini generation, NumPy TopicTrace inference, scheduler |
| `api/index.py`, `vercel.json` | Vercel serverless deployment |
| `frontend/` | React app: upload, study sessions, mastery map, plan |
| `results/` | Metrics and the trained TopicTrace weights served by the app |

## Limitations

* ASSISTments is middle-school maths, and university lecture topics are a domain shift. The new-topic benchmark tests transfer across skills, not across subjects.
* The 2009 dataset has no timestamps, so the model learns from answer order. Time-based forgetting is handled by the scheduler's stability model, which uses standard FSRS-style dynamics rather than being fitted to this data.
* Flashcard self-grades ("I knew it") are noisier than quiz answers but are counted the same.

## License

MIT

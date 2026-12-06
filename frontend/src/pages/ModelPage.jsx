import { useEffect, useState } from 'react'
import { getModelCard } from '../api.js'

const TITLES = {
  standard: 'Standard benchmark: new students, known topics',
  new_topic: 'New-topic benchmark: topics never seen in training (what happens in this app)',
}

export default function ModelPage() {
  const [card, setCard] = useState(null)
  useEffect(() => { getModelCard().then(setCard).catch(() => setCard({})) }, [])
  return (
    <div className="prose">
      <h1>How StudyTrace works</h1>
      <p>
        Most AI study tools stop at generating flashcards. StudyTrace also <b>models what you know</b>. It uses a
        knowledge-tracing model that we trained on more than 300,000 real student answers from the public{' '}
        <a href="https://sites.google.com/site/assistmentsdata/home/2009-2010-assistment-data" target="_blank" rel="noreferrer">ASSISTments 2009</a>{' '}
        dataset. After every answer it predicts how likely you are to get the next question on each topic right.
      </p>

      <h2>1. Notes become a course</h2>
      <p>Your PDF or slides are turned into text. Gemini then splits them into topics with prerequisites, flashcards and multiple-choice questions, using a strict JSON schema.</p>

      <h2>2. TopicTrace, a knowledge-tracing model that works on any topic</h2>
      <p>
        Classic models like DKT and SAKT learn an embedding for each skill ID in their training data. That's a
        problem here, because every course a student uploads is new. TopicTrace never sees a topic ID. For each
        past answer it only knows whether that answer was right, whether it was on the <i>same topic</i> as the
        question being predicted, and how long ago it happened. Attention over those relations, combined with
        practice-count features, gives the prediction. So it transfers to topics it has never seen.
      </p>

      <h2>3. A schedule that works backward from your exam</h2>
      <p>
        Each topic also has a memory stability, which grows after successful reviews and shrinks after mistakes,
        following a forgetting curve. Predicted exam-day recall is the model's estimate × how much of that you'll
        have forgotten by the exam. Each day, review slots go to the topics where a review raises exam-day recall
        the most. New topics are introduced in prerequisite order, and everything shaky gets a final pass the day
        before the exam.
      </p>

      <h2>Evaluation</h2>
      <p className="muted small">AUC on held-out students (higher is better; 0.5 is random). Mean ± std over seeds.</p>
      {card && Object.keys(card).length === 0 && <p className="muted">Results are being computed.</p>}
      {card && Object.entries(card).map(([setting, rows]) => (
        <div key={setting}>
          <h3>{TITLES[setting] || setting}</h3>
          <table className="results">
            <thead><tr><th>Model</th><th>Uses topic IDs</th><th>AUC</th><th>Accuracy</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.model} className={r.model.includes('ours') ? 'ours' : ''}>
                  <td>{r.model}</td><td>{r.uses_skill_ids ? 'yes' : 'no'}</td>
                  <td>{r.auc.toFixed(3)} <span className="muted small">± {r.auc_std.toFixed(3)}</span></td>
                  <td>{r.acc.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

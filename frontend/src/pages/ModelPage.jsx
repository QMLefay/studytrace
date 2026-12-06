import { useEffect, useState } from 'react'
import { getModelCard } from '../api.js'

const TITLES = {
  new_topic: ['Unseen topics', 'Skills held out of training entirely. This is the situation in the app, where every course is new.'],
  standard: ['Seen topics', 'New students, but every skill appeared in training. This is the standard knowledge-tracing benchmark.'],
}

export default function ModelPage() {
  const [card, setCard] = useState(null)
  useEffect(() => { getModelCard().then(setCard).catch(() => setCard({})) }, [])
  const settings = card ? ['new_topic', 'standard'].filter(k => card[k]) : []

  return (
    <article className="prose">
      <div className="eyebrow">Model &amp; evaluation</div>
      <h1 style={{ marginTop: 8 }}>How StudyTrace works</h1>
      <p>
        A language model writes the study material. A separate model, <b>TopicTrace</b>, decides what you know and
        what to study next. It was trained on 337,559 answers from 3,884 students in the public{' '}
        <a href="https://sites.google.com/site/assistmentsdata/home/2009-2010-assistment-data" target="_blank" rel="noreferrer">ASSISTments 2009</a>{' '}
        dataset.
      </p>

      <h2>1. Notes become a course</h2>
      <p>Your PDF or slides are converted to text in your browser. Gemini then splits the text into topics with prerequisites, flashcards and questions in your exam's format (multiple choice, short or long answer), rates each topic's size and exam weight, constrained to a strict JSON schema and validated before it reaches you.</p>

      <h2>2. Knowledge tracing that works on any topic</h2>
      <p>
        Classic models such as DKT and SAKT learn an embedding for each skill in their training data, so they have
        nothing to go on for a topic they've never seen. TopicTrace never sees a topic's identity. For each earlier
        answer it only knows three things: whether it was correct, whether it was on the <i>same topic</i> as the
        question being predicted, and how long ago it was. Version 2 also uses how each answer went: whether
        you asked to see the answer first, and how quickly you answered compared with your own usual pace.
        Attention over those relations, combined with practice-count features, produces the prediction.
      </p>

      <h2>3. A plan that works back from your exam</h2>
      <p>
        Each topic also has a memory stability that grows after successful reviews and shrinks after mistakes,
        following a forgetting curve. Predicted exam-day recall combines the model's estimate with how much will be
        forgotten by then. Each day's slots go to the topics where a review raises that number most. New topics are
        introduced in prerequisite order, and everything gets a final pass the day before the exam.
      </p>

      <h2>Evaluation</h2>
      <p>AUC on held-out students: the probability that the model ranks a correct answer above an incorrect one. 0.5 is random. Mean ± standard deviation over 3 random seeds.</p>
      {card && settings.length === 0 && <p className="muted">Results unavailable.</p>}
      {settings.map(k => (
        <div key={k} className="card card-pad results">
          <h3>{TITLES[k][0]}</h3>
          <p className="hint" style={{ margin: '4px 0 14px' }}>{TITLES[k][1]}</p>
          <table>
            <thead><tr><th>Model</th><th className="col-opt">Topic IDs</th><th style={{ textAlign: 'right' }}>AUC</th><th className="col-opt" style={{ textAlign: 'right' }}>Accuracy</th></tr></thead>
            <tbody>
              {card[k].map(r => (
                <tr key={r.model} className={r.model.includes('ours') ? 'ours' : ''}>
                  <td>{r.model}</td>
                  <td className="muted col-opt">{r.uses_skill_ids ? 'Required' : 'Not used'}</td>
                  <td className="num" style={{ textAlign: 'right' }}>{r.auc.toFixed(3)} <span className="hint nowrap-sm">± {r.auc_std.toFixed(3)}</span></td>
                  <td className="num col-opt" style={{ textAlign: 'right' }}>{r.acc.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <p>
        On unseen topics TopicTrace keeps 0.77 AUC, while ID-based models fall to 0.50–0.56. On seen topics DKT is
        stronger (0.82), because it can learn topic-specific difficulty. That's a trade-off we accept, since every
        course in the app is new. Predictions are well calibrated (expected calibration error 0.011), so when the app
        shows 70%, students get about 70% right.
      </p>
      <p><a href="https://github.com/QMLefay/studytrace" target="_blank" rel="noreferrer">Code, data pipeline and full results on GitHub</a>.</p>
    </article>
  )
}

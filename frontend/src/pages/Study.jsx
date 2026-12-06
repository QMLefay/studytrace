import { useMemo, useState } from 'react'
import { go } from '../App.jsx'

const shuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(p => p[1])

// Pick items for each topic, least-recently-seen first: flashcards to recall, then quiz questions to check.
function buildSession(course, names) {
  const lastSeen = {}
  course.history.forEach((h, i) => { if (h.item) lastSeen[h.item] = i })
  const items = []
  for (const name of names) {
    const t = course.topics.find(x => x.name === name)
    if (!t) continue
    const pick = (list, kind, n) => list
      .map((x, i) => ({ ...x, kind, topic: name, item: `${name}::${kind}::${i}` }))
      .sort((a, b) => (lastSeen[a.item] ?? -1) - (lastSeen[b.item] ?? -1))
      .slice(0, n)
    items.push(...pick(t.flashcards || [], 'card', 3), ...pick(t.quiz || [], 'quiz', 3))
  }
  // interleave topics, keeping cards before quiz questions within each topic
  return shuffle(items).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'card' ? -1 : 1))
}

export default function Study({ course, store, topics }) {
  const names = (topics || '').split('|').filter(Boolean)
  const items = useMemo(() => buildSession(course, names), [course.id, topics])
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [choice, setChoice] = useState(null)
  const [score, setScore] = useState({ right: 0, total: 0 })

  const record = correct => {
    const it = items[i]
    store.updateCourse(course.id, c => ({
      ...c,
      history: [...c.history, { topic: it.topic, correct, t: new Date().toISOString(), kind: it.kind, item: it.item }],
    }))
    setScore(s => ({ right: s.right + (correct ? 1 : 0), total: s.total + 1 }))
  }
  const next = () => { setI(i + 1); setFlipped(false); setChoice(null) }

  if (!items.length) return <p>No questions for these topics. <a href={`#/course/${course.id}`}>Back</a></p>

  if (i >= items.length) {
    return (
      <div className="card center">
        <h1>Session done 🎉</h1>
        <p className="lead">You got {score.right} of {score.total} right.</p>
        <p className="muted">The model has updated your mastery estimates and your plan.</p>
        <button className="primary big" onClick={() => go(`/course/${course.id}`)}>See updated mastery map</button>
      </div>
    )
  }

  const it = items[i]
  return (
    <div className="study">
      <div className="progress"><div style={{ width: `${(i / items.length) * 100}%` }} /></div>
      <p className="muted small">{it.topic} · {it.kind === 'card' ? 'Flashcard' : `Quiz · ${it.difficulty}`} · {i + 1} of {items.length}</p>

      {it.kind === 'card' ? (
        <div className="card flash" onClick={() => setFlipped(true)}>
          <p className="q">{it.front}</p>
          {flipped ? <p className="a">{it.back}</p> : <p className="muted small">Try to recall the answer, then tap to reveal it.</p>}
          {flipped && (
            <div className="row center-row" onClick={e => e.stopPropagation()}>
              <button className="bad" onClick={() => { record(false); next() }}>I didn't know it</button>
              <button className="good" onClick={() => { record(true); next() }}>I knew it</button>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          <p className="q">{it.question}</p>
          <div className="options">
            {it.options.map((o, k) => {
              const cls = choice === null ? '' : k === it.answer_index ? 'right' : k === choice ? 'wrong' : 'dim'
              return (
                <button key={k} className={`option ${cls}`} disabled={choice !== null}
                  onClick={() => { setChoice(k); record(k === it.answer_index) }}>{o}</button>
              )
            })}
          </div>
          {choice !== null && (
            <>
              <p className={choice === it.answer_index ? 'good-text' : 'bad-text'}>
                {choice === it.answer_index ? 'Correct.' : 'Not quite.'} {it.explanation}
              </p>
              <button className="primary" onClick={next}>Next</button>
            </>
          )}
        </div>
      )}
      <button className="link" onClick={() => go(`/course/${course.id}`)}>End session</button>
    </div>
  )
}

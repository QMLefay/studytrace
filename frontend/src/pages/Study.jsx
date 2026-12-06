import { useEffect, useMemo, useState } from 'react'
import { go } from '../App.jsx'
import Icon from '../components/Icon.jsx'

const shuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(p => p[1])
const LETTERS = 'ABCDEF'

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
  return shuffle(items).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'card' ? -1 : 1))
}

export default function Study({ course, store, topics }) {
  const names = (topics || '').split('|').filter(Boolean)
  const items = useMemo(() => buildSession(course, names), [course.id, topics])
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [choice, setChoice] = useState(null)
  const [score, setScore] = useState({ right: 0, total: 0 })
  const it = items[i]
  const done = i >= items.length

  const record = correct => {
    store.updateCourse(course.id, c => ({
      ...c,
      history: [...c.history, { topic: it.topic, correct, t: new Date().toISOString(), kind: it.kind, item: it.item }],
    }))
    setScore(s => ({ right: s.right + (correct ? 1 : 0), total: s.total + 1 }))
  }
  const next = () => { setI(n => n + 1); setFlipped(false); setChoice(null) }
  const grade = ok => { record(ok); next() }
  const answer = k => { if (choice === null && k < it.options.length) { setChoice(k); record(k === it.answer_index) } }

  useEffect(() => {
    if (done) return
    const onKey = e => {
      if (e.target.tagName === 'INPUT' || e.metaKey || e.ctrlKey) return
      const k = e.key.toLowerCase()
      if (it.kind === 'card') {
        if (!flipped && (k === ' ' || k === 'enter')) { e.preventDefault(); setFlipped(true) }
        else if (flipped && k === '1') grade(false)
        else if (flipped && k === '2') grade(true)
      } else {
        const idx = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'abcd'.indexOf(k)
        if (choice === null && idx >= 0) answer(idx)
        else if (choice !== null && (k === 'enter' || k === ' ')) { e.preventDefault(); next() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!items.length) return <div className="card card-pad">No questions for these topics. <a href={`#/course/${course.id}`}>Back to course</a></div>

  if (done) {
    const pct = score.total ? Math.round((score.right / score.total) * 100) : 0
    return (
      <div className="study">
        <div className="card done-card">
          <div className="eyebrow">Session complete</div>
          <div className="done-score">{score.right}/{score.total}</div>
          <p className="muted">{pct}% correct across {names.length} topic{names.length === 1 ? '' : 's'}. Your mastery estimates and plan have been updated.</p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 24 }}>
            <button className="btn btn-primary btn-lg" onClick={() => go(`/course/${course.id}`)}>See updated mastery <Icon name="arrowRight" size={16} /></button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="study">
      <div className="study-top">
        <button className="btn btn-ghost btn-sm" onClick={() => go(`/course/${course.id}`)} aria-label="End session"><Icon name="x" size={16} /></button>
        <div className="study-progress"><div style={{ width: `${(i / items.length) * 100}%` }} /></div>
        <span className="study-count">{i + 1} / {items.length}</span>
      </div>

      <div className="card q-card">
        <div className="q-meta">
          <span>{it.topic}</span><span className="dot" />
          <span>{it.kind === 'card' ? 'Flashcard' : 'Multiple choice'}</span>
          {it.kind === 'quiz' && it.difficulty && <><span className="dot" /><span style={{ textTransform: 'capitalize' }}>{it.difficulty}</span></>}
        </div>

        {it.kind === 'card' ? (
          <>
            <p className="q-text">{it.front}</p>
            {flipped && <div className="answer">{it.back}</div>}
            {!flipped ? (
              <div className="reveal"><button className="btn btn-primary btn-lg btn-block" onClick={() => setFlipped(true)}>Show answer</button></div>
            ) : (
              <div className="grade">
                <button className="btn btn-lg" onClick={() => grade(false)}><Icon name="x" size={16} /> Didn't know</button>
                <button className="btn btn-lg btn-primary" onClick={() => grade(true)}><Icon name="check" size={16} /> Knew it</button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="q-text">{it.question}</p>
            <div className="options">
              {it.options.map((o, k) => {
                const cls = choice === null ? '' : k === it.answer_index ? 'right' : k === choice ? 'wrong' : 'dim'
                return (
                  <button key={k} className={`option ${cls}`} disabled={choice !== null} onClick={() => answer(k)}>
                    <span className="letter">{LETTERS[k]}</span><span>{o}</span>
                  </button>
                )
              })}
            </div>
            {choice !== null && (
              <>
                <div className="feedback">
                  <Icon name={choice === it.answer_index ? 'check' : 'info'} size={18} style={{ color: choice === it.answer_index ? 'var(--solid)' : 'var(--weak)' }} />
                  <span><strong>{choice === it.answer_index ? 'Correct.' : `The answer is ${LETTERS[it.answer_index]}.`}</strong> {it.explanation}</span>
                </div>
                <div className="reveal" style={{ paddingTop: 18 }}><button className="btn btn-primary btn-lg btn-block" onClick={next}>Continue</button></div>
              </>
            )}
          </>
        )}
      </div>

      <div className="study-foot">
        <span>{score.right} of {score.total} correct so far</span>
        <span className="shortcuts">
          {it.kind === 'card'
            ? (flipped ? <><span className="kbd">1</span> didn't know <span className="kbd">2</span> knew it</> : <><span className="kbd">Space</span> show answer</>)
            : (choice === null ? <><span className="kbd">1</span>–<span className="kbd">4</span> answer</> : <><span className="kbd">Enter</span> continue</>)}
        </span>
      </div>
    </div>
  )
}

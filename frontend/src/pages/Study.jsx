import { useEffect, useRef, useState } from 'react'
import { go } from '../App.jsx'
import Icon from '../components/Icon.jsx'
import Written from '../components/Written.jsx'
import Explain from '../components/Explain.jsx'
import { formatsOf } from '../lib/formats.js'
import { buildSession, mergeQuestions, topUpRequest } from '../lib/session.js'
import { addQuestions } from '../api.js'

const LETTERS = 'ABCDEF'
const KIND_LABEL = { card: 'Flashcard', quiz: 'Multiple choice', short: 'Short answer', long: 'Long answer' }

export default function Study({ course, store, topics }) {
  const names = (topics || '').split('|').filter(Boolean)
  const [items, setItems] = useState(null)
  const [preparing, setPreparing] = useState('')
  // Build the session once. Topics that have run out of unseen questions get fresh ones first.
  useEffect(() => {
    let alive = true
    ;(async () => {
      let c = course
      const req = topUpRequest(c, names)
      if (req.length) {
        setPreparing(`Writing fresh questions for ${req.length === 1 ? req[0].name : `${req.length} topics`}`)
        try {
          const fmts = formatsOf(c).filter(f => req.some(r => r.counts[f]))
          const r = await addQuestions(c, fmts, store.geminiKey, req)
          c = mergeQuestions(c, r.topics)
          store.updateCourse(course.id, cur => mergeQuestions(cur, r.topics))
        } catch { /* fall back to the least recently seen questions */ }
      }
      if (alive) { setItems(buildSession(c, names)); setPreparing('') }
    })()
    return () => { alive = false }
  }, [course.id, topics])
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [choice, setChoice] = useState(null)
  const [score, setScore] = useState({ right: 0, total: 0 })
  const it = items?.[i]
  const done = !!items && i >= items.length
  // time from showing an item to the first response (reveal, pick, or check), a signal the model uses
  const shownAt = useRef(performance.now())
  const firstResponse = useRef(null)
  useEffect(() => { shownAt.current = performance.now(); firstResponse.current = null }, [i, items])
  const respond = () => { if (firstResponse.current === null) firstResponse.current = Math.round(performance.now() - shownAt.current) }

  const record = (correct, frac, hint = false) => {
    respond()
    const h = { topic: it.topic, correct, t: new Date().toISOString(), kind: it.kind, item: it.item, ms: firstResponse.current }
    if (frac !== undefined) h.score = Math.round(frac * 100) / 100
    if (hint) h.hint = true
    store.updateCourse(course.id, c => ({ ...c, history: [...c.history, h] }))
    setScore(s => ({ right: s.right + (correct ? 1 : 0), total: s.total + 1 }))
  }
  const next = () => { setI(n => n + 1); setFlipped(false); setChoice(null) }
  const grade = ok => { record(ok); next() }
  const answer = k => { if (choice === null && k < it.options.length) { setChoice(k); record(k === it.answer_index) } }

  useEffect(() => {
    if (done || !it) return
    const onKey = e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.metaKey || e.ctrlKey) return
      if (it.kind === 'short' || it.kind === 'long') return // handled by the written-answer view
      const k = e.key.toLowerCase()
      if (it.kind === 'card') {
        if (!flipped && (k === ' ' || k === 'enter')) { e.preventDefault(); respond(); setFlipped(true) }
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

  if (!items) return (
    <div className="study">
      <div className="card done-card">
        <div className="eyebrow">Preparing your session</div>
        <div className="progress-line" style={{ margin: '18px 0 10px' }}><div /></div>
        <p className="muted small">{preparing ? `${preparing}, so you don't see repeats…` : 'Picking questions…'}</p>
      </div>
    </div>
  )
  if (!items.length) return <div className="card card-pad">No questions for these topics. <a href={`#/course/${course.id}`}>Back to course</a></div>

  if (done) {
    const pct = score.total ? Math.round((score.right / score.total) * 100) : 0
    return (
      <div className="study">
        <div className="card done-card">
          <div className="eyebrow">Session complete</div>
          <div className="done-score">{score.right}/{score.total}</div>
          <p className="muted">{pct}% correct across {names.length} topic{names.length === 1 ? '' : 's'}.{items.some(x => x.kind === 'short' || x.kind === 'long') ? ' Written answers count as correct at 60% of the marking points.' : ''} Your mastery estimates and plan have been updated.</p>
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

      <div className="card q-card" key={it.item}>
        <div className="q-meta">
          <span>{it.topic}</span><span className="dot" />
          <span>{KIND_LABEL[it.kind]}</span>
          {it.kind === 'quiz' && it.difficulty && <><span className="dot" /><span style={{ textTransform: 'capitalize' }}>{it.difficulty}</span></>}
        </div>

        {it.kind === 'short' || it.kind === 'long' ? (
          <Written key={it.item} it={it} course={course} geminiKey={store.geminiKey} onRespond={respond} onDone={(ok, frac, hint) => { record(ok, frac, hint); next() }} />
        ) : it.kind === 'card' ? (
          <>
            <div key={it.item} className={`flip-card ${flipped ? "flipped" : ""}`} onClick={() => { if (!flipped) { respond(); setFlipped(true) } }}>
              <div className="flip-inner">
                <div className="flip-face front" aria-hidden={flipped}><div className="face-label">Question</div><p className="q-text">{it.front}</p></div>
                <div className="flip-face back" aria-hidden={!flipped}><div className="face-label">Answer</div><p>{it.back}</p></div>
              </div>
            </div>
            {!flipped ? (
              <div className="reveal"><button className="btn btn-primary btn-lg btn-block" onClick={() => { respond(); setFlipped(true) }}>Show answer</button></div>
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
                {choice !== it.answer_index && <Explain key={it.item} course={course} item={it} chosen={choice} geminiKey={store.geminiKey} />}
                <div className="reveal" style={{ paddingTop: 18 }}><button className="btn btn-primary btn-lg btn-block" onClick={next}>Continue</button></div>
              </>
            )}
          </>
        )}
      </div>

      <div className="study-foot">
        <span>{score.right} of {score.total} correct so far</span>
        <span className="shortcuts">
          {it.kind === 'short' || it.kind === 'long'
            ? <><span className="kbd">Ctrl</span>+<span className="kbd">Enter</span> check</>
            : it.kind === 'card'
            ? (flipped ? <><span className="kbd">1</span> didn't know <span className="kbd">2</span> knew it</> : <><span className="kbd">Space</span> show answer</>)
            : (choice === null ? <><span className="kbd">1</span>–<span className="kbd">4</span> answer</> : <><span className="kbd">Enter</span> continue</>)}
        </span>
      </div>
    </div>
  )
}

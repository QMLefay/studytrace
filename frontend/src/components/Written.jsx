import { useEffect, useRef, useState } from 'react'
import { gradeAnswer } from '../api.js'
import { localMark, PASS } from '../lib/formats.js'
import Icon from './Icon.jsx'
import Explain from './Explain.jsx'

const words = s => (s.trim().match(/\S+/g) || []).length

// A short- or long-answer question: write, get marked against the key points, adjust the marks, continue.
export default function Written({ it, course, geminiKey, onDone, onRespond = () => {} }) {
  const long = it.kind === 'long'
  const [text, setText] = useState('')
  const [phase, setPhase] = useState('write') // write | marking | marked
  const [hits, setHits] = useState([])
  const [note, setNote] = useState(null) // {feedback, missing} | {offline: msg}
  const box = useRef(null)
  useEffect(() => { box.current?.focus() }, [it.item])

  const [askedHelp, setAskedHelp] = useState(false)
  const check = async () => {
    onRespond()
    if (!text.trim()) {
      setAskedHelp(true); setHits(it.key_points.map(() => false)); setNote(null); setPhase('marked'); return }
    setPhase('marking')
    try {
      const r = await gradeAnswer(it, text, geminiKey)
      setHits(r.covered); setNote({ feedback: r.feedback, missing: r.missing })
    } catch (e) {
      setHits(localMark(text, it.key_points))
      setNote({ offline: `AI marking isn't available right now (${e.message}) so points were matched by keywords. Adjust them if needed.` })
    }
    setPhase('marked')
  }

  const got = hits.filter(Boolean).length
  const frac = it.key_points.length ? got / it.key_points.length : 0
  const marks = Math.round(frac * (it.marks || it.key_points.length))
  const pass = frac >= PASS
  const finish = () => onDone(pass, frac, askedHelp)

  useEffect(() => {
    const onKey = e => {
      if (phase === 'marked' && e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); finish() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <>
      <p className="q-text">{it.question}</p>
      <div className="write">
        <textarea ref={box} className={`textarea ${long ? 'long' : ''}`} value={text} readOnly={phase !== 'write'}
          placeholder={long ? 'Write your answer. Bullet points are fine: aim to hit every marking point, with an example.' : 'Answer in 2–4 sentences, using the exact terms.'}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && phase === 'write') { e.preventDefault(); check() } }} />
        <div className="write-meta">
          <span>{words(text)} words{long ? ` · about ${Math.max(8, Math.round((it.marks || 10) * 1.5))} min in the exam` : ''}</span>
          <span>{it.marks || it.key_points.length} marks</span>
        </div>
      </div>

      {phase === 'write' && (
        <div className="grade">
          <button className="btn btn-lg" onClick={check}>I don't know, show me</button>
          <button className="btn btn-lg btn-primary" onClick={check} disabled={!text.trim()}><Icon name="check" size={16} /> Check answer</button>
        </div>
      )}
      {phase === 'marking' && <div className="reveal"><div className="progress-line"><div /></div><p className="hint" style={{ marginTop: 8 }}>Marking against the key points…</p></div>}

      {phase === 'marked' && (
        <>
          <div className="mark-head">
            <h3>Marking points <span className="hint" style={{ fontWeight: 400 }}>· tick what your answer covered</span></h3>
            <span className={`mark-score ${pass ? 'pass' : 'fail'}`}>{marks}/{it.marks || it.key_points.length} marks</span>
          </div>
          <ul className="points">
            {it.key_points.map((p, k) => (
              <li key={k}>
                <label className={`point ${hits[k] ? 'hit' : ''}`}>
                  <input type="checkbox" checked={!!hits[k]} onChange={() => setHits(h => h.map((x, j) => (j === k ? !x : x)))} />
                  <span>{p}</span>
                </label>
              </li>
            ))}
          </ul>
          {note?.feedback && (
            <div className="feedback">
              <Icon name={pass ? 'check' : 'info'} size={18} style={{ color: pass ? 'var(--solid)' : 'var(--weak)' }} />
              <span>{note.missing && <><strong>Missing:</strong> {note.missing} </>}{note.feedback}</span>
            </div>
          )}
          {note?.offline && <div className="alert alert-info" style={{ marginTop: 14 }}><Icon name="info" size={16} /><span>{note.offline}</span></div>}
          {!pass && course && <Explain course={course} item={it} studentAnswer={text} missed={it.key_points.filter((_, k) => !hits[k])} geminiKey={geminiKey} />}
          <details className="model-answer" open={!text.trim()}>
            <summary>Model answer</summary>
            <div className="answer">{it.model_answer}</div>
          </details>
          <div className="reveal" style={{ paddingTop: 18 }}>
            <button className="btn btn-primary btn-lg btn-block" onClick={finish}>Save and continue</button>
          </div>
        </>
      )}
    </>
  )
}

import { useState } from 'react'
import { explainMistake } from '../api.js'
import { relevantNotes } from '../lib/retrieve.js'
import Icon from './Icon.jsx'

// "Explain my mistake": a short explanation built from the most relevant passages of the student's notes.
export default function Explain({ course, item, chosen, studentAnswer = '', missed = [], geminiKey }) {
  const [state, setState] = useState('idle') // idle | loading | done | error
  const [out, setOut] = useState(null)
  const [err, setErr] = useState('')
  const run = async () => {
    setState('loading')
    try {
      const query = [item.question, item.kind === 'quiz' ? item.options?.[item.answer_index] : item.model_answer, ...missed].join(' ')
      const r = await explainMistake({
        kind: item.kind, topic: item.topic, question: item.question,
        ...(item.kind === 'quiz'
          ? { options: item.options, correct: item.answer_index, chosen: chosen ?? null }
          : { model_answer: (item.model_answer || '').slice(0, 6000), missed: missed.slice(0, 15), student_answer: studentAnswer.slice(0, 8000) }),
        context: relevantNotes(course, item.topic, query),
      }, geminiKey)
      setOut(r); setState('done')
    } catch (e) { setErr(e.message); setState('error') }
  }
  if (state === 'idle') return <button type="button" className="btn btn-sm explain-btn" onClick={run}><Icon name="sparkle" size={15} /> Explain my mistake</button>
  if (state === 'loading') return <div className="explain-box"><div className="progress-line"><div /></div><p className="hint" style={{ marginTop: 8 }}>Looking through your notes…</p></div>
  if (state === 'error') return <div className="alert alert-error"><Icon name="info" size={16} /><span>{err}</span></div>
  return (
    <div className="explain-box">
      <p>{out.why}</p>
      {out.misconception && <p><b>Where it went wrong:</b> {out.misconception}</p>}
      {out.memory_hook && <p className="hook"><Icon name="sparkle" size={14} /> {out.memory_hook}</p>}
      {out.from_notes && <blockquote>“{out.from_notes}” <span className="hint">· from your notes</span></blockquote>}
    </div>
  )
}

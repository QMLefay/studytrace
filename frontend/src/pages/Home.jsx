import { useState } from 'react'
import { uploadCourse } from '../api.js'
import { newCourse, today } from '../store.js'
import { go } from '../App.jsx'

const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA') }
const daysUntil = d => Math.round((new Date(d) - new Date(today())) / 86400000)

export default function Home({ store }) {
  const { state, setState } = store
  const [file, setFile] = useState(null)
  const [exam, setExam] = useState(inDays(14))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const add = course => {
    const c = newCourse(course, exam)
    setState(s => ({ ...s, courses: [c, ...s.courses] }))
    go(`/course/${c.id}`)
  }

  const submit = async e => {
    e.preventDefault()
    if (!file) return setErr('Choose a file first.')
    setBusy(true); setErr('')
    try { add(await uploadCourse(file, state.settings.geminiKey)) }
    catch (e) { setErr(e.message) }
    finally { setBusy(false) }
  }

  const demo = async () => add(await (await fetch('/demo.json')).json())

  const remove = id => {
    if (confirm('Delete this course and its progress?'))
      setState(s => ({ ...s, courses: s.courses.filter(c => c.id !== id) }))
  }

  return (
    <>
      <section className="hero">
        <h1>Turn your lecture notes into an exam plan that adapts to you.</h1>
        <p className="lead">
          Upload slides or notes. StudyTrace builds flashcards and quizzes, and then a trained
          knowledge-tracing model follows what you actually know. It plans your reviews backward
          from your exam date.
        </p>
      </section>

      <form className="card upload" onSubmit={submit}>
        <h2>New course</h2>
        <label className="drop">
          <input type="file" accept=".pdf,.pptx,.txt,.md" onChange={e => setFile(e.target.files[0])} />
          <span>{file ? file.name : 'Choose a PDF, PPTX, TXT or Markdown file'}</span>
        </label>
        <div className="row">
          <label>Exam date <input type="date" value={exam} min={inDays(1)} onChange={e => setExam(e.target.value)} /></label>
          <button className="primary" disabled={busy}>{busy ? 'Reading your notes… (up to a minute)' : 'Create course'}</button>
        </div>
        {err && <p className="error">{err}</p>}
        <p className="muted small">No notes handy? <button type="button" className="link" onClick={demo}>Try a demo course</button> on linear regression.</p>
      </form>

      {state.courses.length > 0 && <h2>My courses</h2>}
      <div className="grid">
        {state.courses.map(c => {
          const left = daysUntil(c.examDate)
          return (
            <div key={c.id} className="card course-card">
              <a href={`#/course/${c.id}`}><h3>{c.title}</h3></a>
              <p className="muted small">{c.topics.length} topics · {c.history.length} answers</p>
              <p className={left <= 3 ? 'warn' : ''}>{left > 0 ? `Exam in ${left} day${left === 1 ? '' : 's'}` : left === 0 ? 'Exam today' : 'Exam passed'}</p>
              <div className="row">
                <a className="button primary" href={`#/course/${c.id}`}>Open</a>
                <button className="ghost" onClick={() => remove(c.id)}>Delete</button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

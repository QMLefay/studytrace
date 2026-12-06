import { useMemo, useRef, useState } from 'react'
import { uploadCourse } from '../api.js'
import { newCourse, today } from '../store.js'
import { go } from '../App.jsx'
import Icon from '../components/Icon.jsx'
import FormatPicker from '../components/FormatPicker.jsx'
import Orbit3D from '../components/Orbit3D.jsx'
import Tilt from '../components/Tilt.jsx'
import { ALL_FORMATS } from '../lib/formats.js'

const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA') }
const daysUntil = d => Math.round((new Date(d) - new Date(today())) / 86400000)
const MAX_MB = 50
const toUpload = () => { const el = document.getElementById('upload'); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector('input[type=file]')?.click() }

function UploadCard({ store }) {
  const [files, setFiles] = useState([])
  const [exam, setExam] = useState(inDays(14))
  const [formats, setFormats] = useState(ALL_FORMATS)
  const [stage, setStage] = useState('')
  const [err, setErr] = useState('')
  const [drag, setDrag] = useState(false)
  const input = useRef(null)
  const busy = !!stage

  const pick = list => {
    setErr('')
    const add = [...(list || [])]
    if (!add.length) return
    const bad = add.find(f => !/\.(pdf|pptx|txt|md|jpe?g|png|webp|heic|heif)$/i.test(f.name) && !f.type.startsWith('image/'))
    if (bad) return setErr(`${bad.name}: use a PDF, PPTX, TXT, Markdown file or photos.`)
    const big = add.find(f => f.size > MAX_MB * 1024 * 1024)
    if (big) return setErr(`${big.name} is over ${MAX_MB} MB.`)
    setFiles(cur => [...cur, ...add].slice(0, 30))
  }

  const add = (course, fmts = formats) => {
    const c = newCourse(course, exam, fmts)
    store.addCourse(c)
    go(`/course/${c.id}`)
  }

  const submit = async e => {
    e.preventDefault()
    if (!files.length) return setErr('Choose a file first.')
    setErr('')
    try { add(await uploadCourse(files, store.geminiKey, formats, setStage)) }
    catch (e) { setErr(e.message) }
    finally { setStage('') }
  }

  const demo = async () => add(await (await fetch('/demo.json')).json(), formats) // the demo has all three formats

  return (
    <Tilt as="form" max={3} className="card upload-card stack" onSubmit={submit} id="upload">
      <div>
        <h2>Create a course</h2>
        <p className="muted small" style={{ marginTop: 4 }}>Files are read in your browser. Only their text, and images of scanned or photographed pages, are sent to generate questions, and nothing is stored.</p>
      </div>
      {files.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {files.map((f, k) => (
            <div className="file-chip" key={k}>
              <Icon name={f.type.startsWith('image/') ? 'camera' : 'file'} />
              <span className="name">{f.name}</span>
              <span className="muted small num">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
              {!busy && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFiles(fs => fs.filter((_, j) => j !== k))} aria-label={`Remove ${f.name}`}><Icon name="x" size={16} /></button>}
            </div>
          ))}
        </div>
      )}
      {!busy && (
        <label className={`dropzone ${drag ? 'drag' : ''} ${files.length ? 'compact' : ''}`}
          onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files) }}>
          <input ref={input} type="file" multiple accept=".pdf,.pptx,.txt,.md,image/*" onChange={e => { pick(e.target.files); e.target.value = '' }} />
          {files.length ? <span><strong>Add more files</strong> or photos</span> : (
            <>
              <span className="icon-circle"><Icon name="upload" /></span>
              <span><strong>Choose lecture notes</strong> or drop them here</span>
              <span className="hint">PDF, PowerPoint, TXT, or photos of handwritten notes and whiteboards · up to {MAX_MB} MB each</span>
            </>
          )}
        </label>
      )}
      <label className="field">
        <span>Exam date</span>
        <input className="input" type="date" value={exam} min={inDays(1)} onChange={e => setExam(e.target.value)} required />
      </label>
      <div className="field">
        <span>Exam format <span className="muted" style={{ fontWeight: 400 }}>· pick any combination</span></span>
        <FormatPicker value={formats} onChange={setFormats} disabled={busy} />
      </div>
      {busy && <div className="stack" style={{ gap: 8 }}><div className="progress-line"><div /></div><span className="hint">{stage}… this usually takes 10–30 seconds.</span></div>}
      {err && <div className="alert alert-error"><Icon name="info" size={16} /><span>{err}</span></div>}
      <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? 'Working…' : 'Create course'}</button>
      <p className="small muted" style={{ textAlign: 'center' }}>
        No notes to hand? <button type="button" className="link-btn" onClick={demo}>Open a demo course</button>
      </p>
    </Tilt>
  )
}

// A sample course for the landing scene: topics coloured by mastery, linked by prerequisites.
const DEMO_TOPICS = [
  ['Vectors', 'solid'], ['Matrices', 'solid'], ['Derivatives', 'solid'], ['Probability', 'shaky'],
  ['Linear regression', 'solid'], ['Loss functions', 'solid'], ['Gradient descent', 'shaky'], ['Learning rate', 'weak'],
  ['Feature scaling', 'solid'], ['Normal equation', 'shaky'], ['Overfitting', 'weak'], ['Regularization', 'weak'],
  ['Cross-validation', 'new'], ['Logistic regression', 'shaky'], ['Sigmoid', 'solid'], ['Cross-entropy', 'new'],
  ['Bias–variance', 'new'], ['Precision & recall', 'new'], ['ROC curves', 'new'], ['Softmax', 'new'],
  ['Neural networks', 'new'], ['Backpropagation', 'new'], ['Chain rule', 'shaky'], ['Mini-batches', 'weak'],
]
const DEMO_EDGES = [[0, 1], [1, 4], [2, 5], [5, 6], [6, 7], [4, 9], [1, 9], [4, 8], [4, 10], [10, 11], [10, 12], [3, 13], [14, 13], [13, 15], [10, 16], [13, 17], [17, 18], [13, 19], [19, 20], [20, 21], [22, 21], [2, 22], [6, 23], [6, 20]]

function HeroScene() {
  const nodes = useMemo(() => DEMO_TOPICS.map(([label, status], i) => ({ id: i, label, status, size: status === 'new' ? 6 : 8.5 })), [])
  const edges = useMemo(() => DEMO_EDGES, [])
  return (
    <div className="hero-scene">
      <Orbit3D nodes={nodes} edges={edges} height={480} labels={false} stars={160} radius={0.4} ariaLabel="A rotating 3D map of course topics, coloured by mastery" />
      <div className="float-chip chip-a"><span className="badge solid">Solid</span><b>Linear regression</b><span className="num">91%</span></div>
      <div className="float-chip chip-b"><span className="badge weak">Weak</span><b>Regularization</b><span className="muted">review today</span></div>
      <div className="float-chip chip-c"><Icon name="calendar" size={15} /><b>Exam in 12 days</b><span className="muted">plan ready</span></div>
    </div>
  )
}

function CourseCard({ c, onDelete }) {
  const left = daysUntil(c.examDate)
  const answered = new Set(c.history.map(h => h.topic)).size
  return (
    <Tilt className="card course-card">
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <a href={`#/course/${c.id}`} style={{ color: 'inherit' }}><h3>{c.title}</h3></a>
        <button className="btn btn-ghost btn-sm" onClick={onDelete} aria-label={`Delete ${c.title}`} title="Delete course"><Icon name="trash" size={16} /></button>
      </div>
      <div className="meta">
        <span>{c.topics.length} topics</span>
        <span>{answered}/{c.topics.length} started</span>
        <span>{c.history.length} answers</span>
      </div>
      <div className="spread">
        <span className={`small ${left <= 3 && left >= 0 ? 'badge weak' : 'muted'}`}>
          {left > 0 ? `Exam in ${left} day${left === 1 ? '' : 's'}` : left === 0 ? 'Exam today' : 'Exam passed'}
        </span>
        <a className="btn btn-sm" href={`#/course/${c.id}`}>Open <Icon name="arrowRight" size={15} /></a>
      </div>
    </Tilt>
  )
}

const RESULTS = [['TopicTrace (ours)', 0.772, true], ['SAKT', 0.558], ['DKT', 0.545], ['PFA', 0.5]]

function Landing({ store }) {
  return (
    <>
      <section className="section start">
        <div>
          <div className="eyebrow">How it works</div>
          <h2 className="section-title">From lecture notes to an exam plan in three steps</h2>
          <ol className="step-list">
            {[
              ['Upload your notes', 'Slides or notes become topics, prerequisites, flashcards and practice questions in your exam\'s format: multiple choice, short answer, long answer or a mix.'],
              ['Practise', 'Written answers are marked against the key points an examiner looks for. Every answer updates a trained model of what you know, topic by topic.'],
              ['Follow the plan', 'Each day you get the topics that will raise your exam-day recall the most, scheduled back from your exam date.'],
            ].map(([t, d], i) => (
              <li key={t}><span className="step-n">0{i + 1}</span><div><h3>{t}</h3><p>{d}</p></div></li>
            ))}
          </ol>
        </div>
        <UploadCard store={store} />
      </section>

      <section className="section proof">
        <div>
          <div className="eyebrow">The model</div>
          <h2 style={{ fontSize: '1.5rem', letterSpacing: '-0.025em', marginTop: 6 }}>Built to handle topics it has never seen</h2>
          <p className="muted" style={{ marginTop: 10 }}>
            Standard knowledge-tracing models learn one embedding per topic, so they break on a new course. TopicTrace never looks at a topic's identity, only at how you've answered related questions. It was trained and evaluated on 337,000 real student answers.
          </p>
          <a href="#/model" className="btn" style={{ marginTop: 18 }}>Read the evaluation <Icon name="arrowRight" size={15} /></a>
        </div>
        <Tilt className="card card-pad">
          <div className="spread" style={{ marginBottom: 14 }}>
            <h3>Accuracy on unseen topics</h3>
            <span className="hint">AUC, 3 seeds</span>
          </div>
          <div className="bars">
            {RESULTS.map(([name, auc, ours]) => (
              <div className={`bar-row ${ours ? 'ours' : ''}`} key={name}>
                <span>{name}</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${((auc - 0.4) / 0.4) * 100}%` }} /></div>
                <span className="num" style={{ textAlign: 'right' }}>{auc.toFixed(2)}</span>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 12 }}>0.50 is random guessing. Axis starts at 0.40.</p>
        </Tilt>
      </section>

      <section className="section">
        <div className="steps">
          {[
            ['shield', 'Private by default', 'No account. Your courses and answers stay in this browser and are never uploaded.'],
            ['history', 'Protected from loss', 'Saved to durable browser storage, with automatic snapshots you can roll back to.'],
            ['lock', 'Encrypted backups', 'Export a passphrase-protected backup (AES-256) and restore it on any device.'],
          ].map(([icon, t, d]) => (
            <Tilt key={t} className="card step">
              <span className="icon-tile"><Icon name={icon} size={18} /></span>
              <h3>{t}</h3>
              <p>{d}</p>
            </Tilt>
          ))}
        </div>
      </section>
    </>
  )
}

export default function Home({ store }) {
  const { state } = store
  const [confirmId, setConfirmId] = useState(null)
  const hasCourses = state.courses.length > 0

  const remove = async id => {
    await store.takeSnapshot('before delete')
    store.setState(s => ({ ...s, courses: s.courses.filter(c => c.id !== id) }))
    setConfirmId(null)
  }
  const toDelete = state.courses.find(c => c.id === confirmId)

  return (
    <>
      {hasCourses ? (
        <div className="stack" style={{ gap: 28 }}>
          <div className="page-head" style={{ marginBottom: 0 }}>
            <div>
              <h1>Your courses</h1>
              <p className="muted" style={{ marginTop: 6 }}>Pick up where you left off, or add notes for another exam.</p>
            </div>
            <button className="btn btn-primary" onClick={toUpload}><Icon name="upload" size={16} /> New course</button>
          </div>
          <div className="course-grid">
            {state.courses.map(c => <CourseCard key={c.id} c={c} onDelete={() => setConfirmId(c.id)} />)}
          </div>
          <div style={{ maxWidth: 520 }}><UploadCard store={store} /></div>
        </div>
      ) : (
        <>
          <section className="hero">
            <div>
              <div className="eyebrow">Adaptive exam preparation</div>
              <h1 style={{ marginTop: 12 }}>Know exactly what to study <span className="accent">before your exam.</span></h1>
              <p className="lede">
                Upload your lecture notes. StudyTrace writes the flashcards and quizzes, tracks what you've mastered with a trained model, and plans every review back from your exam date.
              </p>
              <div className="row">
                <button className="btn btn-primary btn-lg" onClick={toUpload}>Upload notes</button>
                <a href="#/model" className="btn btn-lg">How it works</a>
              </div>
              <div className="hero-meta">
                <span><Icon name="check" size={15} /> Free</span>
                <span><Icon name="check" size={15} /> No sign-up</span>
                <span><Icon name="check" size={15} /> Progress stays on your device</span>
              </div>
            </div>
            <HeroScene />
          </section>
          <Landing store={store} />
        </>
      )}

      {toDelete && (
        <div className="modal-back" onClick={() => setConfirmId(null)}>
          <div className="card modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <h2>Delete “{toDelete.title}”?</h2>
            <p className="muted small" style={{ margin: '6px 0 18px' }}>
              Its {toDelete.history.length} answers will be removed. A snapshot is saved first, so you can restore it from Settings.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setConfirmId(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={() => remove(toDelete.id)}>Delete course</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

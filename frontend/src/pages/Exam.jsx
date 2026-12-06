import { useEffect, useMemo, useRef, useState } from 'react'
import { go } from '../App.jsx'
import Icon from '../components/Icon.jsx'
import Tilt from '../components/Tilt.jsx'
import Explain from '../components/Explain.jsx'
import { getMastery, gradeAnswer } from '../api.js'
import { FORMAT, formatsOf, localMark, PASS } from '../lib/formats.js'
import { today, topicsWithReviews } from '../store.js'

// Mock exam: a timed paper in the course's exam format, marked only at the end.
const KIND = { mcq: 'quiz', short: 'short', long: 'long' }
const FIELD = { quiz: 'quiz', short: 'short_answer', long: 'long_answer' }
const MINUTES = { quiz: 1.5, short: 4, long: 12 } // typical exam time per question
const LENGTHS = [['Quick', 15], ['Standard', 30], ['Full paper', 60]]
const LETTERS = 'ABCDEF'
const marksOf = q => (q.kind === 'quiz' ? 1 : q.marks || q.key_points.length)
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const GRADES = [[0.8, 'A', 'Exam-ready'], [0.7, 'B', 'Strong'], [0.6, 'C', 'Passing, with gaps'], [0.5, 'D', 'Borderline'], [0, 'E', 'Not ready yet']]
const gradeOf = f => GRADES.find(([t]) => f >= t)

function buildPaper(course, minutes) {
  const last = {}
  course.history.forEach((h, i) => { if (h.item) last[h.item] = i })
  const kinds = formatsOf(course).map(f => KIND[f])
  const perKind = minutes / kinds.length
  const weightOf = t => (t.weight || 2) * ({ small: 0.7, medium: 1, large: 1.4 }[t.size] || 1)
  const paper = []
  for (const kind of kinds) {
    const n = Math.max(1, Math.round(perKind / MINUTES[kind]))
    // share of questions per topic follows its exam weight and size
    const pools = course.topics.map(t => ({
      t, w: weightOf(t),
      items: (t[FIELD[kind]] || []).map((q, i) => ({ ...q, kind, topic: t.name, item: `${t.name}::${kind}::${i}` }))
        .sort((a, b) => (last[a.item] ?? -1) - (last[b.item] ?? -1)),
    })).filter(p => p.items.length)
    const used = Object.fromEntries(pools.map(p => [p.t.name, 0]))
    for (let k = 0; k < n && pools.some(p => used[p.t.name] < p.items.length); k++) {
      const total = pools.reduce((a, p) => a + p.w, 0)
      // pick the topic furthest below its fair share
      const p = pools.filter(p => used[p.t.name] < p.items.length)
        .sort((a, b) => used[a.t.name] / a.w - used[b.t.name] / b.w || b.w / total - a.w / total)[0]
      paper.push(p.items[used[p.t.name]++])
    }
  }
  return paper
}

export default function Exam({ course, store }) {
  const key = `studytrace.mock.${course.id}`
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }, [key])
  const [exam, setExam] = useState(saved) // {paper, answers, flags, start, minutes, spent}
  const [i, setI] = useState(0)
  const [phase, setPhase] = useState(saved ? 'exam' : 'setup') // setup | exam | marking | results
  const [results, setResults] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [confirming, setConfirming] = useState(false)
  const qStart = useRef(Date.now())

  useEffect(() => { if (exam && phase === 'exam') localStorage.setItem(key, JSON.stringify(exam)) }, [exam, phase, key])
  useEffect(() => {
    if (phase !== 'exam') return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [phase])

  const left = exam ? Math.max(0, exam.minutes * 60 - (now - exam.start) / 1000) : 0
  useEffect(() => { if (phase === 'exam' && exam && left <= 0) submit() }, [left, phase])

  const start = minutes => {
    const paper = buildPaper(course, minutes)
    setExam({ paper, answers: {}, flags: {}, spent: {}, start: Date.now(), minutes })
    setI(0); qStart.current = Date.now(); setPhase('exam')
  }
  const track = () => {
    const dt = Date.now() - qStart.current
    qStart.current = Date.now()
    setExam(e => ({ ...e, spent: { ...e.spent, [i]: (e.spent[i] || 0) + dt } }))
  }
  const goTo = k => { track(); setI(k) }
  const setAnswer = v => setExam(e => ({ ...e, answers: { ...e.answers, [i]: v } }))

  async function submit() {
    track()
    setPhase('marking')
    const { paper, answers, spent } = exam
    const marked = await Promise.all(paper.map(async (q, k) => {
      const a = answers[k]
      if (q.kind === 'quiz') return { got: a === q.answer_index ? 1 : 0, frac: a === q.answer_index ? 1 : 0 }
      const text = (a || '').trim()
      if (!text) return { got: 0, frac: 0, covered: q.key_points.map(() => false) }
      let covered, feedback = ''
      try { const r = await gradeAnswer(q, text, store.geminiKey); covered = r.covered; feedback = [r.missing, r.feedback].filter(Boolean).join(' ') }
      catch { covered = localMark(text, q.key_points) }
      const frac = covered.filter(Boolean).length / q.key_points.length
      return { got: Math.round(frac * marksOf(q)), frac, covered, feedback }
    }))
    const total = paper.reduce((s, q) => s + marksOf(q), 0)
    const got = marked.reduce((s, m) => s + m.got, 0)
    const t = new Date().toISOString()
    const hist = paper.map((q, k) => ({
      topic: q.topic, correct: q.kind === 'quiz' ? marked[k].frac === 1 : marked[k].frac >= PASS, t, kind: q.kind, item: q.item,
      ms: Math.round(spent[k] || 0) || null, exam: true, ...(q.kind !== 'quiz' ? { score: Math.round(marked[k].frac * 100) / 100 } : {}),
    }))
    const summary = { date: t, got, total, pct: total ? got / total : 0, minutes: exam.minutes, n: paper.length }
    store.updateCourse(course.id, c => ({ ...c, history: [...c.history, ...hist], mocks: [...(c.mocks || []), summary] }))
    localStorage.removeItem(key)
    let forecast = null
    try {
      const m = await getMastery({ topics: topicsWithReviews({ ...course, history: [...course.history, ...hist] }), history: [...course.history, ...hist].map(h => ({ topic: h.topic, correct: h.correct, ms: h.ms ?? null, hint: !!h.hint })), exam_date: course.examDate, today: today(), per_day: 4 })
      const w = Object.fromEntries(course.topics.map(t => [t.name, t.weight || 2]))
      const tw = m.mastery.reduce((a, x) => a + w[x.name], 0)
      forecast = m.mastery.reduce((a, x) => a + w[x.name] * x.p_now, 0) / tw
    } catch { /* forecast is optional */ }
    setResults({ marked, summary, forecast })
    setPhase('results')
  }

  if (phase === 'setup') {
    const fmts = formatsOf(course)
    return (
      <div className="study">
        <a href={`#/course/${course.id}`} className="crumb"><Icon name="arrowLeft" size={15} /> {course.title}</a>
        <Tilt max={2} className="card card-pad stack exam-setup">
          <div>
            <div className="eyebrow">Mock exam</div>
            <h1 style={{ marginTop: 8 }}>Sit a practice paper</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              A timed paper in your exam's format ({fmts.map(f => FORMAT[f].label.toLowerCase()).join(', ')}), with questions spread across topics by how much they count.
              Nothing is marked until you hand it in, just like the real thing.
            </p>
          </div>
          <div className="length-grid">
            {LENGTHS.map(([label, m]) => {
              const p = buildPaper(course, m)
              return (
                <button key={m} className="length-opt" onClick={() => start(m)} disabled={!p.length}>
                  <b>{label}</b>
                  <span className="num">{m} min</span>
                  <span className="hint">{p.length} questions · {p.reduce((s, q) => s + marksOf(q), 0)} marks</span>
                </button>
              )
            })}
          </div>
          {(course.mocks || []).length > 0 && (
            <div>
              <h3>Past attempts</h3>
              <div className="mock-history">
                {course.mocks.slice(-6).map(m => (
                  <div key={m.date}><span className="num">{Math.round(m.pct * 100)}%</span><span className="hint">{new Date(m.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></div>
                ))}
              </div>
            </div>
          )}
        </Tilt>
      </div>
    )
  }

  if (phase === 'marking') return (
    <div className="study"><div className="card done-card"><div className="eyebrow">Marking your paper</div><div className="progress-line" style={{ margin: '18px 0 10px' }}><div /></div><p className="muted small">Checking written answers against the marking points…</p></div></div>
  )

  if (phase === 'results') {
    const { marked, summary, forecast } = results
    const [, grade, label] = gradeOf(summary.pct)
    const paper = exam.paper
    const byTopic = {}
    paper.forEach((q, k) => { const b = (byTopic[q.topic] = byTopic[q.topic] || { got: 0, total: 0 }); b.got += marked[k].got; b.total += marksOf(q) })
    const byKind = {}
    paper.forEach((q, k) => { const b = (byKind[q.kind] = byKind[q.kind] || { got: 0, total: 0 }); b.got += marked[k].got; b.total += marksOf(q) })
    const weight = Object.fromEntries(course.topics.map(t => [t.name, t.weight || 2]))
    const fix = Object.entries(byTopic).filter(([, b]) => b.got / b.total < 0.7)
      .sort((a, b) => (a[1].got / a[1].total - 1) * weight[a[0]] - (b[1].got / b[1].total - 1) * weight[b[0]]).slice(0, 3)
    const prev = (course.mocks || []).slice(-2, -1)[0]
    return (
      <div className="exam-results stack">
        <a href={`#/course/${course.id}`} className="crumb"><Icon name="arrowLeft" size={15} /> {course.title}</a>
        <Tilt max={2} className="card result-hero">
          <div className="grade-ring" style={{ '--p': summary.pct }}><span>{grade}</span></div>
          <div>
            <div className="eyebrow">Mock exam result</div>
            <div className="result-score num">{summary.got}/{summary.total} <span>marks · {Math.round(summary.pct * 100)}%</span></div>
            <p className="muted">{label}.{prev ? ` ${summary.pct >= prev.pct ? 'Up' : 'Down'} from ${Math.round(prev.pct * 100)}% last time.` : ''}{forecast !== null ? ` The model puts your course mastery at ${Math.round(forecast * 100)}%, weighted by topic importance.` : ''}</p>
          </div>
        </Tilt>

        {fix.length > 0 && (
          <section className="card card-pad">
            <h2>What to fix first</h2>
            <p className="hint" style={{ margin: '4px 0 12px' }}>Lowest-scoring topics, with core topics first.</p>
            <div className="fix-list">
              {fix.map(([name, b]) => (
                <div key={name} className="fix-row">
                  <div><b>{name}</b><div className="hint">{b.got}/{b.total} marks{weight[name] === 3 ? ' · core topic' : ''}</div></div>
                  <button className="btn btn-sm btn-primary" onClick={() => go(`/study/${course.id}?topics=${encodeURIComponent(name)}`)}>Practise</button>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="layout-2">
          <section className="card card-pad">
            <h2>By topic</h2>
            <div className="bars" style={{ marginTop: 14 }}>
              {Object.entries(byTopic).map(([name, b]) => {
                const f = b.got / b.total
                return (
                  <div className="bar-row topic-bar" key={name}>
                    <span>{name}</span>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${f * 100}%`, background: f >= 0.8 ? 'var(--solid)' : f >= 0.6 ? 'var(--shaky)' : 'var(--weak)' }} /></div>
                    <span className="num" style={{ textAlign: 'right' }}>{Math.round(f * 100)}%</span>
                  </div>
                )
              })}
            </div>
          </section>
          <section className="card card-pad">
            <h2>By question type</h2>
            <div className="stack" style={{ gap: 10, marginTop: 14 }}>
              {Object.entries(byKind).map(([k, b]) => (
                <div key={k} className="spread"><span>{{ quiz: 'Multiple choice', short: 'Short answer', long: 'Long answer' }[k]}</span><span className="num"><b>{b.got}/{b.total}</b> <span className="hint">{Math.round((b.got / b.total) * 100)}%</span></span></div>
              ))}
              <div className="spread hint"><span>Time used</span><span className="num">{fmtTime(Object.values(exam.spent).reduce((a, b) => a + b, 0) / 1000)} of {exam.minutes}:00</span></div>
            </div>
          </section>
        </div>

        <section className="card card-pad">
          <h2>Review your paper</h2>
          <ol className="review-list">
            {paper.map((q, k) => {
              const m = marked[k], a = exam.answers[k]
              return (
                <li key={k} className="review-item">
                  <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                    <p className="review-q"><span className="hint">{k + 1}. {q.topic} · </span>{q.question}</p>
                    <span className={`badge ${m.frac === 1 ? 'solid' : m.frac >= PASS ? 'shaky' : 'weak'}`}>{m.got}/{marksOf(q)}</span>
                  </div>
                  {q.kind === 'quiz' ? (
                    <>
                      <p className="small muted">Your answer: {a === undefined ? 'none' : `${LETTERS[a]}. ${q.options[a]}`}{a !== q.answer_index && <> · Correct: <b>{LETTERS[q.answer_index]}. {q.options[q.answer_index]}</b></>}. {q.explanation}</p>
                      {a !== q.answer_index && <Explain course={course} item={q} chosen={a} geminiKey={store.geminiKey} />}
                    </>
                  ) : (
                    <details className="model-answer">
                      <summary>Marking points and model answer</summary>
                      <ul className="points" style={{ marginTop: 8 }}>
                        {q.key_points.map((p, j) => <li key={j} className={`point ${m.covered?.[j] ? 'hit' : ''}`}><Icon name={m.covered?.[j] ? 'check' : 'x'} size={14} /> <span>{p}</span></li>)}
                      </ul>
                      {m.feedback && <p className="small" style={{ marginTop: 8 }}>{m.feedback}</p>}
                      <div className="answer">{q.model_answer}</div>
                      {m.frac < PASS && <Explain course={course} item={q} studentAnswer={a || ''} missed={q.key_points.filter((_, j) => !m.covered?.[j])} geminiKey={store.geminiKey} />}
                    </details>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn btn-lg" onClick={() => { setPhase('setup'); setResults(null); setExam(null) }}>Take another</button>
          <button className="btn btn-lg btn-primary" onClick={() => go(`/course/${course.id}`)}>Back to course</button>
        </div>
      </div>
    )
  }

  // exam in progress
  const q = exam.paper[i]
  const answered = Object.keys(exam.answers).filter(k => exam.answers[k] !== undefined && exam.answers[k] !== '').length
  const low = left < 120
  return (
    <div className="exam">
      <div className="exam-bar card">
        <span className={`timer num ${low ? 'low' : ''}`}><Icon name="history" size={16} /> {fmtTime(left)}</span>
        <span className="hint">{answered}/{exam.paper.length} answered</span>
        <button className="btn btn-sm btn-primary" onClick={() => setConfirming(true)}>Hand in</button>
      </div>
      <div className="q-nav">
        {exam.paper.map((x, k) => (
          <button key={k} className={`q-dot ${k === i ? 'on' : ''} ${exam.answers[k] !== undefined && exam.answers[k] !== '' ? 'done' : ''} ${exam.flags[k] ? 'flag' : ''}`} onClick={() => goTo(k)} aria-label={`Question ${k + 1}`}>{k + 1}</button>
        ))}
      </div>
      <div className="card q-card" key={i}>
        <div className="q-meta">
          <span>Question {i + 1}</span><span className="dot" /><span>{q.topic}</span><span className="dot" />
          <span>{marksOf(q)} mark{marksOf(q) === 1 ? '' : 's'}</span>
          <button className={`link-btn flag-btn ${exam.flags[i] ? 'on' : ''}`} onClick={() => setExam(e => ({ ...e, flags: { ...e.flags, [i]: !e.flags[i] } }))}>{exam.flags[i] ? 'Flagged' : 'Flag for review'}</button>
        </div>
        <p className="q-text">{q.question}</p>
        {q.kind === 'quiz' ? (
          <div className="options">
            {q.options.map((o, k) => (
              <button key={k} className={`option ${exam.answers[i] === k ? 'picked' : ''}`} onClick={() => setAnswer(k)}>
                <span className="letter">{LETTERS[k]}</span><span>{o}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="write">
            <textarea className={`textarea ${q.kind === 'long' ? 'long' : ''}`} value={exam.answers[i] || ''} onChange={e => setAnswer(e.target.value)}
              placeholder={q.kind === 'long' ? 'Plan, then write. Cover every marking point you can.' : 'Answer in 2–4 sentences.'} />
            <div className="write-meta"><span>{((exam.answers[i] || '').match(/\S+/g) || []).length} words</span><span>about {Math.round(MINUTES[q.kind])} min</span></div>
          </div>
        )}
        <div className="grade">
          <button className="btn btn-lg" disabled={i === 0} onClick={() => goTo(i - 1)}><Icon name="arrowLeft" size={16} /> Previous</button>
          {i < exam.paper.length - 1
            ? <button className="btn btn-lg btn-primary" onClick={() => goTo(i + 1)}>Next <Icon name="arrowRight" size={16} /></button>
            : <button className="btn btn-lg btn-primary" onClick={() => setConfirming(true)}>Hand in paper</button>}
        </div>
      </div>
      {confirming && (
        <div className="modal-back" onClick={() => setConfirming(false)}>
          <div className="card modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
            <h2>Hand in your paper?</h2>
            <p className="muted small" style={{ margin: '6px 0 18px' }}>
              {answered}/{exam.paper.length} questions answered{Object.values(exam.flags).some(Boolean) ? ', some flagged for review' : ''}, {fmtTime(left)} left. You can't change answers after this.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setConfirming(false)}>Keep working</button>
              <button className="btn btn-primary" onClick={() => { setConfirming(false); submit() }}>Hand in</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

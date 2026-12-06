import { useEffect, useMemo, useState } from 'react'
import { addQuestions, getMastery } from '../api.js'
import { today, topicsWithReviews } from '../store.js'
import MasteryMap from '../components/MasteryMap.jsx'
import Orbit3D from '../components/Orbit3D.jsx'
import Tilt from '../components/Tilt.jsx'
import Icon from '../components/Icon.jsx'
import { go } from '../App.jsx'
import FormatPicker from '../components/FormatPicker.jsx'
import { mergeQuestions } from '../lib/session.js'
import { FORMAT, focusFormat, formatStats, formatsOf, missingFormats } from '../lib/formats.js'

const TIPS = {
  mcq: ['Rule out options first, then decide between the last two.', 'Learn the differences between similar terms: that is where the traps are.'],
  short: ['Lead with the exact definition, then one supporting detail.', 'Use the key terms from your notes; vague wording loses marks.'],
  long: ['Plan before writing: intro, 3–4 main points, an example, a conclusion.', 'Check each marking point is stated outright, not implied.'],
}

function FormatPanel({ course, store }) {
  const formats = formatsOf(course)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(formats)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const missing = missingFormats(course)

  const fill = async fmts => {
    setBusy(true); setErr('')
    try {
      const r = await addQuestions(course, fmts, store.geminiKey)
      store.updateCourse(course.id, c => mergeQuestions(c, r.topics))
    } catch (e) { setErr(e.message) }
    finally { setBusy(false) }
  }

  const save = () => {
    store.updateCourse(course.id, c => ({ ...c, formats: draft }))
    setEditing(false)
    const need = draft.filter(f => !course.topics.some(t => (t[FORMAT[f].field] || []).length))
    if (need.length) fill(need)
  }

  const stats = formatStats(course)
  const focus = focusFormat(course)

  return (
    <section className="card">
      <div className="card-head">
        <h2>Exam format</h2>
        {!editing
          ? <button className="btn btn-sm" onClick={() => { setDraft(formats); setEditing(true) }} disabled={busy}>Change format</button>
          : <div className="row" style={{ gap: 8 }}><button className="btn btn-sm btn-ghost" onClick={() => setEditing(false)}>Cancel</button><button className="btn btn-sm btn-primary" onClick={save}>Save</button></div>}
      </div>
      <div className="card-body stack" style={{ gap: 14 }}>
        {editing ? (
          <>
            <FormatPicker value={draft} onChange={setDraft} compact />
            <p className="hint">Sessions mix question types to match. If a format has no questions yet, they are written from this course's topics.</p>
          </>
        ) : (
          <>
            <p className="hint">Sessions follow your exam: {formats.map(f => FORMAT[f].label.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')}{focus ? `. ${FORMAT[focus].label} is your weakest so far, so sessions add an extra ${FORMAT[focus].label.toLowerCase()} question per topic.` : '.'}</p>
            <div className="format-stats">
              {stats.map(({ f, acc, n, answered }) => (
                <div className="format-stat" key={f} style={f === focus ? { borderColor: 'var(--shaky)' } : undefined}>
                  <div className="label">{FORMAT[f].label}</div>
                  <div className="value">{acc === null ? '–' : `${Math.round(acc * 100)}%`}</div>
                  <div className="hint">{answered ? `average of last ${answered}` : `${n} questions ready`}</div>
                  <div className="tip">{TIPS[f][answered % 2]}</div>
                </div>
              ))}
            </div>
          </>
        )}
        {busy && <div className="stack" style={{ gap: 6 }}><div className="progress-line"><div /></div><span className="hint">Writing questions for the new format… about 15 seconds.</span></div>}
        {!busy && !editing && missing.length > 0 && (
          <div className="alert alert-info">
            <Icon name="info" size={16} />
            <span style={{ flex: 1 }}>This course has no {missing.map(f => FORMAT[f].label.toLowerCase()).join(' or ')} questions yet.</span>
            <button className="btn btn-sm" onClick={() => fill(missing)}>Write them now</button>
          </div>
        )}
        {err && <div className="alert alert-error"><Icon name="info" size={16} /><span>{err}</span></div>}
      </div>
    </section>
  )
}

const STATUS = { solid: 'Solid', shaky: 'Shaky', weak: 'Weak', new: 'Not started' }
const fmtDay = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { weekday: 'short' })
const fmtDate = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export default function Course({ course, store }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [offline, setOffline] = useState(false)
  const [view, setView] = useState(() => localStorage.getItem('studytrace.mapView') || '2d')
  const pickView = v => { setView(v); try { localStorage.setItem('studytrace.mapView', v) } catch { /* ignore */ } }
  const orbit = useMemo(() => {
    if (!data) return null
    const byName = Object.fromEntries(data.mastery.map(m => [m.name, m]))
    const nodes = course.topics.map(t => {
      const m = byName[t.name] || {}
      return { id: t.name, label: t.name, status: m.status || 'new', size: 5 + (t.weight || 2) * 1.6,
        detail: m.status === 'new' ? 'Not started' : `${Math.round((m.p_now || 0) * 100)}% predicted` }
    })
    const edges = course.topics.flatMap(t => (t.prerequisites || []).map(p => [p, t.name]))
    return { nodes, edges }
  }, [data, course.topics])
  const perDay = store.state.settings.perDay || 4

  useEffect(() => {
    setErr('')
    getMastery({
      topics: topicsWithReviews(course),
      history: course.history.map(h => ({ topic: h.topic, correct: h.correct, ms: h.ms ?? null, hint: !!h.hint })),
      exam_date: course.examDate, today: today(), per_day: perDay,
    }).then(d => { setData(d); setOffline(false); try { localStorage.setItem(`studytrace.mastery.${course.id}`, JSON.stringify(d)) } catch { /* full */ } })
      .catch(e => {
        // offline: fall back to the last estimate saved on this device
        const cached = (() => { try { return JSON.parse(localStorage.getItem(`studytrace.mastery.${course.id}`)) } catch { return null } })()
        if (cached) { setData(cached); setOffline(true) } else setErr(navigator.onLine ? e.message : "You're offline. Mastery estimates need a connection the first time; practice still works.")
      })
  }, [course.history.length, course.examDate, perDay])

  const todayPlan = data?.schedule.find(d => d.date === today())
  const study = names => go(`/study/${course.id}?topics=${encodeURIComponent(names.join('|'))}`)
  const counts = data ? data.mastery.reduce((a, m) => ({ ...a, [m.status]: (a[m.status] || 0) + 1 }), {}) : {}
  const started = data ? data.mastery.filter(m => m.status !== 'new') : []
  const readiness = started.length ? started.reduce((a, m) => a + m.p_now, 0) / data.mastery.length : null
  const recent = course.history.slice(-30)
  const recentAcc = recent.length ? recent.filter(h => h.correct).length / recent.length : null

  return (
    <>
      <a href="#/" className="crumb"><Icon name="arrowLeft" size={15} /> All courses</a>
      <div className="page-head">
        <div>
          <h1>{course.title}</h1>
          <div className="row muted small" style={{ marginTop: 10 }}>
            <Icon name="calendar" size={16} />
            <span>Exam on</span>
            <input className="input date-input" type="date" value={course.examDate} min={today()} aria-label="Exam date"
              onChange={e => e.target.value && store.updateCourse(course.id, c => ({ ...c, examDate: e.target.value }))} />
            {course.source && <span className="hide-sm">· from {course.source}</span>}
          </div>
        </div>
        <div className="row">
          <button className="btn btn-lg" onClick={() => go(`/exam/${course.id}`)}>
            <Icon name="file" size={16} /> Mock exam
          </button>
          {todayPlan ? (
            <button className="btn btn-primary btn-lg" onClick={() => study(todayPlan.topics.map(t => t.name))}>
              <Icon name="play" size={16} /> Start today's session
            </button>
          ) : data && <span className="badge solid">Today's plan is done</span>}
        </div>
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 20 }}><Icon name="info" size={16} />{err}</div>}
      {offline && <div className="alert alert-info" style={{ marginBottom: 20 }}><Icon name="info" size={16} />You're offline, so this shows your last saved estimates. Flashcards and multiple choice still work; answers sync into the model when you're back online.</div>}

      <Tilt max={2} className="card stats">
        <div className="stat"><div className="label">Days to exam</div><div className="value">{data ? data.days_left : '–'}</div><div className="sub">{fmtDate(course.examDate)}</div></div>
        <div className="stat"><div className="label">Topics solid</div><div className="value">{data ? `${counts.solid || 0}/${data.mastery.length}` : '–'}</div><div className="sub">{counts.shaky || 0} shaky · {counts.weak || 0} weak</div></div>
        <div className="stat"><div className="label">Course mastery</div><div className="value">{readiness === null ? '–' : `${Math.round(readiness * 100)}%`}</div><div className="sub">model estimate, all topics</div></div>
        <div className="stat"><div className="label">Recent accuracy</div><div className="value">{recentAcc === null ? '–' : `${Math.round(recentAcc * 100)}%`}</div><div className="sub">last {recent.length} answers</div></div>
      </Tilt>

      {!data && !err && <div className="card card-pad muted">Calculating your mastery…</div>}

      {data && (
        <div className="stack">
          <FormatPanel course={course} store={store} />
          <section className="card">
            <div className="card-head">
              <div className="row" style={{ gap: 12 }}>
                <h2>Mastery map</h2>
                <div className="view-switch" role="tablist" aria-label="Map view">
                  <button role="tab" aria-selected={view === '2d'} className={view === '2d' ? 'on' : ''} onClick={() => pickView('2d')}>Map</button>
                  <button role="tab" aria-selected={view === '3d'} className={view === '3d' ? 'on' : ''} onClick={() => pickView('3d')}>3D</button>
                </div>
              </div>
              <div className="legend">
                <span><i style={{ background: 'var(--solid)' }} />Solid ≥ 80%</span>
                <span><i style={{ background: 'var(--shaky)' }} />Shaky 60–80%</span>
                <span><i style={{ background: 'var(--weak)' }} />Weak &lt; 60%</span>
                <span><i style={{ background: 'var(--new)' }} />Not started</span>
              </div>
            </div>
            <div className="card-body">
              {view === '3d' ? (
                <>
                  <p className="hint" style={{ marginBottom: 6 }}>Drag to turn it. Bigger spheres carry more exam weight; lines join prerequisites. Click a topic to practise it.</p>
                  <Orbit3D nodes={orbit.nodes} edges={orbit.edges} height={420} onPick={n => study([n.id])} ariaLabel="3D mastery map" />
                </>
              ) : (
                <>
                  <p className="hint" style={{ marginBottom: 10 }}>Arrows run from prerequisites to the topics that build on them. Select a topic to practise it.</p>
                  <MasteryMap topics={course.topics} mastery={data.mastery} onPick={n => study([n])} />
                </>
              )}
            </div>
          </section>

          <div className="layout-2">
            <section className="card">
              <div className="card-head"><h2>Topics</h2><span className="hint">Chance of answering the next question correctly</span></div>
              <div className="card-body">
                <table className="topics">
                  <thead><tr><th>Topic</th><th>Predicted</th><th className="col-status">Status</th><th /></tr></thead>
                  <tbody>
                    {data.mastery.map(m => (
                      <tr key={m.name}>
                        <td>
                          <div className="topic-name">{m.name}</div>
                          <div className="topic-sub">
                            {m.reviews} answer{m.reviews === 1 ? '' : 's'}
                            {{ 3: ' · core topic', 1: ' · minor topic' }[course.topics.find(x => x.name === m.name)?.weight] || ''}
                          </div>
                        </td>
                        <td style={{ width: '32%' }}>
                          {m.status === 'new' ? <span className="hint">Not started</span> : (
                            <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}
                              title={'Most influenced by: ' + (m.evidence || []).map(i => course.history[i]).filter(Boolean).map(h => `${h.topic} (${h.correct ? 'right' : 'wrong'})`).join(', ')}>
                              <div className="meter" style={{ flex: 1 }}><div className={m.status} style={{ width: `${m.p_now * 100}%` }} /></div>
                              <span className="pct">{Math.round(m.p_now * 100)}%</span>
                            </div>
                          )}
                        </td>
                        <td className="col-status"><span className={`badge ${m.status}`}>{STATUS[m.status]}</span></td>
                        <td style={{ textAlign: 'right' }}><button className="btn btn-sm" onClick={() => study([m.name])}>Practise</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h2>Plan to exam day</h2><span className="hint">{perDay} topics/day</span></div>
              <div className="card-body" style={{ paddingLeft: 12, paddingRight: 12 }}>
                {data.schedule.length === 0 && <p className="muted small" style={{ padding: '0 12px' }}>Nothing left to schedule.</p>}
                <ol className="plan">
                  {data.schedule.slice(0, 7).map(d => (
                    <li key={d.date} className={`plan-day ${d.date === today() ? 'today' : ''}`}>
                      <div className="plan-date"><b>{d.date === today() ? 'Today' : fmtDay(d.date)}</b>{fmtDate(d.date)}</div>
                      <div className="plan-topics">
                        {d.topics.map(t => <div key={t.name}>{t.name} <span className="why">· {t.reason}</span></div>)}
                      </div>
                    </li>
                  ))}
                </ol>
                {data.schedule.length > 7 && <p className="hint" style={{ padding: '10px 12px 0' }}>+{data.schedule.length - 7} more days. The plan updates after every session.</p>}
              </div>
            </section>
          </div>
        </div>
      )}
    </>
  )
}

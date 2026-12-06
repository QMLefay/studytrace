import { useEffect, useState } from 'react'
import { getMastery } from '../api.js'
import { today, topicsWithReviews } from '../store.js'
import MasteryMap from '../components/MasteryMap.jsx'
import Icon from '../components/Icon.jsx'
import { go } from '../App.jsx'

const STATUS = { solid: 'Solid', shaky: 'Shaky', weak: 'Weak', new: 'Not started' }
const fmtDay = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { weekday: 'short' })
const fmtDate = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export default function Course({ course, store }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const perDay = store.state.settings.perDay || 4

  useEffect(() => {
    setErr('')
    getMastery({
      topics: topicsWithReviews(course),
      history: course.history.map(h => ({ topic: h.topic, correct: h.correct })),
      exam_date: course.examDate, today: today(), per_day: perDay,
    }).then(setData).catch(e => setErr(e.message))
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
        {todayPlan ? (
          <button className="btn btn-primary btn-lg" onClick={() => study(todayPlan.topics.map(t => t.name))}>
            <Icon name="play" size={16} /> Start today's session
          </button>
        ) : data && <span className="badge solid">Today's plan is done</span>}
      </div>

      {err && <div className="alert alert-error" style={{ marginBottom: 20 }}><Icon name="info" size={16} />{err}</div>}

      <div className="card stats">
        <div className="stat"><div className="label">Days to exam</div><div className="value">{data ? data.days_left : '–'}</div><div className="sub">{fmtDate(course.examDate)}</div></div>
        <div className="stat"><div className="label">Topics solid</div><div className="value">{data ? `${counts.solid || 0}/${data.mastery.length}` : '–'}</div><div className="sub">{counts.shaky || 0} shaky · {counts.weak || 0} weak</div></div>
        <div className="stat"><div className="label">Course mastery</div><div className="value">{readiness === null ? '–' : `${Math.round(readiness * 100)}%`}</div><div className="sub">model estimate, all topics</div></div>
        <div className="stat"><div className="label">Recent accuracy</div><div className="value">{recentAcc === null ? '–' : `${Math.round(recentAcc * 100)}%`}</div><div className="sub">last {recent.length} answers</div></div>
      </div>

      {!data && !err && <div className="card card-pad muted">Calculating your mastery…</div>}

      {data && (
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <h2>Mastery map</h2>
              <div className="legend">
                <span><i style={{ background: 'var(--solid)' }} />Solid ≥ 80%</span>
                <span><i style={{ background: 'var(--shaky)' }} />Shaky 60–80%</span>
                <span><i style={{ background: 'var(--weak)' }} />Weak &lt; 60%</span>
                <span><i style={{ background: 'var(--new)' }} />Not started</span>
              </div>
            </div>
            <div className="card-body">
              <p className="hint" style={{ marginBottom: 10 }}>Arrows run from prerequisites to the topics that build on them. Select a topic to practise it.</p>
              <MasteryMap topics={course.topics} mastery={data.mastery} onPick={n => study([n])} />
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
                          <div className="topic-sub">{m.reviews} answer{m.reviews === 1 ? '' : 's'}</div>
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

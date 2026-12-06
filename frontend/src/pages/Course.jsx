import { useEffect, useState } from 'react'
import { getMastery } from '../api.js'
import { today, topicsWithReviews } from '../store.js'
import MasteryMap from '../components/MasteryMap.jsx'
import { go } from '../App.jsx'

const STATUS = { solid: 'Solid', shaky: 'Shaky', weak: 'Weak', new: 'Not started' }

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

  return (
    <>
      <div className="course-head">
        <div>
          <h1>{course.title}</h1>
          <p className="muted">
            Exam on{' '}
            <input type="date" value={course.examDate} min={today()}
              onChange={e => store.updateCourse(course.id, c => ({ ...c, examDate: e.target.value }))} />
            {data && <> · <b>{data.days_left}</b> day{data.days_left === 1 ? '' : 's'} left</>}
          </p>
        </div>
        {todayPlan && (
          <button className="primary big" onClick={() => study(todayPlan.topics.map(t => t.name))}>
            Start today's session ({todayPlan.topics.length} topic{todayPlan.topics.length === 1 ? '' : 's'})
          </button>
        )}
      </div>
      {err && <p className="error">{err}</p>}
      {!data && !err && <p className="muted">Loading your mastery map…</p>}

      {data && (
        <>
          <div className="pills">
            {['solid', 'shaky', 'weak', 'new'].map(s => (
              <span key={s} className={`pill ${s}`}>{counts[s] || 0} {STATUS[s].toLowerCase()}</span>
            ))}
          </div>

          <section className="card">
            <h2>Topic mastery map</h2>
            <p className="muted small">Arrows point from prerequisites to the topics that build on them. Click a topic to practise it.</p>
            <MasteryMap topics={course.topics} mastery={data.mastery} onPick={n => study([n])} />
          </section>

          <div className="two-col">
            <section className="card">
              <h2>Topics</h2>
              <table className="topics">
                <thead><tr><th>Topic</th><th title="TopicTrace's predicted probability that you answer the next question on this topic correctly">Next-answer chance</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {data.mastery.map(m => (
                    <tr key={m.name}>
                      <td>{m.name}<div className="muted small">{m.reviews} answer{m.reviews === 1 ? '' : 's'}</div></td>
                      <td>
                        {m.status === 'new' ? <span className="muted small" title="TopicTrace's prior for a topic you haven't practised yet, based on your other answers">~{Math.round(m.p_now * 100)}% (not started)</span> : (
                          <div className="bar" title={'Predicted by TopicTrace. Most influenced by: ' + (m.evidence || []).map(i => course.history[i]).filter(Boolean).map(h => `${h.topic} (${h.correct ? 'right' : 'wrong'})`).join(', ')}>
                            <div className={`fill ${m.status}`} style={{ width: `${m.p_now * 100}%` }} />
                            <span>{Math.round(m.p_now * 100)}%</span>
                          </div>
                        )}
                      </td>
                      <td><span className={`pill ${m.status}`}>{STATUS[m.status]}</span></td>
                      <td><button className="ghost" onClick={() => study([m.name])}>Practise</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card">
              <h2>Plan until the exam</h2>
              {data.schedule.length === 0 && <p className="muted">Nothing scheduled.</p>}
              <ol className="plan">
                {data.schedule.slice(0, 7).map(d => (
                  <li key={d.date} className={d.date === today() ? 'today' : ''}>
                    <b>{d.date === today() ? 'Today' : new Date(d.date + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</b>
                    <ul>{d.topics.map(t => <li key={t.name}>{t.name} <span className="muted small">· {t.reason}</span></li>)}</ul>
                  </li>
                ))}
              </ol>
              {data.schedule.length > 7 && <p className="muted small">…and {data.schedule.length - 7} more days. The plan updates after every session.</p>}
            </section>
          </div>
        </>
      )}
    </>
  )
}

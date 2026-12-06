// Exam formats: what students can pick, how a session is mixed, and how written answers are marked.
export const FORMATS = [
  { id: 'mcq', label: 'Multiple choice', short: 'MCQ', desc: 'Pick the right option. Practise spotting traps between similar ideas.', field: 'quiz' },
  { id: 'short', label: 'Short answer', short: 'Short', desc: '2–4 sentence answers. Practise exact definitions and key terms.', field: 'short_answer' },
  { id: 'long', label: 'Long answer', short: 'Long', desc: 'Essays and explanations. Practise structure and covering every marking point.', field: 'long_answer' },
]
export const FORMAT = Object.fromEntries(FORMATS.map(f => [f.id, f]))
export const ALL_FORMATS = FORMATS.map(f => f.id)
export const formatsOf = c => (Array.isArray(c?.formats) && c.formats.length ? c.formats : ['mcq'])
export const formatLabel = fs => fs.map(f => FORMAT[f]?.short).join(' + ')

// Questions per topic in one session, by how many formats the exam has.
const MIX = { 1: { mcq: 3, short: 3, long: 1 }, 2: { mcq: 2, short: 2, long: 1 }, 3: { mcq: 2, short: 1, long: 1 } }
const KIND = { mcq: 'quiz', short: 'short', long: 'long' }

// Recent accuracy per format (written answers count their fraction of marking points).
export function formatStats(course) {
  return formatsOf(course).map(f => {
    const hs = course.history.filter(h => h.kind === KIND[f]).slice(-20)
    const acc = hs.length ? hs.reduce((a, h) => a + (h.score ?? (h.correct ? 1 : 0)), 0) / hs.length : null
    const n = course.topics.reduce((a, t) => a + (t[FORMAT[f].field] || []).length, 0)
    return { f, acc, n, answered: hs.length }
  })
}

// The format to drill harder: the weakest one below 70%, once there are a few answers in it.
export function focusFormat(course) {
  const s = formatStats(course).filter(x => x.answered >= 3 && x.acc < 0.7).sort((a, b) => a.acc - b.acc)
  return formatsOf(course).length > 1 && s.length ? s[0].f : null
}

export const sessionMix = course => {
  const fs = formatsOf(course)
  const m = MIX[fs.length] || MIX[3]
  const mix = { cards: fs.length === 1 && fs[0] === 'long' ? 2 : 3, ...Object.fromEntries(fs.map(f => [f, m[f]])) }
  const focus = focusFormat(course)
  if (focus) mix[focus] += 1 // one extra question per topic in the weakest format
  return mix
}

// Which chosen formats have no questions in this course yet.
export const missingFormats = c => formatsOf(c).filter(f => !c.topics.some(t => (t[FORMAT[f].field] || []).length))

// Written answers pass at 60% of the marking points, the usual "secure" grade.
export const PASS = 0.6

// Offline fallback when AI marking isn't available: a key point counts as covered
// when most of its content words (or their stems) appear in the answer.
const STOP = new Set('the a an and or of to in on for with by is are be as at from that this it its into which their they them how what why when where between using use used each other than then also more most such can may must should'.split(' '))
const stems = s => (s.toLowerCase().match(/[a-z0-9^]+/g) || []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5))
export function localMark(answer, points) {
  const have = new Set(stems(answer))
  return points.map(p => {
    const need = stems(p)
    if (!need.length) return false
    return need.filter(w => have.has(w)).length / need.length >= 0.5
  })
}

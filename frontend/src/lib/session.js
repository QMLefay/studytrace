// Session planning: how many items each topic gets, and which ones, so practice scales with the
// topic and never repeats a question while unseen ones exist.
import { FORMAT, formatsOf, focusFormat } from './formats.js'

const MIX = { 1: { mcq: 4, short: 3, long: 1 }, 2: { mcq: 3, short: 2, long: 1 }, 3: { mcq: 2, short: 2, long: 1 } }
const KIND = { mcq: 'quiz', short: 'short', long: 'long' }
const SIZE = { small: 0.7, medium: 1, large: 1.4 }
const WEIGHT = { 1: 0.8, 2: 1, 3: 1.3 }

// Bigger, more important and weaker topics get longer practice.
export function topicFactor(course, t) {
  const recent = course.history.filter(h => h.topic === t.name).slice(-10)
  const acc = recent.length >= 3 ? recent.reduce((a, h) => a + (h.score ?? (h.correct ? 1 : 0)), 0) / recent.length : null
  const weak = acc === null ? 1 : acc < 0.6 ? 1.3 : acc > 0.85 ? 0.7 : 1
  return (SIZE[t.size] || 1) * (WEIGHT[t.weight] || 1) * weak
}

export function topicNeeds(course, t) {
  const fs = formatsOf(course)
  const base = MIX[fs.length] || MIX[3]
  const focus = focusFormat(course)
  const k = topicFactor(course, t)
  const out = { card: Math.max(2, Math.round((fs.length === 1 && fs[0] === 'long' ? 2 : 3) * k)) }
  for (const f of fs) out[KIND[f]] = Math.max(1, Math.round((base[f] + (f === focus ? 1 : 0)) * k))
  return out
}

const FIELD = { card: 'flashcards', quiz: 'quiz', short: 'short_answer', long: 'long_answer' }
const seenItems = course => {
  const last = {}
  course.history.forEach((h, i) => { if (h.item) last[h.item] = i })
  return last
}

// Which topics have too few unseen questions for this session, and how many new ones to ask for.
export function topUpRequest(course, names) {
  const last = seenItems(course)
  const req = []
  for (const name of names) {
    const t = course.topics.find(x => x.name === name)
    if (!t) continue
    const need = topicNeeds(course, t)
    const counts = {}
    for (const f of formatsOf(course)) {
      const kind = KIND[f]
      const list = t[FIELD[kind]] || []
      const unseen = list.filter((_, i) => last[`${name}::${kind}::${i}`] === undefined).length
      if (unseen < need[kind]) counts[f] = Math.min(10, Math.max(need[kind] * 2 - unseen, kind === 'long' ? 2 : 4))
    }
    if (Object.keys(counts).length) {
      const existing = formatsOf(course).flatMap(f => (t[FORMAT[f].field] || []).map(q => q.question.slice(0, 300)))
      req.push({ name, counts, existing: existing.slice(-150) })
    }
  }
  return req
}

// Add generated questions to their topics (appending keeps existing item ids stable).
export function mergeQuestions(course, byTopic) {
  return {
    ...course,
    topics: course.topics.map(t => {
      const add = byTopic[t.name]
      if (!add) return t
      const u = { ...t }
      for (const [k, v] of Object.entries(add)) {
        const have = new Set((t[k] || []).map(q => q.question.trim().toLowerCase()))
        u[k] = [...(t[k] || []), ...v.filter(q => !have.has(q.question.trim().toLowerCase()))]
      }
      return u
    }),
  }
}

const shuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(p => p[1])
const ORDER = { card: 0, quiz: 1, short: 2, long: 3 }

// Unseen questions first (in random order), then the least recently seen. Flashcards are
// meant to come back (spaced repetition), so they go least-recently-seen first.
export function buildSession(course, names) {
  const last = seenItems(course)
  const items = []
  for (const name of names) {
    const t = course.topics.find(x => x.name === name)
    if (!t) continue
    const need = topicNeeds(course, t)
    for (const [kind, n] of Object.entries(need)) {
      const all = (t[FIELD[kind]] || []).map((x, i) => ({ ...x, kind, topic: name, item: `${name}::${kind}::${i}` }))
      const unseen = shuffle(all.filter(x => last[x.item] === undefined))
      const seen = all.filter(x => last[x.item] !== undefined).sort((a, b) => last[a.item] - last[b.item])
      items.push(...(kind === 'card' ? [...unseen, ...seen] : [...unseen, ...seen]).slice(0, n))
    }
  }
  return shuffle(items).sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
}

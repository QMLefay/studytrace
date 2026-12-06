// Tiny retrieval over the student's own notes: split into passages, rank by keyword overlap
// (idf-weighted) with the question, and return the best few as grounding for an explanation.
const STOP = new Set('the a an and or of to in on for with by is are be as at from that this it its into which their they them how what why when where between using use used each other than then also more most such can may must should does do not no yes which who whom whose will would could there these those been being has have had was were if but so'.split(' '))
const terms = s => (s.toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 6))

function passages(text, size = 700) {
  const paras = text.split(/\n\s*\n|(?=\[[^\]]*(?:page|slide)[^\]]*\])/i).map(p => p.trim()).filter(Boolean)
  const out = []
  let cur = ''
  for (const p of paras) {
    if (cur && cur.length + p.length > size) { out.push(cur); cur = '' }
    cur = cur ? cur + '\n' + p : p
    while (cur.length > size * 1.6) { // split long passages at a sentence end
      const cut = Math.max(cur.lastIndexOf('. ', size), cur.lastIndexOf('\n', size), size / 2) + 1
      out.push(cur.slice(0, cut).trim()); cur = cur.slice(cut).trim()
    }
  }
  if (cur) out.push(cur)
  return out
}

export function relevantNotes(course, topic, query, maxChars = 6000) {
  const t = course.topics.find(x => x.name === topic)
  const fallback = t ? [t.summary, ...(t.flashcards || []).map(c => `${c.front}: ${c.back}`)].filter(Boolean).join('\n') : ''
  if (!course.sourceText) return fallback.slice(0, maxChars)
  const ps = passages(course.sourceText)
  const docs = ps.map(p => new Set(terms(p)))
  const df = {}
  docs.forEach(d => d.forEach(w => { df[w] = (df[w] || 0) + 1 }))
  const q = terms(`${query} ${topic} ${topic}`)
  const scored = docs.map((d, i) => ({ i, s: q.reduce((a, w) => a + (d.has(w) ? Math.log(1 + ps.length / df[w]) : 0), 0) }))
    .filter(x => x.s > 0).sort((a, b) => b.s - a.s)
  let out = '', used = 0
  for (const { i } of scored) {
    if (used + ps[i].length > maxChars) break
    out += (out ? '\n---\n' : '') + ps[i]; used += ps[i].length
    if (out.split('\n---\n').length >= 5) break
  }
  return out || fallback.slice(0, maxChars)
}

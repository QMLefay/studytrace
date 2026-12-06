async function call(path, opts) {
  const r = await fetch(path, opts)
  let body = null
  try { body = await r.json() } catch { /* not JSON */ }
  if (!r.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `Request failed (${r.status})`)
  return body
}

const post = (path, data, geminiKey) => call(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(geminiKey ? { 'X-Gemini-Key': geminiKey } : {}) },
  body: JSON.stringify(data),
})

export async function uploadCourse(file, geminiKey, formats, onStage = () => {}) {
  onStage('Reading your file')
  const { extractText } = await import('./extract.js') // loaded only when needed (pdf.js is large)
  const text = (await extractText(file)).trim()
  onStage('Finding topics and writing exam questions')
  if (text.length < 200) throw new Error("Couldn't find enough text in that file. Scanned PDFs without a text layer aren't supported yet.")
  return post('/api/course', { text: text.slice(0, 120000), filename: file.name, formats }, geminiKey)
}

// New questions written from the course's own topics and flashcards: for a newly chosen exam
// format, or fresh ones when a topic runs out of unseen questions.
// requests: optional [{name, counts: {format: n}, existing: [question]}] to limit topics and counts.
export async function addQuestions(course, formats, geminiKey, requests = null) {
  const want = requests ? Object.fromEntries(requests.map(r => [r.name, r])) : null
  const topics = course.topics.filter(t => !want || want[t.name]).map(t => ({
    name: t.name, summary: (t.summary || '').slice(0, 4000),
    flashcards: (t.flashcards || []).slice(0, 30).map(c => ({ front: c.front.slice(0, 2000), back: c.back.slice(0, 4000) })),
    ...(want ? { counts: want[t.name].counts, existing: want[t.name].existing } : {}),
  }))
  const chunks = [] // a few topics per request keeps each response fast; chunks run in parallel
  for (let i = 0; i < topics.length; i += 5) chunks.push(topics.slice(i, i + 5))
  const results = await Promise.all(chunks.map(c => post('/api/questions', { formats, topics: c }, geminiKey)))
  return { topics: Object.assign({}, ...results.map(r => r.topics)) }
}

export const gradeAnswer = (q, answer, geminiKey) =>
  post('/api/grade', { question: q.question, key_points: q.key_points, answer: answer.slice(0, 8000) }, geminiKey)

export const getMastery = payload => post('/api/mastery', payload)

export const getModelCard = () => call('/api/model-card')

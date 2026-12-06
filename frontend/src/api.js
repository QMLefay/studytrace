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

// Questions for a newly chosen exam format, written from the course's own topics and flashcards.
export const addQuestions = (course, formats, geminiKey) => post('/api/questions', {
  formats,
  topics: course.topics.slice(0, 40).map(t => ({
    name: t.name, summary: (t.summary || '').slice(0, 4000),
    flashcards: (t.flashcards || []).slice(0, 30).map(c => ({ front: c.front.slice(0, 2000), back: c.back.slice(0, 4000) })),
  })),
}, geminiKey)

export const gradeAnswer = (q, answer, geminiKey) =>
  post('/api/grade', { question: q.question, key_points: q.key_points, answer: answer.slice(0, 8000) }, geminiKey)

export const getMastery = payload => post('/api/mastery', payload)

export const getModelCard = () => call('/api/model-card')

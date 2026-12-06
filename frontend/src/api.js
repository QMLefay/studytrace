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

const toBase64 = blob => new Promise((res, rej) => {
  const r = new FileReader()
  r.onload = () => res(String(r.result).split(',')[1])
  r.onerror = rej
  r.readAsDataURL(blob)
})

// Read scanned pages and photos with the AI, a few pages per request (keeps each request small).
async function readScans(scans, geminiKey, onStage) {
  const out = {}
  const batches = []
  let cur = [], size = 0
  for (const s of scans) {
    if (cur.length && (cur.length >= 4 || size + s.blob.size > 2.6e6)) { batches.push(cur); cur = []; size = 0 }
    cur.push(s); size += s.blob.size
  }
  if (cur.length) batches.push(cur)
  let done = 0
  const run = async batch => {
    const images = await Promise.all(batch.map(async s => ({ label: s.label, mime: 'image/jpeg', data: await toBase64(s.blob) })))
    const r = await post('/api/ocr', { images }, geminiKey)
    batch.forEach((s, k) => { out[s.label] = r.pages[k] || '' })
    done += batch.length
    onStage(`Reading handwriting and scanned pages (${done} of ${scans.length})`)
  }
  onStage(`Reading handwriting and scanned pages (0 of ${scans.length})`)
  for (let k = 0; k < batches.length; k += 3) await Promise.all(batches.slice(k, k + 3).map(run))
  return out
}

export async function uploadCourse(files, geminiKey, formats, onStage = () => {}) {
  files = Array.isArray(files) ? files : [files]
  onStage(files.length > 1 ? `Reading ${files.length} files` : 'Reading your file')
  const { extractMaterial } = await import('./extract.js') // loaded only when needed (pdf.js is large)
  const parts = []
  for (const f of files) parts.push(await extractMaterial(f))
  const scans = parts.flatMap(p => p.scans)
  let text = parts.map(p => p.text).join('\n\n')
  if (scans.length) {
    const read = await readScans(scans, geminiKey, onStage)
    text = text.replace(/\{\{scan:([^}]*)\}\}/g, (_, label) => `[${label}]\n${read[label] || ''}`)
  }
  text = text.trim()
  const file = { name: files.map(f => f.name).join(', ').slice(0, 250) }
  onStage('Finding topics and writing exam questions')
  if (text.length < 200) throw new Error("Couldn't find enough readable material. Try clearer photos, or add more pages.")
  const course = await post('/api/course', { text: text.slice(0, 120000), filename: file.name, formats }, geminiKey)
  return { ...course, sourceText: text.slice(0, 120000) } // kept on this device to ground explanations
}

export const explainMistake = (payload, geminiKey) => post('/api/explain', payload, geminiKey)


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

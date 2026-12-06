async function call(path, opts) {
  const r = await fetch(path, opts)
  let body = null
  try { body = await r.json() } catch { /* not JSON */ }
  if (!r.ok) throw new Error(body?.detail || `Request failed (${r.status})`)
  return body
}

export async function uploadCourse(file, geminiKey, onStage = () => {}) {
  onStage('Reading your file')
  const { extractText } = await import('./extract.js') // loaded only when needed (pdf.js is large)
  const text = (await extractText(file)).trim()
  onStage('Finding topics and writing questions')
  if (text.length < 200) throw new Error("Couldn't find enough text in that file. Scanned PDFs without a text layer aren't supported yet.")
  return call('/api/course', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(geminiKey ? { 'X-Gemini-Key': geminiKey } : {}) },
    body: JSON.stringify({ text: text.slice(0, 120000), filename: file.name }),
  })
}

export function getMastery(payload) {
  return call('/api/mastery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}

export const getModelCard = () => call('/api/model-card')

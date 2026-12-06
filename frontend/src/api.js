async function call(path, opts) {
  const r = await fetch(path, opts)
  let body = null
  try { body = await r.json() } catch { /* not JSON */ }
  if (!r.ok) throw new Error(body?.detail || `Request failed (${r.status})`)
  return body
}

export function uploadCourse(file, geminiKey) {
  const fd = new FormData()
  fd.append('file', file)
  return call('/api/course', { method: 'POST', body: fd, headers: geminiKey ? { 'X-Gemini-Key': geminiKey } : {} })
}

export function getMastery(payload) {
  return call('/api/mastery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}

export const getModelCard = () => call('/api/model-card')

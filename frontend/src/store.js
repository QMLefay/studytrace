// App state: courses + settings, kept only in this browser (see lib/db.js).
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadState, onOtherTabSave, requestPersistence, saveState, snapshot } from './lib/db.js'
import { openSecret, sealSecret } from './lib/crypto.js'

const EMPTY = { courses: [], settings: { perDay: 4, geminiKeySealed: '' } }

function normalize(s) {
  const st = { ...EMPTY, ...(s || {}) }
  st.settings = { ...EMPTY.settings, ...(st.settings || {}) }
  st.courses = Array.isArray(st.courses) ? st.courses.filter(c => c && c.id && Array.isArray(c.topics)) : []
  st.courses.forEach(c => {
    if (!Array.isArray(c.history)) c.history = []
    if (!Array.isArray(c.formats) || !c.formats.length) c.formats = ['mcq'] // older courses only had multiple choice
  })
  return st
}

export function useStore() {
  const [state, setStateRaw] = useState(null) // null while loading
  const [geminiKey, setGeminiKeyRaw] = useState('')
  const pending = useRef(null)
  const timer = useRef(null)

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (pending.current) {
      const s = pending.current
      pending.current = null
      return saveState(s)
    }
  }, [])

  // initial load + migration of the old plain-text key
  useEffect(() => {
    let alive = true
    ;(async () => {
      const loaded = normalize(await loadState())
      const legacyKey = loaded.settings.geminiKey
      if (legacyKey) {
        loaded.settings.geminiKeySealed = await sealSecret(legacyKey)
        delete loaded.settings.geminiKey
      }
      const raw = await loadState()
      if (raw && (raw.schema !== 2 || legacyKey)) {
        // migrate older data: write it to the new stores *before* dropping the old copy
        await saveState(loaded)
        try { localStorage.removeItem('studytrace.v1') } catch { /* ignore */ }
      }
      const key = await openSecret(loaded.settings.geminiKeySealed)
      if (alive) { setStateRaw(loaded); setGeminiKeyRaw(key) }
    })()
    return () => { alive = false }
  }, [])

  // another tab saved newer data: reload instead of overwriting it later
  useEffect(() => onOtherTabSave(async () => {
    pending.current = null
    setStateRaw(normalize(await loadState()))
  }), [])

  // never lose the last edit when the tab is closed or hidden
  useEffect(() => {
    const onHide = () => flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => { window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onHide) }
  }, [flush])

  const setState = useCallback(fn => {
    setStateRaw(prev => {
      const next = normalize(typeof fn === 'function' ? fn(prev) : fn)
      pending.current = next
      clearTimeout(timer.current)
      timer.current = setTimeout(flush, 300)
      return next
    })
  }, [flush])

  const updateCourse = useCallback((id, fn) =>
    setState(s => ({ ...s, courses: s.courses.map(c => (c.id === id ? fn(c) : c)) })), [setState])

  const setGeminiKey = useCallback(async key => {
    setGeminiKeyRaw(key)
    const sealed = await sealSecret(key)
    setState(s => ({ ...s, settings: { ...s.settings, geminiKeySealed: sealed } }))
  }, [setState])

  const addCourse = useCallback(course => {
    setState(s => ({ ...s, courses: [course, ...s.courses] }))
    requestPersistence() // ask the browser to protect the data once there's something to protect
  }, [setState])

  const takeSnapshot = useCallback(async reason => { await flush(); if (state) await snapshot(state, reason) }, [flush, state])

  return { state, setState, updateCourse, addCourse, geminiKey, setGeminiKey, takeSnapshot, flush }
}

export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

export function newCourse(course, examDate, formats) {
  return {
    id: crypto.randomUUID().slice(0, 8),
    createdAt: new Date().toISOString(),
    examDate,
    title: course.course_title,
    source: course.source || '',
    sourceText: course.sourceText || '', // the notes' text, for explanations grounded in them
    formats: formats || course.formats || ['mcq'],
    topics: course.topics,
    history: [], // [{topic, correct, t, kind, item, score?}]
  }
}

export function topicsWithReviews(course) {
  return course.topics.map(t => ({
    name: t.name,
    prerequisites: t.prerequisites || [],
    weight: [1, 2, 3].includes(t.weight) ? t.weight : 2,
    reviews: course.history.filter(h => h.topic === t.name).map(h => ({ t: h.t, correct: h.correct })),
  }))
}

export function validateCourses(courses) {
  if (!Array.isArray(courses)) throw new Error('This file does not contain StudyTrace courses.')
  for (const c of courses) {
    if (!c?.id || !c?.title || !Array.isArray(c?.topics) || !Array.isArray(c?.history))
      throw new Error('This file does not look like a StudyTrace backup.')
  }
  return courses
}

// All progress lives in the browser (localStorage). No accounts, no server database.
import { useEffect, useState } from 'react'

const KEY = 'studytrace.v1'
const empty = { courses: [], settings: { geminiKey: '', perDay: 4 } }

export function load() {
  try { return { ...empty, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return empty }
}

export function useStore() {
  const [state, setState] = useState(load)
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(state)) }, [state])
  const updateCourse = (id, fn) =>
    setState(s => ({ ...s, courses: s.courses.map(c => (c.id === id ? fn(c) : c)) }))
  return { state, setState, updateCourse }
}

export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

export function newCourse(course, examDate) {
  return {
    id: Math.random().toString(36).slice(2, 10),
    createdAt: new Date().toISOString(),
    examDate,
    title: course.course_title,
    source: course.source || '',
    topics: course.topics,
    history: [], // [{topic, correct, t, kind}]
  }
}

export function topicsWithReviews(course) {
  return course.topics.map(t => ({
    name: t.name,
    prerequisites: t.prerequisites || [],
    reviews: course.history.filter(h => h.topic === t.name).map(h => ({ t: h.t, correct: h.correct })),
  }))
}

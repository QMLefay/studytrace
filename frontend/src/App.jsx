import { useEffect, useState } from 'react'
import { useStore } from './store.js'
import Home from './pages/Home.jsx'
import Course from './pages/Course.jsx'
import Study from './pages/Study.jsx'
import ModelPage from './pages/ModelPage.jsx'
import Settings from './pages/Settings.jsx'

function useHash() {
  const [hash, setHash] = useState(window.location.hash.slice(1) || '/')
  useEffect(() => {
    const on = () => { setHash(window.location.hash.slice(1) || '/'); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

export const go = path => { window.location.hash = path }

export default function App() {
  const store = useStore()
  const hash = useHash()
  const [path, query] = hash.split('?')
  const parts = path.split('/').filter(Boolean)
  const params = new URLSearchParams(query || '')
  const course = parts[1] ? store.state.courses.find(c => c.id === parts[1]) : null

  let page
  if (parts[0] === 'course' && course) page = <Course course={course} store={store} />
  else if (parts[0] === 'study' && course) page = <Study course={course} store={store} topics={params.get('topics')} />
  else if (parts[0] === 'model') page = <ModelPage />
  else if (parts[0] === 'settings') page = <Settings store={store} />
  else page = <Home store={store} />

  return (
    <>
      <header className="nav">
        <a href="#/" className="brand"><span className="logo">✓</span> StudyTrace</a>
        <nav>
          <a href="#/" className="hide-sm">My courses</a>
          <a href="#/model">How it works</a>
          <a href="#/settings">Settings</a>
        </nav>
      </header>
      <main className="container">{page}</main>
      <footer className="footer">
        Free and open source. Your progress stays in this browser. ·{' '}
        <a href="https://github.com/QMLefay/studytrace" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </>
  )
}

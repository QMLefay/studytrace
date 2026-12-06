import { useEffect, useState } from 'react'
import { useStore } from './store.js'
import Home from './pages/Home.jsx'
import Course from './pages/Course.jsx'
import Study from './pages/Study.jsx'
import ModelPage from './pages/ModelPage.jsx'
import Settings from './pages/Settings.jsx'
import Icon, { Logo } from './components/Icon.jsx'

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

  let page
  if (!store.state) page = <div className="loading-screen">Loading your courses…</div>
  else {
    const course = parts[1] ? store.state.courses.find(c => c.id === parts[1]) : null
    if (parts[0] === 'course' && course) page = <Course course={course} store={store} />
    else if (parts[0] === 'study' && course) page = <Study course={course} store={store} topics={params.get('topics')} />
    else if (parts[0] === 'model') page = <ModelPage />
    else if (parts[0] === 'settings') page = <Settings store={store} />
    else page = <Home store={store} />
  }
  const active = p => ((parts[0] || '') === p ? 'active' : '')

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="#/" className="brand"><Logo /> StudyTrace</a>
          <nav className="nav">
            <a href="#/" className={`hide-sm ${active('')}`}>Courses</a>
            <a href="#/model" className={active('model')}>How it works</a>
            <a href="#/settings" className={active('settings')}>Settings</a>
          </nav>
        </div>
      </header>
      <main className="container">{page}</main>
      <footer className="footer">
        <div className="footer-inner">
          <span>Free and open source. Your progress is stored only in this browser.</span>
          <span className="row" style={{ gap: 18 }}>
            <a href="#/model">Model &amp; evaluation</a>
            <a href="https://github.com/QMLefay/studytrace" target="_blank" rel="noreferrer"><Icon name="github" size={15} /> Source</a>
          </span>
        </div>
      </footer>
    </>
  )
}

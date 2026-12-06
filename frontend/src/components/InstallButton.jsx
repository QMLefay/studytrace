import { useEffect, useState } from 'react'
import Icon from './Icon.jsx'

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)

// "Install app": uses the browser's own install prompt where there is one (Chrome, Edge, Android);
// on iPhone and iPad it explains Share → Add to Home Screen.
export function useInstall() {
  const [prompt, setPrompt] = useState(() => window.__installPrompt || null)
  const [installed, setInstalled] = useState(standalone())
  useEffect(() => {
    const on = () => setPrompt(window.__installPrompt)
    const done = () => { setInstalled(true); setPrompt(null) }
    window.addEventListener('installable', on)
    window.addEventListener('appinstalled', done)
    return () => { window.removeEventListener('installable', on); window.removeEventListener('appinstalled', done) }
  }, [])
  const install = async () => {
    if (!prompt) return false
    prompt.prompt()
    const r = await prompt.userChoice
    window.__installPrompt = null
    setPrompt(null)
    return r.outcome === 'accepted'
  }
  return { canPrompt: !!prompt, installed, ios: isIOS(), install }
}

export default function InstallButton({ compact = false }) {
  const { canPrompt, installed, install } = useInstall()
  if (installed || !canPrompt) return null
  return (
    <button className={compact ? 'theme-toggle' : 'btn'} onClick={install} title="Install StudyTrace as an app" aria-label="Install app">
      <Icon name="download" size={compact ? 17 : 16} />{!compact && ' Install app'}
    </button>
  )
}

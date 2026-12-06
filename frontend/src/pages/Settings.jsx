import { useEffect, useRef, useState } from 'react'
import { useInstall } from '../components/InstallButton.jsx'
import Icon from '../components/Icon.jsx'
import { listSnapshots, requestPersistence, storageStatus } from '../lib/db.js'
import { decryptBackup, encryptBackup, isEncryptedBackup } from '../lib/crypto.js'
import { validateCourses } from '../store.js'

const fmtBytes = b => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)
const fmtTime = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function PassphraseModal({ mode, onSubmit, onClose }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    if (mode === 'export' && p1.length < 8) return setErr('Use at least 8 characters.')
    if (mode === 'export' && p1 !== p2) return setErr("The passphrases don't match.")
    setBusy(true); setErr('')
    try { await onSubmit(p1) } catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <div className="modal-back" onClick={onClose}>
      <form className="card modal stack" style={{ gap: 14 }} onClick={e => e.stopPropagation()} onSubmit={submit} role="dialog" aria-modal="true">
        <div>
          <h2>{mode === 'export' ? 'Encrypt your backup' : 'Unlock backup'}</h2>
          <p className="muted small">
            {mode === 'export'
              ? 'Your backup will be encrypted with AES-256. Without this passphrase it cannot be opened, so keep it somewhere safe.'
              : 'Enter the passphrase you chose when you made this backup.'}
          </p>
        </div>
        <label className="field"><span>Passphrase</span>
          <input className="input" type="password" autoFocus autoComplete="new-password" value={p1} onChange={e => setP1(e.target.value)} /></label>
        {mode === 'export' && (
          <label className="field"><span>Confirm passphrase</span>
            <input className="input" type="password" autoComplete="new-password" value={p2} onChange={e => setP2(e.target.value)} /></label>
        )}
        {err && <div className="alert alert-error"><Icon name="info" size={16} />{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Working…' : mode === 'export' ? 'Download backup' : 'Restore'}</button>
        </div>
      </form>
    </div>
  )
}

export default function Settings({ store }) {
  const app = useInstall()
  const { state, setState } = store
  const [status, setStatus] = useState(null)
  const [snaps, setSnaps] = useState([])
  const [modal, setModal] = useState(null) // 'export' | {mode:'import', file}
  const [notice, setNotice] = useState(null)
  const [keyDraft, setKeyDraft] = useState(store.geminiKey)
  const fileInput = useRef(null)

  const refresh = async () => { setStatus(await storageStatus()); setSnaps(await listSnapshots()) }
  useEffect(() => { refresh() }, [state.courses.length])

  const setPerDay = v => setState(s => ({ ...s, settings: { ...s.settings, perDay: Math.max(1, Math.min(12, v || 4)) } }))
  const answers = state.courses.reduce((a, c) => a + c.history.length, 0)

  const exportBackup = async pass => {
    const blob = new Blob([JSON.stringify(await encryptBackup({ courses: state.courses, settings: { perDay: state.settings.perDay } }, pass))], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `studytrace-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
    setModal(null)
    setNotice({ kind: 'ok', text: 'Encrypted backup downloaded.' })
  }

  const restoreCourses = async (courses, label) => {
    validateCourses(courses)
    await store.takeSnapshot('before restore')
    setState(s => ({ ...s, courses }))
    setNotice({ kind: 'ok', text: `Restored ${courses.length} course${courses.length === 1 ? '' : 's'} from ${label}.` })
    refresh()
  }

  const onImportFile = async f => {
    if (!f) return
    setNotice(null)
    try {
      const parsed = JSON.parse(await f.text())
      if (isEncryptedBackup(parsed)) setModal({ mode: 'import', file: parsed })
      else await restoreCourses(Array.isArray(parsed) ? parsed : parsed.courses, 'an unencrypted backup')
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof SyntaxError ? 'That file is not a StudyTrace backup.' : e.message })
    }
    fileInput.current.value = ''
  }

  const importEncrypted = async pass => {
    const data = await decryptBackup(modal.file, pass)
    await restoreCourses(data.courses, 'your encrypted backup')
    setModal(null)
  }

  return (
    <div className="settings">
      <div>
        <h1>Settings</h1>
        <p className="muted" style={{ marginTop: 6 }}>Study preferences, your AI key, and how your data is protected.</p>
      </div>
      {notice && <div className={`alert alert-${notice.kind}`}><Icon name={notice.kind === 'ok' ? 'check' : 'info'} size={16} />{notice.text}</div>}

      <section className="card card-pad">
        <h2 style={{ marginBottom: 14 }}>Study</h2>
        <div className="setting-row">
          <div className="text"><h3>Topics per day</h3><p>How many topics your daily plan includes. Each topic is about 6 questions.</p></div>
          <input className="input" style={{ width: 90 }} type="number" min="1" max="12" value={state.settings.perDay} onChange={e => setPerDay(+e.target.value)} />
        </div>
      </section>

      <section className="card card-pad">
        <h2 style={{ marginBottom: 14 }}>App</h2>
        <div className="setting-row">
          <div className="text">
            <h3 className="row" style={{ gap: 8 }}><Icon name="download" size={16} /> Install StudyTrace</h3>
            <p>{app.installed ? 'Installed. It opens in its own window and works offline for practice.'
              : app.ios ? 'On iPhone or iPad: tap Share, then "Add to Home Screen". It then opens like an app and works offline for practice.'
              : 'Add it to your home screen or desktop. It opens in its own window, and flashcards and multiple choice work offline.'}</p>
          </div>
          {!app.installed && app.canPrompt && <button className="btn" onClick={app.install}>Install app</button>}
        </div>
      </section>

      <section className="card card-pad">
        <h2 style={{ marginBottom: 14 }}>AI key</h2>
        <div className="setting-row">
          <div className="text">
            <h3>Your own Gemini API key <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></h3>
            <p>Uploads use a shared free key with an hourly limit. Add your own free key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a> to skip it. The key is encrypted on this device and only sent with your uploads.</p>
          </div>
          <div className="row" style={{ flexWrap: 'nowrap', width: '100%', maxWidth: 360 }}>
            <input className="input" type="password" placeholder="Paste key" autoComplete="off" value={keyDraft} onChange={e => setKeyDraft(e.target.value.trim())} />
            <button className="btn" disabled={keyDraft === store.geminiKey} onClick={async () => { await store.setGeminiKey(keyDraft); setNotice({ kind: 'ok', text: keyDraft ? 'Key saved and encrypted.' : 'Key removed.' }) }}>Save</button>
          </div>
        </div>
      </section>

      <section className="card card-pad">
        <div className="spread" style={{ marginBottom: 14 }}>
          <h2>Data &amp; backups</h2>
          <span className="hint num">{state.courses.length} course{state.courses.length === 1 ? '' : 's'} · {answers} answers{status?.usage ? ` · ${fmtBytes(status.usage)} used` : ''}</span>
        </div>

        <div className="setting-row">
          <div className="text">
            <h3 className="row" style={{ gap: 8 }}><Icon name="shield" size={16} /> Protected storage</h3>
            <p>{status?.persisted
              ? 'Your browser has agreed not to clear StudyTrace data to free up space.'
              : 'Ask your browser not to clear StudyTrace data to free up space. Some browsers grant this automatically once you use the site regularly.'}</p>
          </div>
          {status?.persisted ? <span className="badge solid">On</span>
            : <button className="btn" disabled={!status?.supported} onClick={async () => { const ok = await requestPersistence(); refresh(); setNotice(ok ? { kind: 'ok', text: 'Protected storage turned on.' } : { kind: 'info', text: "Your browser didn't allow it yet. An encrypted backup is the safest option." }) }}>Turn on</button>}
        </div>

        <div className="setting-row">
          <div className="text">
            <h3 className="row" style={{ gap: 8 }}><Icon name="lock" size={16} /> Encrypted backup</h3>
            <p>Download your courses and progress as a file encrypted with your passphrase (AES-256-GCM). Use it to move to another device or browser.</p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => fileInput.current.click()}>Restore</button>
            <button className="btn btn-primary" disabled={!state.courses.length} onClick={() => setModal('export')}><Icon name="download" size={16} /> Back up</button>
            <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => onImportFile(e.target.files[0])} />
          </div>
        </div>

        <div className="setting-row" style={{ display: 'block' }}>
          <div className="text" style={{ maxWidth: 'none', marginBottom: 8 }}>
            <h3 className="row" style={{ gap: 8 }}><Icon name="history" size={16} /> Automatic snapshots</h3>
            <p>A copy of your progress is saved every 10 minutes while you study, and before any delete or restore. The last 20 are kept on this device.</p>
          </div>
          {snaps.length === 0 ? <p className="hint">No snapshots yet.</p> : (
            <div className="snap-list">
              {snaps.map(s => (
                <div className="snap" key={s.at}>
                  <span><span className="num">{fmtTime(s.at)}</span> <span className="muted">· {s.state.courses.length} course{s.state.courses.length === 1 ? '' : 's'} · {s.reason}</span></span>
                  <button className="btn btn-sm" onClick={() => restoreCourses(s.state.courses, `the ${fmtTime(s.at)} snapshot`)}>Restore</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {modal === 'export' && <PassphraseModal mode="export" onSubmit={exportBackup} onClose={() => setModal(null)} />}
      {modal?.mode === 'import' && <PassphraseModal mode="import" onSubmit={importEncrypted} onClose={() => setModal(null)} />}
    </div>
  )
}

export default function Settings({ store }) {
  const { state, setState } = store
  const set = (k, v) => setState(s => ({ ...s, settings: { ...s.settings, [k]: v } }))
  return (
    <div className="card narrow">
      <h1>Settings</h1>
      <label className="block">Topics per day
        <input type="number" min="1" max="12" value={state.settings.perDay}
          onChange={e => set('perDay', Math.max(1, Math.min(12, +e.target.value || 4)))} />
      </label>
      <label className="block">Your own Gemini API key (optional)
        <input type="password" placeholder="Paste key to skip the shared hourly limit" value={state.settings.geminiKey}
          onChange={e => set('geminiKey', e.target.value.trim())} />
      </label>
      <p className="muted small">
        Uploads use a shared free key that has an hourly limit. You can get your own free key at{' '}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>.
        It's saved only in this browser and sent only with your uploads.
      </p>
      <hr />
      <h2>Your data</h2>
      <p className="muted small">Courses and answers are stored in this browser's local storage and never leave your device, except for the files you upload to make a course.</p>
      <div className="row">
        <button className="ghost" onClick={() => {
          const blob = new Blob([JSON.stringify(state.courses, null, 1)], { type: 'application/json' })
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'studytrace-backup.json'; a.click()
        }}>Export backup</button>
        <label className="button ghost">Import backup
          <input type="file" accept=".json" hidden onChange={async e => {
            try { const courses = JSON.parse(await e.target.files[0].text()); setState(s => ({ ...s, courses })) }
            catch { alert('That file is not a StudyTrace backup.') }
          }} />
        </label>
      </div>
    </div>
  )
}

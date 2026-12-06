import { FORMATS } from '../lib/formats.js'
import Icon from './Icon.jsx'

// Multi-select: any combination of the three formats, at least one.
export default function FormatPicker({ value, onChange, compact = false, disabled = false }) {
  const toggle = id => {
    const next = value.includes(id) ? value.filter(f => f !== id) : [...value, id]
    if (next.length) onChange(FORMATS.map(f => f.id).filter(f => next.includes(f)))
  }
  return (
    <div className={`formats ${compact ? 'compact' : ''}`} role="group" aria-label="Exam format">
      {FORMATS.map(f => {
        const on = value.includes(f.id)
        return (
          <button type="button" key={f.id} className={`format ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled}
            onClick={() => toggle(f.id)} title={on && value.length === 1 ? 'Pick at least one format' : undefined}>
            <span className="format-check">{on && <Icon name="check" size={12} />}</span>
            <span className="format-text">
              <b>{f.label}</b>
              {!compact && <span>{f.desc}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}

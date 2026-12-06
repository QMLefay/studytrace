// Layered prerequisite graph: column = prerequisite depth, colour = mastery status.
const COLOR = { solid: 'var(--solid)', shaky: 'var(--shaky)', weak: 'var(--weak)', new: 'var(--new)' }

export default function MasteryMap({ topics, mastery, onPick }) {
  const byName = Object.fromEntries(mastery.map(m => [m.name, m]))
  const names = topics.map(t => t.name)
  const pre = Object.fromEntries(topics.map(t => [t.name, (t.prerequisites || []).filter(p => names.includes(p))]))
  const depth = {}
  const getDepth = (n, seen = new Set()) => {
    if (depth[n] !== undefined) return depth[n]
    if (seen.has(n)) return 0
    seen.add(n)
    return (depth[n] = pre[n].length ? 1 + Math.max(...pre[n].map(p => getDepth(p, seen))) : 0)
  }
  names.forEach(n => getDepth(n))
  const cols = {}
  names.forEach(n => (cols[depth[n]] = cols[depth[n]] || []).push(n))
  const W = 200, H = 58, GX = 56, GY = 14
  const nCols = Object.keys(cols).length
  const maxRows = Math.max(...Object.values(cols).map(c => c.length))
  const width = nCols * W + (nCols - 1) * GX + 4
  const height = maxRows * H + (maxRows - 1) * GY + 4
  const pos = {}
  Object.entries(cols).forEach(([d, list]) => {
    const offset = (height - (list.length * H + (list.length - 1) * GY)) / 2
    list.forEach((n, i) => (pos[n] = { x: 2 + d * (W + GX), y: offset + i * (H + GY) }))
  })
  const clip = s => (s.length > 25 ? s.slice(0, 24) + '…' : s)

  return (
    <div className="map-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="list" aria-label="Topic mastery map"
        style={{ fontFamily: 'var(--font)' }}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L9,5 L0,9" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" />
          </marker>
        </defs>
        {names.flatMap(n => pre[n].map(p => {
          const a = pos[p], b = pos[n]
          const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2
          return <path key={p + '>' + n} d={`M${x1},${y1} C${x1 + GX / 2},${y1} ${x2 - GX / 2},${y2} ${x2 - 3},${y2}`}
            stroke="var(--line-strong)" strokeWidth="1.25" fill="none" markerEnd="url(#arrow)" />
        }))}
        {names.map(n => {
          const m = byName[n] || { status: 'new', p_now: 0.5 }
          const { x, y } = pos[n]
          const pct = m.status === 'new' ? 0 : m.p_now
          return (
            <g key={n} className="node" role="listitem" tabIndex={0} transform={`translate(${x},${y})`}
              aria-label={`${n}: ${m.status === 'new' ? 'not started' : Math.round(m.p_now * 100) + ' percent, ' + m.status}`}
              onClick={() => onPick(n)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick(n))}>
              <title>{n}</title>
              <rect className="box" x="0.5" y="0.5" width={W - 1} height={H - 1} rx="8" fill="var(--surface)" stroke="var(--line-strong)" />
              <text x="14" y="23" fontSize="12.5" fontWeight="600" fill="var(--ink)">{clip(n)}</text>
              <text x="14" y="42" fontSize="11.5" fill="var(--muted)">
                {m.status === 'new' ? 'Not started' : `${Math.round(m.p_now * 100)}% · ${m.status}`}
              </text>
              <rect x="120" y="36" width={W - 134} height="4" rx="2" fill="var(--surface-2)" />
              <rect x="120" y="36" width={(W - 134) * pct} height="4" rx="2" fill={COLOR[m.status]} />
              <circle cx={W - 16} cy="20" r="4" fill={COLOR[m.status]} />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

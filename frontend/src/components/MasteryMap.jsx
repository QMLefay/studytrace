// Layered prerequisite graph: column = prerequisite depth, colour = mastery status.
const COLORS = { solid: '#1f9d55', shaky: '#d69e2e', weak: '#e04848', new: '#9aa5b1' }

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
  const W = 190, H = 64, GX = 70, GY = 22
  const nCols = Object.keys(cols).length
  const maxRows = Math.max(...Object.values(cols).map(c => c.length))
  const width = nCols * W + (nCols - 1) * GX + 20
  const height = maxRows * H + (maxRows - 1) * GY + 20
  const pos = {}
  Object.entries(cols).forEach(([d, list]) => {
    const offset = (height - (list.length * H + (list.length - 1) * GY)) / 2
    list.forEach((n, i) => (pos[n] = { x: 10 + d * (W + GX), y: offset + i * (H + GY) }))
  })
  const clip = s => (s.length > 24 ? s.slice(0, 23) + '…' : s)

  return (
    <div className="map-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Topic mastery map">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="#b8c2cc" />
          </marker>
        </defs>
        {names.flatMap(n => pre[n].map(p => {
          const a = pos[p], b = pos[n]
          const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2
          return <path key={p + '>' + n} d={`M${x1},${y1} C${x1 + GX / 2},${y1} ${x2 - GX / 2},${y2} ${x2 - 2},${y2}`}
            stroke="#b8c2cc" strokeWidth="1.5" fill="none" markerEnd="url(#arrow)" />
        }))}
        {names.map(n => {
          const m = byName[n] || { status: 'new', p_now: 0.5 }
          const { x, y } = pos[n]
          return (
            <g key={n} className="node" onClick={() => onPick(n)} transform={`translate(${x},${y})`}>
              <title>{`${n}\n${m.status === 'new' ? 'Not started' : Math.round(m.p_now * 100) + '% predicted correct'}`}</title>
              <rect width={W} height={H} rx="10" fill="white" stroke={COLORS[m.status]} strokeWidth="2.5" />
              <rect width="8" height={H} rx="4" fill={COLORS[m.status]} />
              <text x="18" y="27" fontSize="13" fontWeight="600" fill="#1f2933">{clip(n)}</text>
              <text x="18" y="47" fontSize="12" fill="#52606d">
                {m.status === 'new' ? 'Not started' : `${Math.round(m.p_now * 100)}% · ${m.status}`}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

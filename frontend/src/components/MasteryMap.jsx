import { useEffect, useRef, useState } from 'react'

// Layered prerequisite graph: layer = prerequisite depth, colour = mastery status.
// Wide screens lay layers out left to right; narrow ones stack them top to bottom,
// so the map always fits the page width and never scrolls sideways.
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
  const wrap = useRef(null)
  const [avail, setAvail] = useState(800)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setAvail(Math.floor(e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const W = 200, H = 58, GX = 56, GY = 14
  const layers = Object.keys(cols).sort((x, y) => x - y).map(d => cols[d])
  const nCols = layers.length
  const maxRows = Math.max(...layers.map(c => c.length))
  const hWidth = nCols * W + (nCols - 1) * GX + 4
  const vertical = hWidth * 0.8 > avail // horizontal would need shrinking too much: stack layers instead
  const pos = {}
  let width, height
  if (!vertical) {
    width = hWidth
    height = maxRows * H + (maxRows - 1) * GY + 4
    layers.forEach((list, d) => {
      const offset = (height - (list.length * H + (list.length - 1) * GY)) / 2
      list.forEach((n, i) => (pos[n] = { x: 2 + d * (W + GX), y: offset + i * (H + GY) }))
    })
  } else {
    const GXV = 12, GYV = 34
    const perRow = Math.max(1, Math.floor((avail + GXV) / (W + GXV)))
    width = Math.max(W + 4, Math.min(perRow, maxRows) * (W + GXV) - GXV + 4)
    let y = 2
    layers.forEach(list => {
      for (let r = 0; r < list.length; r += perRow) {
        const row = list.slice(r, r + perRow)
        const off = (width - (row.length * W + (row.length - 1) * GXV)) / 2
        row.forEach((n, i) => (pos[n] = { x: off + i * (W + GXV), y }))
        y += H + (r + perRow < list.length ? 12 : GYV)
      }
    })
    height = y - GYV + 2
  }
  const clip = s => (s.length > 25 ? s.slice(0, 24) + '…' : s)

  return (
    <div className="map-wrap" ref={wrap}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxWidth: width, display: 'block', margin: '0 auto', fontFamily: 'var(--font)' }} role="list" aria-label="Topic mastery map"
>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L9,5 L0,9" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" />
          </marker>
        </defs>
        {names.flatMap(n => pre[n].map(p => {
          const a = pos[p], b = pos[n]
          const d = vertical
            ? (() => { const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y; const m = (y2 - y1) / 2; return `M${x1},${y1} C${x1},${y1 + m} ${x2},${y2 - m} ${x2},${y2 - 3}` })()
            : (() => { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2; return `M${x1},${y1} C${x1 + GX / 2},${y1} ${x2 - GX / 2},${y2} ${x2 - 3},${y2}` })()
          return <path key={p + '>' + n} d={d}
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

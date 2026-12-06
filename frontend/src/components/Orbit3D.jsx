import { useEffect, useRef } from 'react'

// A small, dependency-free 3D graph on <canvas>: nodes sit on a sphere, related nodes are pulled
// together, and the scene rotates slowly. Drag to turn it; hover a node to read it; click to open.
// Colours come from CSS variables, so it follows the light/dark theme.

const STATUS_VAR = { solid: '--solid', shaky: '--shaky', weak: '--weak', new: '--new' }

function layout(nodes, edges) {
  const n = nodes.length
  const pts = nodes.map((_, i) => { // Fibonacci sphere
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const a = i * Math.PI * (3 - Math.sqrt(5))
    return [Math.cos(a) * r, y, Math.sin(a) * r]
  })
  const idx = Object.fromEntries(nodes.map((d, i) => [d.id, i]))
  const minDist = Math.min(1.1, 3.2 / Math.sqrt(n)) // keep nodes spread over the sphere
  for (let it = 0; it < 80; it++) { // pull connected nodes together, push crowded ones apart
    for (const [a, b] of edges) {
      const i = idx[a], j = idx[b]
      if (i === undefined || j === undefined) continue
      for (let k = 0; k < 3; k++) {
        const d = (pts[j][k] - pts[i][k]) * 0.02
        pts[i][k] += d; pts[j][k] -= d
      }
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = [0, 1, 2].map(k => pts[j][k] - pts[i][k])
      const l = Math.hypot(...d) || 1e-3
      if (l < minDist) {
        const push = (minDist - l) * 0.25 / l
        for (let k = 0; k < 3; k++) { pts[i][k] -= d[k] * push; pts[j][k] += d[k] * push }
      }
    }
    for (const p of pts) { const l = Math.hypot(...p) || 1; p[0] /= l; p[1] /= l; p[2] /= l }
  }
  return pts
}

export default function Orbit3D({ nodes, edges = [], height = 360, labels = true, onPick, autoRotate = true, ariaLabel, stars = 0, radius = 0.36 }) {
  const canvas = useRef(null)
  const state = useRef({ yaw: 0.6, pitch: -0.25, vyaw: 0, drag: null, hover: -1, visible: true })

  useEffect(() => {
    const cv = canvas.current
    const ctx = cv.getContext('2d')
    const pts = layout(nodes, edges)
    const dust = Array.from({ length: stars }, (_, i) => { // faint particles on a larger shell, for depth
      const y = 1 - (2 * (i + 0.5)) / stars, r = Math.sqrt(1 - y * y), a = i * 2.39996
      const k = 1.25 + ((i * 7919) % 100) / 300
      return [Math.cos(a) * r * k, y * k, Math.sin(a) * r * k]
    })
    const idx = Object.fromEntries(nodes.map((d, i) => [d.id, i]))
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const st = state.current
    let raf = 0, w = 0, h = 0, proj = []

    const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = cv.clientWidth; h = cv.clientHeight
      cv.width = w * dpr; cv.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = () => {
      if (!st.drag && autoRotate && !reduce) st.yaw += 0.0025 + st.vyaw
      st.vyaw *= 0.95
      const R = Math.min(w, h) * radius, f = 3.2
      const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw), cp = Math.cos(st.pitch), sp = Math.sin(st.pitch)
      proj = pts.map(([x, y, z]) => {
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy
        const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
        const s = f / (f + z2)
        return { x: w / 2 + x1 * R * s, y: h / 2 + y2 * R * s, z: z2, s }
      })
      const ink = css('--ink'), line = css('--line-strong'), surface = css('--surface')
      ctx.clearRect(0, 0, w, h)

      // particle shell
      const muted = css('--muted')
      ctx.fillStyle = muted
      for (const [x, y, z] of dust) {
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy
        const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
        const s = f / (f + z2)
        ctx.globalAlpha = 0.08 + 0.22 * (1 - (z2 + 1.5) / 3)
        ctx.beginPath(); ctx.arc(w / 2 + x1 * R * s, h / 2 + y2 * R * s, 1.3 * s, 0, Math.PI * 2); ctx.fill()
      }

      // faint orbit rings for depth
      ctx.strokeStyle = line; ctx.lineWidth = 1
      for (const k of [0, 1]) {
        ctx.globalAlpha = 0.25
        ctx.beginPath()
        for (let t = 0; t <= 64; t++) {
          const a = (t / 64) * Math.PI * 2
          let x = Math.cos(a) * 1.08, y = 0, z = Math.sin(a) * 1.08
          if (k) { y = x * 0.5; x *= 0.87 }
          const x1 = x * cy + z * sy, z1 = -x * sy + z * cy
          const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
          const s = f / (f + z2)
          const px = w / 2 + x1 * R * s, py = h / 2 + y2 * R * s
          t ? ctx.lineTo(px, py) : ctx.moveTo(px, py)
        }
        ctx.stroke()
      }

      // edges, fading with depth
      for (const [a, b] of edges) {
        const p = proj[idx[a]], q = proj[idx[b]]
        if (!p || !q) continue
        ctx.globalAlpha = 0.18 + 0.32 * (1 - (p.z + q.z + 2) / 4)
        ctx.strokeStyle = line; ctx.lineWidth = 1.2
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke()
      }

      // nodes back to front
      const order = proj.map((p, i) => i).sort((i, j) => proj[j].z - proj[i].z)
      for (const i of order) {
        const p = proj[i], d = nodes[i]
        const depth = 1 - (p.z + 1) / 2 // 1 = front
        const r = (d.size || 6) * p.s * (i === st.hover ? 1.35 : 1)
        const col = css(STATUS_VAR[d.status] || '--accent')
        ctx.globalAlpha = (0.12 + 0.2 * depth) * (i === st.hover ? 2 : 1) // soft halo
        ctx.fillStyle = col
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2); ctx.fill()
        ctx.globalAlpha = 0.35 + 0.65 * depth
        const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r)
        g.addColorStop(0, surface); g.addColorStop(0.35, col); g.addColorStop(1, col)
        ctx.fillStyle = g
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill()
        if ((labels && depth > 0.62) || i === st.hover) {
          ctx.globalAlpha = i === st.hover ? 1 : (depth - 0.62) * 2.4
          ctx.fillStyle = ink
          ctx.font = `${i === st.hover ? 600 : 500} 12px ${css('--font')}`
          ctx.fillText(d.label, p.x + r + 6, p.y + 4)
        }
      }
      ctx.globalAlpha = 1
      if (st.hover >= 0 && nodes[st.hover].detail) {
        const p = proj[st.hover]
        ctx.font = `500 11.5px ${css('--font')}`
        ctx.fillStyle = css('--muted')
        ctx.fillText(nodes[st.hover].detail, p.x + 14, p.y + 20)
      }
      if (st.visible) raf = requestAnimationFrame(draw)
    }

    const pos = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
    const pick = (x, y) => {
      let best = -1, bd = 18
      proj.forEach((p, i) => { const d = Math.hypot(p.x - x, p.y - y); if (d < bd && p.z < 0.6) { bd = d; best = i } })
      return best
    }
    const down = e => { st.drag = { x: e.clientX, y: e.clientY, moved: 0 }; cv.setPointerCapture(e.pointerId) }
    const move = e => {
      if (st.drag) {
        const dx = e.clientX - st.drag.x, dy = e.clientY - st.drag.y
        st.drag.moved += Math.abs(dx) + Math.abs(dy)
        st.yaw += dx * 0.008; st.pitch = Math.max(-1.2, Math.min(1.2, st.pitch + dy * 0.006))
        st.vyaw = dx * 0.0004
        st.drag.x = e.clientX; st.drag.y = e.clientY
      } else {
        st.hover = pick(...pos(e))
        cv.style.cursor = st.hover >= 0 && onPick ? 'pointer' : 'grab'
      }
    }
    const up = e => {
      const click = st.drag && st.drag.moved < 5
      st.drag = null
      if (click && onPick) { const i = pick(...pos(e)); if (i >= 0) onPick(nodes[i]) }
    }
    const leave = () => { st.hover = -1 }

    resize()
    const ro = new ResizeObserver(resize); ro.observe(cv)
    const io = new IntersectionObserver(([en]) => {
      st.visible = en.isIntersecting
      cancelAnimationFrame(raf)
      if (st.visible) raf = requestAnimationFrame(draw)
    })
    io.observe(cv)
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move)
    cv.addEventListener('pointerup', up); cv.addEventListener('pointerleave', leave)
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect()
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move)
      cv.removeEventListener('pointerup', up); cv.removeEventListener('pointerleave', leave)
    }
  }, [nodes, edges, labels, onPick, autoRotate])

  return <canvas ref={canvas} className="orbit" style={{ height }} role="img" aria-label={ariaLabel || 'Rotating 3D map of topics'} />
}

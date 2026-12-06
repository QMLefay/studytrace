import { useRef } from 'react'

// Gentle 3D tilt toward the pointer. Off for touch and reduced motion (handled in CSS too).
export default function Tilt({ as: Tag = 'div', max = 6, className = '', children, ...rest }) {
  const el = useRef(null)
  const move = e => {
    if (e.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const b = el.current.getBoundingClientRect()
    const x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5
    el.current.style.setProperty('--rx', `${(-y * max).toFixed(2)}deg`)
    el.current.style.setProperty('--ry', `${(x * max).toFixed(2)}deg`)
    el.current.style.setProperty('--gx', `${((x + 0.5) * 100).toFixed(1)}%`)
    el.current.style.setProperty('--gy', `${((y + 0.5) * 100).toFixed(1)}%`)
  }
  const leave = () => { el.current.style.setProperty('--rx', '0deg'); el.current.style.setProperty('--ry', '0deg') }
  return <Tag ref={el} className={`tilt ${className}`} onPointerMove={move} onPointerLeave={leave} {...rest}>{children}</Tag>
}

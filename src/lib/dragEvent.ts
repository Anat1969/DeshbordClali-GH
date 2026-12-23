import type { CalEvent } from '../types'

// יומן גרפי אינטראקטיבי (ענת, 23.12.2026): גוררים אירוע ליום אחר או לשעה אחרת, ומותחים אותו כדי לקבוע משך.
// עובד בעכבר ובמגע. במגע הגרירה מתחילה בלחיצה ארוכה, כדי שגלילה רגילה על אירוע תמשיך לעבוד.
// יעד הגרירה מזוהה לפי data-day על תא. בעמודת שעות יש גם data-grid (גובה שעה בפיקסלים), ובשורת "כל היום" data-allday.

export type MovePatch = { event_date?: string; event_time?: string | null; minutes?: number }
export const SNAP = 15
export const evMinutes = (e: CalEvent) => e.minutes ?? 60
const pad = (n: number) => String(n).padStart(2, '0')
export const hm = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`
export const minOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const snap = (m: number) => Math.round(m / SNAP) * SNAP

export function beginDrag(pe: React.PointerEvent<HTMLElement>, e: CalEvent, mode: 'move' | 'resize', done: (p: MovePatch) => void) {
  if (pe.pointerType === 'mouse' && pe.button !== 0) return
  const block = pe.currentTarget.closest<HTMLElement>('[data-ev]') ?? pe.currentTarget
  const touch = pe.pointerType === 'touch'
  const x0 = pe.clientX
  const y0 = pe.clientY
  const rect = block.getBoundingClientRect()
  const hourPx = Number(block.closest<HTMLElement>('[data-grid]')?.dataset.grid) || 0
  const orig = evMinutes(e)
  if (mode === 'resize') { pe.stopPropagation(); if (!hourPx) return }
  let active = false
  let ghost: HTMLElement | null = null
  let tip: HTMLElement | null = null
  let over: HTMLElement | null = null
  let patch: MovePatch | null = null
  let timer = 0

  const start = () => {
    active = true
    document.body.style.userSelect = 'none'
    tip = document.createElement('div')
    tip.style.cssText = 'position:fixed;z-index:1001;pointer-events:none;background:#111;color:#fff;font:600 13px Heebo,sans-serif;padding:3px 8px;border-radius:6px;white-space:nowrap'
    document.body.append(tip)
    if (mode === 'move') {
      ghost = block.cloneNode(true) as HTMLElement
      ghost.style.cssText += `;position:fixed;inset:auto;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:1000;pointer-events:none;opacity:.9;box-shadow:0 8px 24px rgba(26,43,74,.35);margin:0`
      document.body.append(ghost)
      block.style.opacity = '.3'
    }
  }
  const mark = (el: HTMLElement | null) => {
    if (over === el) return
    if (over) over.style.boxShadow = over.dataset.prevShadow ?? ''
    over = el
    if (el) { el.dataset.prevShadow = el.style.boxShadow; el.style.boxShadow = 'inset 0 0 0 3px #1A2B4A' }
  }
  const noScroll = (t: TouchEvent) => { if (active) t.preventDefault() }

  const move = (m: PointerEvent) => {
    const dx = m.clientX - x0
    const dy = m.clientY - y0
    if (!active) {
      if (Math.hypot(dx, dy) < 6) return
      // במגע, תזוזה לפני שהלחיצה הארוכה הבשילה היא גלילה
      if (touch && mode === 'move') return end(false)
      start()
    }
    if (!tip) return
    tip.style.left = `${m.clientX + 14}px`
    tip.style.top = `${m.clientY + 14}px`
    if (mode === 'resize') {
      const mins = Math.min(1440 - minOf(e.event_time ?? '00:00'), Math.max(SNAP, snap(orig + (dy / hourPx) * 60)))
      block.style.height = `${(mins / 60) * hourPx}px`
      patch = { minutes: mins }
      tip.textContent = `עד ${hm(minOf(e.event_time ?? '00:00') + mins)}`
      return
    }
    ghost!.style.left = `${rect.left + dx}px`
    ghost!.style.top = `${rect.top + dy}px`
    const cell = (document.elementFromPoint(m.clientX, m.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-day]') ?? null
    mark(cell)
    if (!cell) { patch = null; tip.textContent = ''; tip.style.display = 'none'; return }
    tip.style.display = ''
    const day = cell.dataset.day!
    const label = cell.dataset.label ?? ''
    if (cell.dataset.grid) {
      const px = Number(cell.dataset.grid)
      const top = rect.top + dy - cell.getBoundingClientRect().top
      const t = Math.min(1440 - SNAP, Math.max(0, snap((top / px) * 60)))
      patch = { event_date: day, event_time: hm(t) }
      tip.textContent = `${label} ${hm(t)}`
    } else if (cell.dataset.allday) {
      patch = { event_date: day, event_time: null }
      tip.textContent = `${label}, כל היום`
    } else {
      patch = { event_date: day }
      tip.textContent = label
    }
  }

  const end = (commit: boolean) => {
    window.clearTimeout(timer)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    document.removeEventListener('touchmove', noScroll)
    document.body.style.userSelect = ''
    mark(null)
    ghost?.remove()
    tip?.remove()
    block.style.opacity = ''
    if (!active) return
    // אחרי גרירה: הלחיצה שהדפדפן שולח לא פותחת אירוע ולא מוסיפה אחד
    const stop = (c: Event) => { c.stopPropagation(); c.preventDefault() }
    window.addEventListener('click', stop, { capture: true, once: true })
    window.setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 50)
    const same = patch && (patch.event_date ?? e.event_date) === e.event_date
      && (!('event_time' in patch) || (patch.event_time ?? null) === (e.event_time?.slice(0, 5) ?? null))
      && (patch.minutes ?? orig) === orig
    if (commit && patch && !same) done(patch)
    else if (mode === 'resize') block.style.height = ''
  }
  const up = () => end(true)
  const cancel = () => end(false)

  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  document.addEventListener('touchmove', noScroll, { passive: false })
  if (touch && mode === 'move') timer = window.setTimeout(() => { start(); navigator.vibrate?.(15) }, 350)
}

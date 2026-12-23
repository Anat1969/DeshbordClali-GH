import type { PlanItem, PlanKind, SlotUpdate } from './plan'

// שיבוץ אוטומטי של היום (ענת, 23.12.2026): "תוכנית יומית מוגבלת עם זמן, שעה, דחיפות, אבל הכל אוטומטי".
// היום מוגבל בשעות העבודה. פגישות ושעות שענת קבעה נעולות. כל השאר נכנס לזמן הפנוי, הדחוף קודם.
// מה שלא נכנס נשאר בלי שעה, ועובר לבד למחר. בלי בינה ובלי טוקנים.

export const DEF_MIN: Record<PlanKind, number> = { meeting: 60, task: 30, email: 15, focus: 90, other: 30 }
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
export const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const durOf = (i: PlanItem) =>
  i.minutes ?? (i.start_time && i.end_time && toMin(i.end_time) > toMin(i.start_time) ? toMin(i.end_time) - toMin(i.start_time) : DEF_MIN[i.kind])
export const fmtDur = (m: number) => (m < 60 ? `${m} ד'` : m % 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} ש'` : `${m / 60} ש'`)

export interface Hours { from: number; to: number }
const LS = 'yoman_hours_v1'
export function getHours(): Hours {
  try {
    const h = JSON.parse(localStorage.getItem(LS) ?? '') as Hours
    if (h.from >= 0 && h.to <= 24 && h.from < h.to) return h
  } catch { /* ברירת מחדל */ }
  return { from: 8, to: 18 }
}
export const saveHours = (h: Hours) => { try { localStorage.setItem(LS, JSON.stringify(h)) } catch { /* אחסון חסום */ } }

// שורה שהמערכת רשאית לקבוע לה שעה: לא פגישה, לא בוצעה, ואין לה שעה שענת קבעה
const movable = (i: PlanItem) => !i.done && i.kind !== 'meeting' && (!i.start_time || !!i.auto)

// now: דקות מחצות כשזה היום, אחרת null. full: לשבץ הכול מחדש (אחרי דחיפות או משך חדשים).
// בלי full זזות רק שורות בלי שעה ושורות שהשעה שלהן כבר עברה, כדי שהתוכנית לא תקפוץ בכל פתיחה.
export function schedule(items: PlanItem[], o: { hours: Hours; now: number | null; full: boolean }): SlotUpdate[] {
  const end = o.hours.to * 60
  const start = Math.max(o.hours.from * 60, o.now == null ? 0 : Math.ceil(o.now / 15) * 15)
  const move = items.filter((i) => movable(i) && (o.full || !i.start_time || (o.now != null && toMin(i.start_time) + durOf(i) <= o.now)))
  const ids = new Set(move.map((i) => i.id))
  const busy = items.filter((i) => i.start_time && !ids.has(i.id)).map((i) => [toMin(i.start_time!), toMin(i.start_time!) + durOf(i)] as [number, number])
  move.sort((a, b) => (b.urgency ?? 0) - (a.urgency ?? 0) || (a.start_time ?? '99').localeCompare(b.start_time ?? '99') || a.created_at.localeCompare(b.created_at))
  const out: SlotUpdate[] = []
  for (const i of move) {
    const d = durOf(i)
    let t = start
    let slot: number | null = null
    while (t + d <= end) {
      const hit = busy.find(([s, e]) => t < e && t + d > s)
      if (!hit) { slot = t; break }
      t = Math.ceil(hit[1] / 15) * 15
    }
    if (slot != null) busy.push([slot, slot + d])
    const st = slot == null ? null : toHM(slot)
    if ((i.start_time?.slice(0, 5) ?? null) !== st || !!i.auto !== (slot != null)) out.push({ id: i.id, start_time: st, auto: slot != null })
  }
  return out
}

// כמה דקות עבודה משובצות, וכמה זמן נשאר פנוי בחלון העבודה
export function load(items: PlanItem[], hours: Hours, now: number | null) {
  const from = Math.max(hours.from * 60, now ?? 0)
  const span = Math.max(0, hours.to * 60 - from)
  let used = 0
  for (const i of items) {
    if (!i.start_time || i.done) continue
    const s = Math.max(toMin(i.start_time), from)
    const e = Math.min(toMin(i.start_time) + durOf(i), hours.to * 60)
    if (e > s) used += e - s
  }
  return { span, used: Math.min(used, span), free: Math.max(0, span - used) }
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { CalEvent } from '../types'
import Icon from './Icon'
import type { MilestoneMark } from '../lib/projects'
import { slotOf } from '../lib/categories'
import { HE_DAYS_FULL, formatShort, todayIso, weekdayOf } from '../lib/dateUtils'
import { beginDrag, evMinutes, hm, minOf, type MovePatch } from '../lib/dragEvent'
import { useApp } from '../lib/ctx'

// גובה שעה בפיקסלים: שלוש רמות הגדלה, נשמר בדפדפן. חצי שעה היא תמיד חצי מהגובה
const ZOOMS = [48, 72, 104]
const ZOOM_LS = 'yoman_grid_zoom_v1'
const readZoom = () => { try { const z = Number(localStorage.getItem(ZOOM_LS)); return z >= 0 && z < ZOOMS.length ? z : 0 } catch { return 0 } }
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const pad = (n: number) => String(n).padStart(2, '0')

interface Props {
  days: string[]
  events: CalEvent[]
  milestones: Map<string, MilestoneMark[]>
  selected: string
  nextId: string | null
  flashId: string | null
  onSelect: (iso: string) => void
  onAdd: (iso: string, time?: string) => void
  onOpenEvent: (e: CalEvent) => void
  single?: boolean // בתצוגת יום: לחיצה אחת על משבצת שעה מוסיפה אירוע
}

// רשת שעות ליום ולשבוע: שורה לכל שעה, אירועים עם שעה ממוקמים לפי השעה, ואירועים בלי שעה בשורת "כל היום".
// לחיצה כפולה על שעה פותחת אירוע חדש באותו יום ובאותה חצי שעה.
// אירוע נגרר ליום אחר או לשעה אחרת (קפיצות של רבע שעה), ונמתח מלמטה כדי לקבוע משך
export default function TimeGrid({ days, events, milestones, selected, nextId, flashId, onSelect, onAdd, onOpenEvent, single }: Props) {
  const today = todayIso()
  const app = useApp()
  const [zoom, setZoom] = useState(readZoom)
  const HOUR = ZOOMS[zoom]
  const pickZoom = (z: number) => { setZoom(z); try { localStorage.setItem(ZOOM_LS, String(z)) } catch { /* אחסון חסום */ } }
  const moved = (e: CalEvent) => (p: MovePatch) => { app.ev.update(e.id, p).catch(() => app.toast('ההעברה נכשלה, האירוע חזר למקומו')) }
  const scroller = useRef<HTMLDivElement>(null)
  const cols = `3.2rem repeat(${days.length}, minmax(0, 1fr))`

  const byDay = useMemo(() => {
    const m = new Map<string, { allDay: CalEvent[]; timed: { e: CalEvent; col: number; of: number }[] }>()
    for (const iso of days) {
      const list = events.filter((e) => e.event_date === iso)
      const timed = list.filter((e) => e.event_time).sort((a, b) => (a.event_time! < b.event_time! ? -1 : 1))
      // חפיפות: אירועים באותה שעה מתחלקים לעמודות זה לצד זה
      const placed: { e: CalEvent; col: number; of: number }[] = []
      let group: typeof placed = []
      let groupEnd = -1
      const flush = () => { const n = Math.max(1, ...group.map((g) => g.col + 1)); group.forEach((g) => (g.of = n)); placed.push(...group); group = [] }
      for (const e of timed) {
        const start = minOf(e.event_time!)
        if (group.length && start >= groupEnd) flush()
        const used = new Set(group.filter((g) => minOf(g.e.event_time!) + Math.max(30, evMinutes(g.e)) > start).map((g) => g.col))
        let col = 0
        while (used.has(col)) col++
        group.push({ e, col, of: 1 })
        groupEnd = Math.max(groupEnd, start + Math.max(30, evMinutes(e)))
      }
      flush()
      m.set(iso, { allDay: list.filter((e) => !e.event_time), timed: placed })
    }
    return m
  }, [days, events])

  // גלילה ראשונית: שעה לפני האירוע הראשון, או 07:00
  useEffect(() => {
    const first = Math.min(...days.flatMap((d) => (byDay.get(d)?.timed ?? []).map((t) => Number(t.e.event_time!.slice(0, 2)))), 8)
    if (scroller.current) scroller.current.scrollTop = Math.max(0, first - 1) * HOUR
  }, [days, byDay, HOUR])

  // לחיצה על משבצת: השעה נקבעת לפי המיקום בתוך העמודה
  const slotAdd = (iso: string) => (ev: React.MouseEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    onAdd(iso, hm(Math.min(1410, Math.max(0, Math.floor(((ev.clientY - r.top) / HOUR) * 2) * 30))))
  }

  const now = new Date()
  const nowTop = (now.getHours() + now.getMinutes() / 60) * HOUR

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-lg bg-white" style={{ border: '2px solid #C6CCD6' }}>
      {/* כותרות ימים */}
      <div className="grid border-b border-[#E3E6EB]" style={{ gridTemplateColumns: cols }}>
        <button type="button" className="num text-xs text-mute hover:bg-soft hover:text-ink" onClick={() => pickZoom((zoom + 1) % ZOOMS.length)}
          title="הגדלת השעות: שלוש רמות" aria-label={`הגדלת השעות, רמה ${zoom + 1} מתוך ${ZOOMS.length}`}>
          <Icon name="plus" size={14} className="mx-auto" />
          <span className="block">{zoom + 1}/{ZOOMS.length}</span>
        </button>
        {days.map((iso) => (
          <button key={iso} type="button" onClick={() => onSelect(iso)} className={`px-1 py-1.5 text-center ${iso === selected ? 'shadow-[inset_0_-4px_0_#1A2B4A]' : ''} ${iso === today && !single ? 'bg-[#FFEE8C] font-semibold shadow-[inset_0_0_0_3px_#E6B800]' : ''}`}>
            <span className="block text-base">{HE_DAYS_FULL[weekdayOf(iso)]}</span>
            <span className="num block text-sm text-mute">{formatShort(iso)}</span>
          </button>
        ))}
      </div>

      {/* כל היום: אירועים בלי שעה ואבני דרך */}
      <div className="grid border-b-2 border-[#C6CCD6]" style={{ gridTemplateColumns: cols }}>
        <div className="flex items-center justify-center text-xs text-mute">כל היום</div>
        {days.map((iso) => (
          <div key={iso} data-day={iso} data-allday="1" data-label={formatShort(iso)} className="flex min-h-9 flex-col gap-1 border-s border-[#E3E6EB] p-1" onClick={single ? () => onAdd(iso) : undefined} onDoubleClick={single ? undefined : () => onAdd(iso)} title={single ? 'לחיצה: הוספת אירוע' : 'לחיצה כפולה: הוספת אירוע'}>
            {(milestones.get(iso) ?? []).map((m, i) => (
              <div key={i} className={`flex items-start gap-1 rounded border-2 border-dashed border-navy bg-white/70 px-1 text-xs ${m.done ? 'text-mute line-through' : ''}`}>
                <Icon name="diamond" size={11} className="mt-0.5 shrink-0 text-navy" /><span className="break-words">{m.name}</span>
              </div>
            ))}
            {byDay.get(iso)?.allDay.map((e) => <EventChip key={e.id} e={e} next={e.id === nextId} flash={e.id === flashId} onOpen={onOpenEvent} onMove={moved(e)} />)}
          </div>
        ))}
      </div>

      {/* שורות שעות */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <div className="relative grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR }}>
          <div>
            {HOURS.map((h) => <div key={h} className="num relative text-xs text-mute" style={{ height: HOUR }}><span className="absolute -top-2 start-1 bg-white px-0.5">{h > 0 ? `${pad(h)}:00` : ''}</span><span className="absolute start-1 bg-white px-0.5 text-[11px] text-ink/40" style={{ top: HOUR / 2 - 8 }}>{pad(h)}:30</span></div>)}
          </div>
          {days.map((iso) => {
            const wk = weekdayOf(iso)
            return (
              <div key={iso} data-day={iso} data-grid={HOUR} data-label={formatShort(iso)} className="relative border-s border-[#E3E6EB]" style={{ background: iso === today && !single ? '#FFF8D0' : wk === 5 || wk === 6 ? '#F3F4F6' : undefined }}
                onClick={single ? slotAdd(iso) : undefined}
                onDoubleClick={single ? undefined : slotAdd(iso)}
                title={single ? 'לחיצה על שעה: הוספת אירוע בשעה הזו' : 'לחיצה כפולה על שעה: הוספת אירוע בשעה הזו'}>
                {HOURS.map((h) => <div key={h} className="border-t border-[#D5DAE2]" style={{ height: HOUR }}><div className="border-b border-dashed border-[#E9ECF0]" style={{ height: HOUR / 2 }} /></div>)}
                {iso === today && <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-bad" style={{ top: nowTop }}><span className="absolute -top-1.5 end-0 h-3 w-3 rounded-full bg-bad" /></div>}
                {byDay.get(iso)?.timed.map(({ e, col, of }) => {
                  const mins = evMinutes(e)
                  return (
                    <div key={e.id} data-ev={e.id} className="absolute p-px" style={{ top: (minOf(e.event_time!) / 60) * HOUR, height: Math.max(18, (mins / 60) * HOUR), insetInlineStart: `${(col * 100) / of}%`, width: `${100 / of}%` }}>
                      <EventChip e={e} next={e.id === nextId} flash={e.id === flashId} onOpen={onOpenEvent} onMove={moved(e)} fill />
                      {/* ידית מתיחה: גרירה למטה מאריכה את האירוע */}
                      <div role="separator" aria-label={`שינוי משך: ${e.title}`} title="גרירה: שינוי משך" className="absolute inset-x-1 bottom-0 h-2.5 cursor-ns-resize touch-none rounded-b-md after:absolute after:inset-x-[35%] after:bottom-0.5 after:h-0.5 after:rounded after:bg-white/80"
                        onPointerDown={(pe) => beginDrag(pe, e, 'resize', moved(e))} onClick={(c) => c.stopPropagation()} onDoubleClick={(c) => c.stopPropagation()} />
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function EventChip({ e, next, flash, onOpen, onMove, fill }: { e: CalEvent; next: boolean; flash: boolean; onOpen: (e: CalEvent) => void; onMove: (p: MovePatch) => void; fill?: boolean }) {
  const sl = slotOf(e.category)
  return (
    <button
      type="button"
      onClick={(ev) => { ev.stopPropagation(); onOpen(e) }}
      onDoubleClick={(ev) => ev.stopPropagation()}
      onPointerDown={(pe) => beginDrag(pe, e, 'move', onMove)}
      data-ev={fill ? undefined : e.id}
      style={{ background: sl?.color ?? '#1A2B4A', color: sl?.fg ?? '#FFFFFF', boxShadow: next ? '0 0 0 3px #FFE066' : undefined }}
      className={`flex w-full flex-wrap content-start items-start gap-x-1 overflow-hidden rounded-md px-1.5 py-0.5 text-right text-xs leading-snug hover:opacity-85 cursor-grab select-none ${fill ? 'h-full' : ''} ${flash ? 'flash' : ''}`}
      title={e.title}
    >
      {e.event_time && <span className="num shrink-0 opacity-80">{e.event_time.slice(0, 5)}{fill && evMinutes(e) !== 60 ? `-${hm(minOf(e.event_time) + evMinutes(e))}` : ''}</span>}
      <span className="min-w-0 break-words">{e.title}</span>
    </button>
  )
}

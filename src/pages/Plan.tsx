import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApp } from '../lib/ctx'
import { HE_DAYS_FULL, addDays, formatLong, parseIso, todayIso, weekdayOf } from '../lib/dateUtils'
import { bulkPlan, deletePlanItem, dumpPlan, importPlan, listPlan, syncPlan, updatePlanItem, type PlanItem } from '../lib/plan'
import { parseDump } from '../lib/dump'
import { DEF_MIN, durOf, fmtDur, getHours, load, saveHours, schedule, toMin, type Hours } from '../lib/schedule'
import { useSpeech } from '../hooks/useSpeech'
import VoiceButton from '../components/VoiceButton'
import { draftMeetingMail, draftReply, gmailUrl, prepMeeting, type MailDraft } from '../lib/work'
import { useTasks } from '../hooks/useTasks'
import Icon from '../components/Icon'
import ContactFields from '../components/ContactFields'
import { emptyDraft, type CalEvent } from '../types'

// "היום" (ענת, 06.12.2026): סדר פעולות קבוע מהבוקר עד הערב. לכל סוג עבודה טיפול משלו:
// מייל מקבל טיוטת תשובה מלאה (כתובת, נושא, גוף), פגישה מקבלת הכנה לפני, משימה מסומנת, והערב מעביר את מה שלא נגמר למחר.
// הבינה רצה רק בלחיצה, ב-Haiku, והתוצאה נשמרת בשורה: לא משלמים פעמיים על אותה הכנה.
// 23.12.2026: משימה ושורה ביום הן דבר אחד. כותבים הכול בתיבה אחת, והמערכת קובעת יום, שעה, משך ודחיפות ומשבצת לבד.
// מה שלא בוצע עובר לבד ליום הבא, ו"בוצע" מסומן גם ברשימת המשימות.

type Patch = Parameters<typeof updatePlanItem>[1]
const PREP = '\n\n=== הכנה ===\n'
const DRAFT = '\n\n=== טיוטה ===\n'

// ההערה של שורה מחזיקה שלושה חלקים: הפרטים שענת כתבה, ההכנה לפגישה, וטיוטת המייל
function readNote(note: string | null): { details: string; prep: string; draft: MailDraft | null } {
  let s = note ?? ''
  let draft: MailDraft | null = null
  let prep = ''
  const d = s.indexOf(DRAFT)
  if (d >= 0) { try { draft = JSON.parse(s.slice(d + DRAFT.length)) } catch { /* טיוטה פגומה */ } s = s.slice(0, d) }
  const p = s.indexOf(PREP)
  if (p >= 0) { prep = s.slice(p + PREP.length); s = s.slice(0, p) }
  return { details: s.trim(), prep: prep.trim(), draft }
}
const writeNote = (details: string, prep: string, draft: MailDraft | null) =>
  (details.trim() + (prep ? PREP + prep.trim() : '') + (draft ? DRAFT + JSON.stringify(draft) : '')).trim() || null

const byTime = (a: PlanItem, b: PlanItem) => (a.start_time ?? '99:99').localeCompare(b.start_time ?? '99:99')
const nowHM = () => new Date().toTimeString().slice(0, 5)
const DURS = [15, 30, 45, 60, 90, 120]

export default function Plan() {
  const app = useApp()
  const { add: addTask } = useTasks()
  const [params, setParams] = useSearchParams()
  const date = params.get('d') || todayIso()
  const setDate = (d: string) => setParams(d === todayIso() ? {} : { d })
  const [items, setItems] = useState<PlanItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const synced = useRef<string>('')
  const [hours, setHoursState] = useState<Hours>(getHours)
  const today = todayIso()

  const events = app.ev.events
  const eventsOf = useCallback((d: string) => events.filter((e) => e.event_date === d), [events])
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])

  // שיבוץ: קובע שעות למה שאין לו שעה, ושומר רק את מה שהשתנה. ביום שעבר לא נוגעים
  const place = useCallback(async (list: PlanItem[], full: boolean, h: Hours = hours): Promise<PlanItem[]> => {
    if (date < today) return list
    const ups = schedule(list, { hours: h, now: date === today ? toMin(nowHM()) : null, full })
    if (!ups.length) return list
    const by = new Map(ups.map((u) => [u.id, u]))
    const next = list.map((i) => (by.has(i.id) ? { ...i, start_time: by.get(i.id)!.start_time, auto: by.get(i.id)!.auto } : i))
    await bulkPlan(ups)
    return next
  }, [date, today, hours])

  // טעינה. היום: מה שלא בוצע אתמול ומשימות חדשות נכנסים לבד. אחר כך אירועי היומן, ואז שיבוץ. בלי בינה ובלי לחיצה
  const reload = useCallback(async (full = false) => {
    setLoading(true)
    try {
      let list = date === today ? await syncPlan(date) : await listPlan(date)
      const have = new Set(list.map((i) => `${i.source}:${i.source_ref}`))
      const missing = eventsOf(date).filter((e) => !have.has(`calendar:${e.id}`))
      if (missing.length && synced.current !== `${date}:${missing.map((e) => e.id).join()}`) {
        synced.current = `${date}:${missing.map((e) => e.id).join()}`
        await importPlan(date, missing.map((e) => ({ source: 'calendar' as const, source_ref: e.id, title: e.title, start_time: e.event_time ? e.event_time.slice(0, 5) : null, end_time: null, kind: 'meeting' as const })))
        list = await listPlan(date)
      }
      // אירוע שהוזז ביומן (שעה, משך, שם) מוצג כאן כפי שהוא ביומן, ואירוע שעבר ליום אחר או נמחק יורד מכאן
      const evs = new Map(eventsOf(date).map((e) => [e.id, e]))
      if (!app.ev.loading) {
        const gone = list.filter((i) => i.source === 'calendar' && !evs.has(i.source_ref ?? ''))
        for (const i of gone) await deletePlanItem(i.id).catch(() => { /* נשאר עד הפתיחה הבאה */ })
        list = list.filter((i) => !gone.includes(i))
      }
      list = list.map((i) => {
        const e = i.source === 'calendar' ? evs.get(i.source_ref ?? '') : undefined
        return e ? { ...i, title: e.title, start_time: e.event_time ? e.event_time.slice(0, 5) : null, minutes: e.minutes ?? 60 } : i
      })
      setItems(await place(list, full))
    } catch {
      app.toast('טעינת היום נכשלה')
    } finally {
      setLoading(false)
    }
  }, [date, today, eventsOf, app, place])
  useEffect(() => { reload() }, [reload])

  const save = async (id: string, patch: Patch) => {
    const prev = items
    setItems((l) => l.map((i) => (i.id === id ? { ...i, ...patch } : i)))
    try {
      const saved = await updatePlanItem(id, patch)
      const next = saved.plan_date !== date ? prev.filter((i) => i.id !== id) : prev.map((i) => (i.id === id ? saved : i))
      // דחיפות או משך חדשים משנים את הסדר: משבצים מחדש
      setItems('urgency' in patch || 'minutes' in patch ? await place(next, true) : next)
    } catch {
      setItems(prev)
      app.toast('השמירה נכשלה')
    }
  }
  const remove = async (id: string) => {
    const prev = items
    setItems((l) => l.filter((i) => i.id !== id))
    try { await deletePlanItem(id) } catch { setItems(prev); app.toast('המחיקה נכשלה') }
  }
  // פריקה: כל שורה נכנסת ליום שזוהה בה. פגישה עם שעה נכנסת ליומן עצמו, וממנו ליום
  const dump = async (text: string) => {
    const rows = parseDump(text, date)
    if (!rows.length) return
    setBusy(true)
    try {
      const cal = rows.filter((r) => r.kind === 'meeting' && r.start_time)
      const rest = rows.filter((r) => !cal.includes(r))
      for (const r of cal) await app.ev.add({ ...emptyDraft(), title: r.title, event_date: r.date, event_time: r.start_time })
      if (rest.length) await dumpPlan(rest)
      await reload(rest.some((r) => r.urgency && r.date === date))
      const other = rows.filter((r) => r.date !== date).length
      app.toast(other ? `נוספו ${rows.length}, מהן ${other} לימים אחרים` : rows.length === 1 ? 'נוסף ושובץ' : `נוספו ${rows.length} ושובצו`)
    } catch {
      app.toast('ההוספה נכשלה')
    } finally {
      setBusy(false)
    }
  }
  const replan = async () => {
    setBusy(true)
    try { setItems(await place(items, true)); app.toast('היום שובץ מחדש') } catch { app.toast('השיבוץ נכשל') } finally { setBusy(false) }
  }
  const setHours = async (h: Hours) => {
    if (h.from >= h.to) return
    setHoursState(h)
    saveHours(h)
    try { setItems(await place(items, true, h)) } catch { app.toast('השיבוץ נכשל') }
  }
  // סגירת ערב: כל מה שלא נגמר (חוץ מפגישה שעברה) עובר למחר
  const moveOpen = async () => {
    const open = items.filter((i) => !i.done && i.kind !== 'meeting')
    if (!open.length) return app.toast('אין מה להעביר')
    setBusy(true)
    const tomorrow = addDays(date, 1)
    let moved = 0
    for (const i of open) { try { await updatePlanItem(i.id, { plan_date: tomorrow }); moved++ } catch { /* כפילות במחר: נשאר כאן */ } }
    setBusy(false)
    await reload()
    app.toast(`${moved} שורות עברו למחר`)
  }

  // למשימה: כל שורה נכנסת לרשימת המשימות בלחיצה, כדי לבצע אותה מיד
  const toTask = async (i: PlanItem) => {
    try { await addTask(i.start_time ? `${i.title} (${i.start_time})` : i.title); app.toast('נוסף למשימות') } catch { app.toast('ההוספה נכשלה') }
  }

  const meetings = items.filter((i) => i.kind === 'meeting').sort(byTime)
  const emails = items.filter((i) => i.kind === 'email')
  const work = items.filter((i) => i.kind !== 'meeting' && i.kind !== 'email')
  const done = items.filter((i) => i.done).length
  const isToday = date === today
  const now = nowHM()
  const next = isToday ? meetings.find((m) => !m.done && (m.start_time ?? '99:99') >= now) : undefined
  const open = items.filter((i) => !i.done && i.kind !== 'meeting').length

  // ציר שעות: מ-7 עד 21, ומתרחב אם יש שורה מוקדמת או מאוחרת יותר
  const timed = items.filter((i) => i.start_time).sort(byTime)
  const untimed = items.filter((i) => !i.start_time).sort((a, b) => Number(a.done) - Number(b.done) || (b.urgency ?? 0) - (a.urgency ?? 0))
  const waiting = untimed.filter((i) => !i.done && i.kind !== 'meeting').length
  const cap = load(items, hours, isToday ? toMin(now) : null)
  const hrs = timed.map((i) => Number(i.start_time!.slice(0, 2)))
  const h0 = Math.min(7, hours.from, ...hrs)
  const h1 = Math.max(21, hours.to - 1, ...hrs)
  const row = (i: PlanItem) => {
    const props = { item: i, onSave: (p: Patch) => save(i.id, p), onDelete: () => remove(i.id), onTask: i.source === 'task' ? undefined : () => toTask(i) }
    return i.kind === 'meeting'
      ? <MeetingRow key={i.id} {...props} ev={i.source === 'calendar' ? evById.get(i.source_ref ?? '') : undefined} next={i.id === next?.id} />
      : i.kind === 'email' ? <MailRow key={i.id} {...props} /> : <WorkRow key={i.id} {...props} />
  }

  return (
    <div className="mx-auto w-full max-w-4xl flex-1 px-4 py-5 sm:px-6">
      <WeekStrip date={date} onPick={setDate} count={(d) => eventsOf(d).length} />

      {/* שורה אחת: מה יש היום, ומה הבא */}
      <header className="grad-head mb-4 mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-light sm:text-3xl">{isToday ? 'היום, ' : ''}<b>{formatLong(date)}</b></h1>
          <p className="mt-1 text-[15px] text-ink/75">
            <b>{meetings.length}</b> פגישות · <b>{emails.length}</b> מיילים · <b>{work.length}</b> משימות · {done}/{items.length} בוצעו.
            {next && <> הבאה: <span className="imp">{next.start_time?.slice(0, 5)} {next.title}</span></>}
          </p>
          {date >= today && (
            <p className="mt-0.5 text-sm text-ink/75">
              משובץ <b className="num">{fmtDur(cap.used)}</b> מתוך <b className="num">{fmtDur(cap.span)}</b> שנשארו ביום.
              {waiting > 0 && <span className="imp"> {waiting} לא נכנסו, ויעברו לבד למחר.</span>}
            </p>
          )}
        </div>
        <Link to={`/day?d=${date}`} className="btn gap-2 text-sm"><Icon name="calendar" size={18} />ביומן</Link>
      </header>

      <DumpBox busy={busy} date={date} onAdd={dump} />

      {loading ? (
        <div className="skeleton mt-4 h-48 rounded-lg" />
      ) : (
        <>
          {untimed.length > 0 && (
            <section aria-label="בלי שעה" className="mt-5">
              <h2 className="mb-2 flex items-baseline justify-between gap-2 text-[15px]">
                <span><b>{date >= today ? 'ממתינות' : 'בלי שעה'}</b> <span className="text-sm font-normal text-mute">{untimed.length}. {date >= today ? 'לא נכנסו לשעות העבודה. הדחוף נכנס ראשון.' : ''}</span></span>
              </h2>
              <ol className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 [&>*]:min-w-0">{untimed.map(row)}</ol>
            </section>
          )}

          {/* ציר הזמן: שורה לכל שעה, והשורות של אותה שעה בתוכה */}
          <section aria-label="ציר היום" className="mt-6">
            <h2 className="grad-head mb-1 flex flex-wrap items-center justify-between gap-2 text-lg">
              <b>ציר היום</b>
              <span className="flex items-center gap-1.5 text-sm font-normal">
                <span className="text-mute">שעות עבודה</span>
                <HourPick label="תחילת העבודה" value={hours.from} onChange={(v) => setHours({ ...hours, from: v })} />
                <span aria-hidden="true">עד</span>
                <HourPick label="סוף העבודה" value={hours.to} onChange={(v) => setHours({ ...hours, to: v })} />
                {date >= today && <button type="button" className="btn !min-h-9 text-sm" onClick={replan} disabled={busy}>שיבוץ מחדש</button>}
              </span>
            </h2>
            <ol className="m-0 list-none p-0">
              {Array.from({ length: (h1 - h0 + 1) * 2 }, (_, k) => h0 * 60 + k * 30).map((slot) => {
                const h = slot / 60
                const half = slot % 60 !== 0
                const inHour = timed.filter((i) => { const m = toMin(i.start_time!); return m >= slot && m < slot + 30 })
                const nowM = isToday ? toMin(now) : -1
                const isNow = nowM >= slot && nowM < slot + 30
                const past = isToday && slot + 30 <= nowM
                return (
                  <li key={slot} className={`grid grid-cols-[3.25rem_minmax(0,1fr)] gap-2 sm:gap-3 border-t ${isNow ? 'border-bordo' : half ? 'border-dashed border-line' : 'border-line'} ${inHour.length ? 'py-2' : 'min-h-[1.75rem] py-0.5'}`}>
                    <span className={`num pt-0.5 ${half ? 'text-xs' : 'text-sm'} ${isNow ? 'imp' : past ? 'text-ink/30' : half ? 'text-ink/50' : 'text-mute'}`}>{String(Math.floor(h)).padStart(2, '0')}:{half ? '30' : '00'}</span>
                    <div className="grid min-w-0 gap-2">
                      {isNow && <p className="m-0 text-xs imp">עכשיו {now}</p>}
                      {inHour.length > 0 && <ol className="m-0 grid list-none gap-2 p-0">{inHour.map(row)}</ol>}
                    </div>
                  </li>
                )
              })}
            </ol>
          </section>

          {/* סגירת ערב */}
          <section aria-label="סגירת ערב" className="grad-band mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg p-3">
            <span className="text-[15px]"><b>סגירת ערב:</b> {done} בוצעו, <span className={open ? 'imp' : ''}>{open} פתוחים</span>. מה שלא בוצע עובר לבד ליום הבא.</span>
            <button type="button" className="btn btn-primary text-sm" onClick={moveOpen} disabled={busy || !open}>להעביר כבר עכשיו</button>
          </section>
        </>
      )}
    </div>
  )
}

// רצועת השבוע: לחיצה על יום פותחת אותו. נקודה כחולה כשיש בו אירועים ביומן
function WeekStrip({ date, onPick, count }: { date: string; onPick: (d: string) => void; count: (d: string) => number }) {
  const start = addDays(date, -weekdayOf(date))
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const today = todayIso()
  return (
    <nav aria-label="ימי השבוע" className="flex items-center gap-1">
      <button type="button" className="btn !px-2" aria-label="שבוע קודם" onClick={() => onPick(addDays(date, -7))}><Icon name="chevronR" size={18} /></button>
      <div className="grid flex-1 grid-cols-7 gap-1">
        {days.map((d) => {
          const n = count(d)
          const sel = d === date
          return (
            <button key={d} type="button" onClick={() => onPick(d)} aria-current={sel ? 'date' : undefined}
              className={`flex flex-col items-center rounded-lg py-1.5 text-center transition-colors ${sel ? 'bg-navy text-white' : d === today ? 'bg-[#FFEE8C]' : 'hover:bg-soft'}`}>
              <span className="text-xs sm:text-sm">{HE_DAYS_FULL[weekdayOf(d)]}</span>
              <span className="num text-lg font-semibold leading-tight">{parseIso(d).d}</span>
              <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${n ? (sel ? 'bg-white' : 'bg-navy') : 'bg-transparent'}`} aria-label={n ? `${n} אירועים` : undefined} />
            </button>
          )
        })}
      </div>
      <button type="button" className="btn !px-2" aria-label="שבוע הבא" onClick={() => onPick(addDays(date, 7))}><Icon name="chevronL" size={18} /></button>
    </nav>
  )
}

// תיבה אחת לכל מה שצריך לעשות: שורה לכל דבר. מה שזוהה (יום, שעה, משך, דחיפות, סוג) מוצג מיד מתחת, לפני השליחה
function DumpBox({ busy, date, onAdd }: { busy: boolean; date: string; onAdd: (t: string) => void }) {
  const [text, setText] = useState('')
  const speech = useSpeech((t) => setText((v) => (v ? v + '\n' : '') + t.trim()))
  const rows = useMemo(() => parseDump(text, date), [text, date])
  const submit = () => { if (rows.length) { onAdd(text); setText('') } }
  const lines = Math.min(8, Math.max(2, text.split('\n').length))
  return (
    <div className="rounded-lg bg-soft p-2">
      <div className="flex items-start gap-2">
        <textarea rows={lines} aria-label="מה צריך לעשות" className="min-w-0 flex-1 resize-none rounded-md bg-white px-3 py-2 text-[16px] leading-relaxed outline-none focus:shadow-[0_0_0_2px_#1A2B4A]"
          placeholder={'מה צריך לעשות? שורה לכל דבר, למשל:\nלהתקשר לקבלן דחוף חצי שעה'}
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
        <div className="flex flex-col items-center gap-2">
          <button type="button" className="btn-add" aria-label="הוספה ושיבוץ" title="הוספה ושיבוץ" onClick={submit} disabled={busy || !rows.length}>+</button>
          {speech.supported && <VoiceButton speech={speech} label="הקלטה" />}
        </div>
      </div>
      {rows.length > 0 ? (
        <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-sm" aria-label="מה הבנתי">
          {rows.map((r, k) => (
            <li key={k} className="flex flex-wrap items-center gap-1.5">
              <b className="min-w-0 break-words">{r.title}</b>
              <span className="rounded bg-white px-1.5 py-0.5 text-xs">{r.date === date ? 'ביום הזה' : formatLong(r.date)}</span>
              <span className="num rounded bg-white px-1.5 py-0.5 text-xs">{r.start_time ?? 'שעה אוטומטית'}</span>
              <span className="num rounded bg-white px-1.5 py-0.5 text-xs">{fmtDur(r.minutes ?? DEF_MIN[r.kind])}</span>
              {r.kind !== 'task' && <span className="rounded bg-white px-1.5 py-0.5 text-xs">{KIND_LABEL[r.kind]}</span>}
              {r.urgency > 0 && <span className="rounded bg-[#F8EEF0] px-1.5 py-0.5 text-xs imp">דחוף</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 mt-1.5 text-sm text-ink/75">Enter מוסיף ומשבץ. Shift+Enter שורה נוספת. מזוהים לבד: <b>מחר</b>, <b>ביום שלישי</b>, <b>25.12</b>, <b>ב-10</b>, <b>חצי שעה</b>, <b>דחוף</b>, <b>פגישה</b>, <b>מייל</b>.</p>
      )}
    </div>
  )
}

function HourPick({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <select aria-label={label} className="num rounded-md bg-soft px-1.5 py-1 text-sm" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {Array.from({ length: 19 }, (_, k) => k + 5).map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
    </select>
  )
}

const KIND_LABEL: Record<string, string> = { meeting: 'פגישה', email: 'מייל', task: 'משימה', focus: 'ממוקד' }
type RowProps = { item: PlanItem; onSave: (p: Patch) => void; onDelete: () => void; onTask?: () => void }

// ראש שורה משותף: בוצע, שעה, סוג, כותרת, למשימה, ומחיקה (X תמיד)
function Head({ item, onSave, onDelete, onTask }: RowProps) {
  const [title, setTitle] = useState(item.title)
  useEffect(() => setTitle(item.title), [item.title])
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <input type="checkbox" className="h-5 w-5 shrink-0" aria-label="בוצע" checked={item.done} onChange={(e) => onSave({ done: e.target.checked })} />
      <input type="time" step={900} aria-label="שעה" className="num w-[5.5rem] shrink-0 rounded-md bg-soft px-1.5 py-1 text-sm" value={item.start_time ?? ''} onChange={(e) => onSave({ start_time: e.target.value || null })} />
      {item.kind !== 'meeting' && (
        <button type="button" className="num shrink-0 rounded-md bg-soft px-1.5 py-1 text-xs hover:bg-[#E8ECF4]" title="משך: לחיצה מחליפה" aria-label={`משך ${fmtDur(durOf(item))}, לחיצה מחליפה`}
          onClick={() => onSave({ minutes: DURS[(DURS.indexOf(durOf(item)) + 1) % DURS.length] })}>{fmtDur(durOf(item))}</button>
      )}
      {item.kind !== 'meeting' && (
        <button type="button" aria-pressed={!!item.urgency} title="דחוף נכנס ראשון ליום" onClick={() => onSave({ urgency: item.urgency ? 0 : 1 })}
          className={`shrink-0 rounded-md px-1.5 py-1 text-xs ${item.urgency ? 'bg-[#F8EEF0] imp' : 'bg-soft text-mute hover:bg-[#E8ECF4]'}`}>דחוף</button>
      )}
      <span className="hidden shrink-0 rounded bg-soft px-1.5 py-0.5 text-xs text-mute sm:inline">{KIND_LABEL[item.kind] ?? ''}{item.auto ? ' · אוטומטי' : ''}</span>
      <input aria-label="כותרת" className={`order-last min-w-0 basis-full rounded-md bg-transparent px-1 py-1 text-[16px] font-semibold hover:bg-soft focus:bg-soft ${item.done ? 'line-through' : ''}`}
        value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => (title.trim() && title !== item.title ? onSave({ title: title.trim() }) : setTitle(item.title))} />
      <span className="flex-1" aria-hidden="true" />
      {onTask && <button type="button" className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-navy hover:bg-[#E8ECF4]" title="להוסיף לרשימת המשימות" onClick={onTask}>למשימה</button>}
      <button type="button" className="btn-x" aria-label="מחיקה" title="מחיקה" onClick={onDelete}><Icon name="x" size={16} /></button>
    </div>
  )
}

const card = (done: boolean, extra = '') => `rounded-lg bg-white p-3 shadow-[0_1px_3px_rgba(26,43,74,.12)] ${done ? 'opacity-60' : ''} ${extra}`

// פגישה: פרטי האירוע מהיומן, והכנה בלחיצה (מטרה, משתתפים, מה להביא, שאלות, החלטה). ההכנה נשמרת בשורה
function MeetingRow({ ev, next, ...rp }: RowProps & { ev?: CalEvent; next: boolean }) {
  const { item, onSave } = rp
  const app = useApp()
  const n = readNote(item.note)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(next)
  const [d, setD] = useState<MailDraft | null>(n.draft)
  const [mailBusy, setMailBusy] = useState(false)
  const [mailOpen, setMailOpen] = useState(false)
  useEffect(() => setD(readNote(item.note).draft), [item.note])
  const facts = () => ({ title: item.title, date: item.plan_date, time: item.start_time, location: ev?.location, people: ev?.people, details: [ev?.description, n.details, n.prep].filter(Boolean).join('\n') || null })
  // מייל לאיש הקשר של הפגישה: נוסח פעם אחת ונשמר בשורה, כמו ההכנה
  const mail = async () => {
    setMailBusy(true)
    try {
      const m = await draftMeetingMail(facts())
      setD(m)
      setMailOpen(true)
      onSave({ note: writeNote(n.details, n.prep, m) })
    } catch { app.toast('הניסוח נכשל') } finally { setMailBusy(false) }
  }
  const keep = (m: MailDraft) => onSave({ note: writeNote(n.details, n.prep, m) })
  const prep = async () => {
    setBusy(true)
    try {
      const text = await prepMeeting({ title: item.title, date: item.plan_date, time: item.start_time, location: ev?.location, people: ev?.people, details: [ev?.description, n.details].filter(Boolean).join('\n') || null })
      onSave({ note: writeNote(n.details, text, n.draft) })
      setOpen(true)
    } catch { app.toast('ההכנה נכשלה') } finally { setBusy(false) }
  }
  return (
    <li className={card(item.done, next ? 'shadow-[inset_-4px_0_0_#7A1E2C,0_1px_3px_rgba(26,43,74,.12)]' : '')}>
      {next && <p className="mb-1 text-xs imp">הפגישה הבאה</p>}
      <Head {...rp} />
      {!!(ev?.location || ev?.people?.length) && (
        <p className="mt-1 ps-7 text-sm text-ink/70">{[ev?.location, ev?.people?.join(', ')].filter(Boolean).join(' · ')}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-2 ps-7">
        {n.prep
          ? <button type="button" className="btn text-sm" onClick={() => setOpen((o) => !o)}>{open ? 'הסתרת ההכנה' : 'ההכנה'}</button>
          : <button type="button" className="btn btn-primary text-sm" onClick={prep} disabled={busy}>{busy ? 'מכין...' : 'הכנה לפגישה'}</button>}
        {d
          ? <button type="button" className="btn text-sm" onClick={() => setMailOpen((o) => !o)}>{mailOpen ? 'הסתרת המייל' : 'המייל'}</button>
          : <button type="button" className="btn text-sm" onClick={mail} disabled={mailBusy}>{mailBusy ? 'מנסח...' : 'מייל לפגישה'}</button>}
        {ev && <Link to={`/event/${ev.id}`} className="btn text-sm">האירוע</Link>}
        {n.prep && open && <button type="button" className="btn text-sm" onClick={prep} disabled={busy}>הכנה מחדש</button>}
      </div>
      {n.prep && open && <pre className="mt-2 whitespace-pre-wrap rounded-md bg-soft p-3 font-[inherit] text-sm leading-relaxed">{n.prep}</pre>}
      {d && mailOpen && <DraftEditor d={d} setD={setD} keep={keep} busy={mailBusy} redo={mail} />}
    </li>
  )
}

// טיוטת מייל לעריכה: נמען מהספר, נושא, גוף, פתיחה ב-Gmail. משותף לשורת מייל ולמייל של פגישה
const FIELD = 'w-full rounded-md bg-soft px-2 py-1.5 text-sm outline-none focus:shadow-[0_0_0_2px_#1A2B4A]'
function DraftEditor({ d, setD, keep, busy, redo, onSent }: { d: MailDraft; setD: (m: MailDraft) => void; keep: (m: MailDraft) => void; busy: boolean; redo: () => void; onSent?: () => void }) {
  const app = useApp()
  return (
    <div className="mt-2 grid gap-1.5">
      <ContactFields name={d.to_name} email={d.to_email} onChange={(n, m) => setD({ ...d, to_name: n, to_email: m })} onCommit={(n, m) => keep({ ...d, to_name: n, to_email: m })} />
      {!d.to_email && <p className="m-0 text-xs imp">חסרה כתובת: מקלידים שם ובוחרים מהספר.</p>}
      <input aria-label="נושא" className={`${FIELD} font-semibold`} value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} onBlur={() => keep(d)} />
      <textarea aria-label="גוף" rows={6} className={FIELD} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} onBlur={() => keep(d)} />
      <div className="flex flex-wrap gap-2">
        <a className="btn btn-primary text-sm" href={gmailUrl(d.to_email, d.subject, d.body)} target="_blank" rel="noreferrer" onClick={onSent}>פתיחה ב-Gmail</a>
        <button type="button" className="btn text-sm" onClick={() => navigator.clipboard.writeText(`${d.subject}\n\n${d.body}`).then(() => app.toast('הועתק'))}>העתקה</button>
        <button type="button" className="btn text-sm" onClick={redo} disabled={busy}>{busy ? 'מנסח...' : 'ניסוח מחדש'}</button>
      </div>
    </div>
  )
}

// מייל: מדביקים את מה שהתקבל, ומקבלים תשובה מלאה לעריכה: אל, כתובת, נושא וגוף. פתיחה ב-Gmail מוכנה לשליחה
function MailRow(rp: RowProps) {
  const { item, onSave } = rp
  const app = useApp()
  const n = readNote(item.note)
  const [details, setDetails] = useState(n.details)
  const [d, setD] = useState<MailDraft | null>(n.draft)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDetails(readNote(item.note).details); setD(readNote(item.note).draft) }, [item.note])
  const draft = async () => {
    setBusy(true)
    try {
      const m = await draftReply({ title: item.title, details: details || null })
      setD(m)
      onSave({ note: writeNote(details, n.prep, m) })
    } catch { app.toast('הניסוח נכשל') } finally { setBusy(false) }
  }
  const keep = (m: MailDraft) => onSave({ note: writeNote(details, n.prep, m) })
  const field = 'w-full rounded-md bg-soft px-2 py-1.5 text-sm outline-none focus:shadow-[0_0_0_2px_#1A2B4A]'
  return (
    <li className={card(item.done)}>
      <Head {...rp} />
      <textarea aria-label="המייל שהתקבל" rows={d ? 2 : 3} className={`${field} mt-2`} placeholder="הדבקת המייל שהתקבל, או מה רוצים לכתוב"
        value={details} onChange={(e) => setDetails(e.target.value)} onBlur={() => details !== n.details && onSave({ note: writeNote(details, n.prep, d) })} />
      {d ? (
        <DraftEditor d={d} setD={setD} keep={keep} busy={busy} redo={draft} onSent={() => onSave({ done: true })} />
      ) : (
        <button type="button" className="btn btn-primary mt-2 text-sm" onClick={draft} disabled={busy}>{busy ? 'מנסח...' : 'ניסוח תשובה'}</button>
      )}
    </li>
  )
}

// משימה: בוצע, שעה, כותרת, והערה קצרה
function WorkRow(rp: RowProps) {
  const { item, onSave } = rp
  const n = readNote(item.note)
  const [note, setNote] = useState(n.details)
  useEffect(() => setNote(readNote(item.note).details), [item.note])
  return (
    <li className={card(item.done)}>
      <Head {...rp} />
      <input aria-label="הערה" className="mt-1 w-full rounded-md bg-transparent px-1 py-0.5 ps-7 text-sm text-ink/75 hover:bg-soft focus:bg-soft" placeholder={item.kind === 'focus' ? 'על מה בדיוק' : 'הערה'}
        value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== n.details && onSave({ note: writeNote(note, n.prep, n.draft) })} />
    </li>
  )
}

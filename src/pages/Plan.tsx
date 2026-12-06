import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApp } from '../lib/ctx'
import { HE_DAYS_FULL, addDays, formatLong, parseIso, todayIso, weekdayOf } from '../lib/dateUtils'
import { createPlanItem, deletePlanItem, importPlan, listPlan, updatePlanItem, type PlanItem, type PlanKind } from '../lib/plan'
import { draftReply, gmailUrl, prepMeeting, type MailDraft } from '../lib/work'
import { useTasks } from '../hooks/useTasks'
import Icon from '../components/Icon'
import type { CalEvent } from '../types'

// "היום" (ענת, 06.12.2026): סדר פעולות קבוע מהבוקר עד הערב. לכל סוג עבודה טיפול משלו:
// מייל מקבל טיוטת תשובה מלאה (כתובת, נושא, גוף), פגישה מקבלת הכנה לפני, משימה מסומנת, והערב מעביר את מה שלא נגמר למחר.
// הבינה רצה רק בלחיצה, ב-Haiku, והתוצאה נשמרת בשורה: לא משלמים פעמיים על אותה הכנה.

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
const ADD_KINDS: { kind: PlanKind; label: string; hint: string }[] = [
  { kind: 'email', label: 'מייל', hint: 'ממי ועל מה, למשל: יוסי, הצעת מחיר לשיפוץ' },
  { kind: 'meeting', label: 'פגישה', hint: 'עם מי ועל מה' },
  { kind: 'task', label: 'משימה', hint: 'מה צריך לעשות' },
  { kind: 'focus', label: 'עבודה ממוקדת', hint: 'על מה עובדים בשקט' },
]

export default function Plan() {
  const app = useApp()
  const { tasks } = useTasks()
  const [params, setParams] = useSearchParams()
  const date = params.get('d') || todayIso()
  const setDate = (d: string) => setParams(d === todayIso() ? {} : { d })
  const [items, setItems] = useState<PlanItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const synced = useRef<string>('')

  const events = app.ev.events
  const eventsOf = useCallback((d: string) => events.filter((e) => e.event_date === d), [events])
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])

  // טעינה, ומיד סנכרון שקט של אירועי היומן של היום לתוכנית (בלי בינה, בלי לחיצה)
  const reload = useCallback(async () => {
    setLoading(true)
    try {
      let list = await listPlan(date)
      const have = new Set(list.map((i) => `${i.source}:${i.source_ref}`))
      const missing = eventsOf(date).filter((e) => !have.has(`calendar:${e.id}`))
      if (missing.length && synced.current !== `${date}:${missing.length}`) {
        synced.current = `${date}:${missing.length}`
        await importPlan(date, missing.map((e) => ({ source: 'calendar' as const, source_ref: e.id, title: e.title, start_time: e.event_time ? e.event_time.slice(0, 5) : null, end_time: null, kind: 'meeting' as const })))
        list = await listPlan(date)
      }
      setItems(list)
    } catch {
      app.toast('טעינת היום נכשלה')
    } finally {
      setLoading(false)
    }
  }, [date, eventsOf, app])
  useEffect(() => { reload() }, [reload])

  const save = async (id: string, patch: Patch) => {
    const prev = items
    setItems((l) => l.map((i) => (i.id === id ? { ...i, ...patch } : i)))
    try {
      const saved = await updatePlanItem(id, patch)
      setItems((l) => (saved.plan_date !== date ? l.filter((i) => i.id !== id) : l.map((i) => (i.id === id ? saved : i))))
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
  const add = async (title: string, kind: PlanKind) => {
    setBusy(true)
    try {
      const it = await createPlanItem(date, title, kind)
      setItems((l) => [...l, it])
    } catch {
      app.toast('ההוספה נכשלה')
    } finally {
      setBusy(false)
    }
  }
  const importTasks = async () => {
    const have = new Set(items.map((i) => `${i.source}:${i.source_ref}`))
    const open = tasks.filter((t) => !t.done && !have.has(`task:${t.id}`))
    if (!open.length) return app.toast('כל המשימות הפתוחות כבר כאן')
    setBusy(true)
    try {
      await importPlan(date, open.slice(0, 30).map((t) => ({ source: 'task' as const, source_ref: t.id, title: t.text, start_time: null, end_time: null, kind: 'task' as const })))
      await reload()
    } catch { app.toast('הייבוא נכשל') } finally { setBusy(false) }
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

  const meetings = items.filter((i) => i.kind === 'meeting').sort(byTime)
  const emails = items.filter((i) => i.kind === 'email').sort(byTime)
  const work = items.filter((i) => i.kind !== 'meeting' && i.kind !== 'email').sort((a, b) => Number(a.done) - Number(b.done) || byTime(a, b))
  const done = items.filter((i) => i.done).length
  const isToday = date === todayIso()
  const next = isToday ? meetings.find((m) => !m.done && (m.start_time ?? '99:99') >= nowHM()) : undefined

  return (
    <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 sm:px-6">
      <WeekStrip date={date} onPick={setDate} count={(d) => eventsOf(d).length} />

      {/* בוקר: התמונה במשפט, והשורה הבאה */}
      <header className="mb-4 mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-light sm:text-3xl">{isToday ? 'היום, ' : ''}<b>{formatLong(date)}</b></h1>
          <p className="mt-1 text-[15px] text-ink/75">
            <b>{meetings.length}</b> פגישות, <b>{emails.length}</b> מיילים, <b>{work.length}</b> משימות. {done} מתוך {items.length} בוצעו.
            {next && <> הבאה: <b className="text-navy">{next.start_time} {next.title}</b>.</>}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to={`/day?d=${date}`} className="btn gap-2"><Icon name="calendar" size={18} />היום ביומן</Link>
        </div>
      </header>

      <AddBar busy={busy} onAdd={add} />

      {loading ? (
        <div className="skeleton mt-4 h-48 rounded-lg" />
      ) : (
        <div className="mt-5 grid gap-5 lg:grid-cols-2 lg:items-start">
          <Phase n={1} title="פגישות" sub="לפי השעה. לפני כל פגישה: הכנה בלחיצה." empty="אין פגישות. אירוע ביומן נכנס לכאן לבד.">
            {meetings.map((m) => (
              <MeetingRow key={m.id} item={m} ev={m.source === 'calendar' ? evById.get(m.source_ref ?? '') : undefined} next={m.id === next?.id} onSave={(p) => save(m.id, p)} onDelete={() => remove(m.id)} />
            ))}
          </Phase>

          <Phase n={2} title="מיילים" sub="מדביקים את המייל שהתקבל, ומקבלים תשובה מוכנה עם כתובת ונושא." empty="אין מיילים לטיפול. מוסיפים בשורה למעלה, בסוג מייל.">
            {emails.map((m) => <MailRow key={m.id} item={m} onSave={(p) => save(m.id, p)} onDelete={() => remove(m.id)} />)}
          </Phase>

          <Phase n={3} title="משימות ועבודה ממוקדת" sub="מה שמבצעים בין הפגישות." empty="אין משימות ליום הזה."
            action={<button type="button" className="btn text-sm" onClick={importTasks} disabled={busy}>משימות פתוחות לכאן</button>}>
            {work.map((m) => <WorkRow key={m.id} item={m} onSave={(p) => save(m.id, p)} onDelete={() => remove(m.id)} />)}
          </Phase>

          <Phase n={4} title="סגירת ערב" sub="מה נגמר, ומה עובר למחר." empty="">
            <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white p-3 shadow-[0_1px_3px_rgba(26,43,74,.12)]">
              <span className="text-[15px]"><b>{done}</b> בוצעו, <b>{items.filter((i) => !i.done && i.kind !== 'meeting').length}</b> פתוחים.</span>
              <span className="flex gap-2">
                <button type="button" className="btn btn-primary text-sm" onClick={moveOpen} disabled={busy}>להעביר את הפתוחים למחר</button>
                <Link to="/office" className="btn text-sm">סגירת יום במשרד</Link>
              </span>
            </li>
          </Phase>
        </div>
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

// שורת הוספה אחת: בוחרים סוג, כותבים, Enter
function AddBar({ busy, onAdd }: { busy: boolean; onAdd: (t: string, k: PlanKind) => void }) {
  const [kind, setKind] = useState<PlanKind>('email')
  const [text, setText] = useState('')
  const hint = ADD_KINDS.find((k) => k.kind === kind)!.hint
  const submit = () => { if (text.trim()) { onAdd(text.trim(), kind); setText('') } }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-soft p-2">
      <div role="radiogroup" aria-label="סוג" className="flex gap-1">
        {ADD_KINDS.map((k) => (
          <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} onClick={() => setKind(k.kind)}
            className={`rounded-md px-2.5 py-1.5 text-sm ${kind === k.kind ? 'bg-navy text-white' : 'bg-white text-ink hover:bg-[#E8ECF4]'}`}>{k.label}</button>
        ))}
      </div>
      <input className="min-w-[12rem] flex-1 rounded-md bg-white px-3 py-2 text-[15px] outline-none focus:shadow-[0_0_0_2px_#1A2B4A]" placeholder={hint} aria-label="מה להוסיף"
        value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || !text.trim()}>הוספה</button>
    </div>
  )
}

function Phase({ n, title, sub, empty, action, children }: { n: number; title: string; sub: string; empty: string; action?: React.ReactNode; children: React.ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <h2 className="text-lg"><span className="num me-2 text-ink/40">{n}</span><b>{title}</b> <span className="text-sm font-normal text-ink/60">{sub}</span></h2>
        {action}
      </div>
      <ol className="flex flex-col gap-2">{has ? children : empty && <li className="rounded-lg bg-soft p-3 text-sm text-ink/60">{empty}</li>}</ol>
    </section>
  )
}

// ראש שורה משותף: בוצע, שעה, כותרת, מחיקה
function Head({ item, onSave, onDelete }: { item: PlanItem; onSave: (p: Patch) => void; onDelete: () => void }) {
  const [title, setTitle] = useState(item.title)
  useEffect(() => setTitle(item.title), [item.title])
  return (
    <div className="flex items-center gap-2">
      <input type="checkbox" className="h-5 w-5 shrink-0" aria-label="בוצע" checked={item.done} onChange={(e) => onSave({ done: e.target.checked })} />
      <input type="time" aria-label="שעה" className="num w-[5.5rem] shrink-0 rounded-md bg-soft px-1.5 py-1 text-sm" value={item.start_time ?? ''} onChange={(e) => onSave({ start_time: e.target.value || null })} />
      <input aria-label="כותרת" className={`min-w-0 flex-1 rounded-md bg-transparent px-1 py-1 text-[16px] font-semibold hover:bg-soft focus:bg-soft ${item.done ? 'line-through' : ''}`}
        value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => (title.trim() && title !== item.title ? onSave({ title: title.trim() }) : setTitle(item.title))} />
      <button type="button" className="shrink-0 rounded-md p-1.5 text-ink/40 hover:bg-soft hover:text-[#B42318]" aria-label="מחיקה" onClick={onDelete}><Icon name="x" size={16} /></button>
    </div>
  )
}

const card = (done: boolean, extra = '') => `rounded-lg bg-white p-3 shadow-[0_1px_3px_rgba(26,43,74,.12)] ${done ? 'opacity-60' : ''} ${extra}`

// פגישה: פרטי האירוע מהיומן, והכנה בלחיצה (מטרה, משתתפים, מה להביא, שאלות, החלטה). ההכנה נשמרת בשורה
function MeetingRow({ item, ev, next, onSave, onDelete }: { item: PlanItem; ev?: CalEvent; next: boolean; onSave: (p: Patch) => void; onDelete: () => void }) {
  const app = useApp()
  const n = readNote(item.note)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(next)
  const prep = async () => {
    setBusy(true)
    try {
      const text = await prepMeeting({ title: item.title, date: item.plan_date, time: item.start_time, location: ev?.location, people: ev?.people, details: [ev?.description, n.details].filter(Boolean).join('\n') || null })
      onSave({ note: writeNote(n.details, text, n.draft) })
      setOpen(true)
    } catch { app.toast('ההכנה נכשלה') } finally { setBusy(false) }
  }
  return (
    <li className={card(item.done, next ? 'shadow-[inset_4px_0_0_#1A2B4A,0_1px_3px_rgba(26,43,74,.12)]' : '')}>
      {next && <p className="mb-1 text-xs font-semibold text-navy">הפגישה הבאה</p>}
      <Head item={item} onSave={onSave} onDelete={onDelete} />
      {!!(ev?.location || ev?.people?.length) && (
        <p className="mt-1 ps-7 text-sm text-ink/70">{[ev?.location, ev?.people?.join(', ')].filter(Boolean).join(' · ')}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-2 ps-7">
        {n.prep
          ? <button type="button" className="btn text-sm" onClick={() => setOpen((o) => !o)}>{open ? 'הסתרת ההכנה' : 'ההכנה'}</button>
          : <button type="button" className="btn btn-primary text-sm" onClick={prep} disabled={busy}>{busy ? 'מכין...' : 'הכנה לפגישה'}</button>}
        {ev && <Link to={`/event/${ev.id}`} className="btn text-sm">האירוע</Link>}
        {n.prep && open && <button type="button" className="btn text-sm" onClick={prep} disabled={busy}>הכנה מחדש</button>}
      </div>
      {n.prep && open && <pre className="mt-2 whitespace-pre-wrap rounded-md bg-soft p-3 font-[inherit] text-sm leading-relaxed">{n.prep}</pre>}
    </li>
  )
}

// מייל: מדביקים את מה שהתקבל, ומקבלים תשובה מלאה לעריכה: אל, כתובת, נושא וגוף. פתיחה ב-Gmail מוכנה לשליחה
function MailRow({ item, onSave, onDelete }: { item: PlanItem; onSave: (p: Patch) => void; onDelete: () => void }) {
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
      <Head item={item} onSave={onSave} onDelete={onDelete} />
      <textarea aria-label="המייל שהתקבל" rows={d ? 2 : 3} className={`${field} mt-2`} placeholder="הדבקת המייל שהתקבל, או מה רוצים לכתוב"
        value={details} onChange={(e) => setDetails(e.target.value)} onBlur={() => details !== n.details && onSave({ note: writeNote(details, n.prep, d) })} />
      {d ? (
        <div className="mt-2 grid gap-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <input aria-label="אל" className={field} value={d.to_name} placeholder="אל" onChange={(e) => setD({ ...d, to_name: e.target.value })} onBlur={() => keep(d)} />
            <input aria-label="כתובת" dir="ltr" className={`${field} text-left`} value={d.to_email} placeholder="כתובת מייל" onChange={(e) => setD({ ...d, to_email: e.target.value })} onBlur={() => keep(d)} />
          </div>
          <input aria-label="נושא" className={`${field} font-semibold`} value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} onBlur={() => keep(d)} />
          <textarea aria-label="גוף" rows={6} className={field} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} onBlur={() => keep(d)} />
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-primary text-sm" href={gmailUrl(d.to_email, d.subject, d.body)} target="_blank" rel="noreferrer" onClick={() => onSave({ done: true })}>פתיחה ב-Gmail</a>
            <button type="button" className="btn text-sm" onClick={() => navigator.clipboard.writeText(`${d.subject}\n\n${d.body}`).then(() => app.toast('הועתק'))}>העתקה</button>
            <button type="button" className="btn text-sm" onClick={draft} disabled={busy}>{busy ? 'מנסח...' : 'ניסוח מחדש'}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn-primary mt-2 text-sm" onClick={draft} disabled={busy}>{busy ? 'מנסח...' : 'ניסוח תשובה'}</button>
      )}
    </li>
  )
}

// משימה: בוצע, שעה, כותרת, והערה קצרה
function WorkRow({ item, onSave, onDelete }: { item: PlanItem; onSave: (p: Patch) => void; onDelete: () => void }) {
  const n = readNote(item.note)
  const [note, setNote] = useState(n.details)
  useEffect(() => setNote(readNote(item.note).details), [item.note])
  return (
    <li className={card(item.done)}>
      <Head item={item} onSave={onSave} onDelete={onDelete} />
      <input aria-label="הערה" className="mt-1 w-full rounded-md bg-transparent px-1 py-0.5 ps-7 text-sm text-ink/75 hover:bg-soft focus:bg-soft" placeholder={item.kind === 'focus' ? 'על מה בדיוק' : 'הערה'}
        value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== n.details && onSave({ note: writeNote(note, n.prep, n.draft) })} />
    </li>
  )
}

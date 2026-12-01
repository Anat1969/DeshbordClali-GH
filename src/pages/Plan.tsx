import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '../lib/ctx'
import { addDays, formatLong, todayIso } from '../lib/dateUtils'
import { KIND_LABEL, SOURCE_LABEL, createPlanItem, deletePlanItem, importPlan, listPlan, updatePlanItem, type PlanImport, type PlanItem, type PlanKind } from '../lib/plan'
import { useTasks } from '../hooks/useTasks'

const KINDS = Object.keys(KIND_LABEL) as PlanKind[]
// מיון לפי שעה. שורות בלי שעה בסוף, ומסומנות בוצע בסוף הרשימה
const byTime = (a: PlanItem, b: PlanItem) => {
  if (a.done !== b.done) return a.done ? 1 : -1
  return (a.start_time ?? '99:99').localeCompare(b.start_time ?? '99:99')
}

// תוכנית עבודה יומית: שורות מסודרות לכל יום. מיבאים אליה מהיומן ומהמשימות, ומוסיפים ידנית. כל שינוי נשמר מיד
export default function Plan() {
  const app = useApp()
  const { tasks } = useTasks()
  const [date, setDate] = useState(todayIso())
  const [items, setItems] = useState<PlanItem[]>([])
  const [loading, setLoading] = useState(true)
  const [showTasks, setShowTasks] = useState(false)
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      setItems(await listPlan(date))
    } catch {
      app.toast('טעינת התוכנית נכשלה')
    } finally {
      setLoading(false)
    }
  }, [date, app])

  useEffect(() => { reload() }, [reload])

  const sorted = useMemo(() => [...items].sort(byTime), [items])
  const doneCount = items.filter((i) => i.done).length
  const calendarToday = app.ev.events.filter((e) => e.event_date === date)
  const importedRefs = useMemo(() => new Set(items.map((i) => `${i.source}:${i.source_ref}`)), [items])
  const openTasks = tasks.filter((t) => !t.done && !importedRefs.has(`task:${t.id}`))

  // עדכון מיידי במסך, ואם השמירה נכשלת שחזור של המצב הקודם
  const save = async (id: string, patch: Parameters<typeof updatePlanItem>[1]) => {
    const prev = items
    setItems((l) => l.map((i) => (i.id === id ? { ...i, ...patch } : i)))
    try {
      const saved = await updatePlanItem(id, patch)
      setItems((l) => l.map((i) => (i.id === id ? saved : i)))
    } catch {
      setItems(prev)
      app.toast('השמירה נכשלה')
    }
  }

  const add = async () => {
    setBusy(true)
    try {
      const it = await createPlanItem(date, 'שורה חדשה')
      setItems((l) => [...l, it])
    } catch {
      app.toast('ההוספה נכשלה')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    const prev = items
    setItems((l) => l.filter((i) => i.id !== id))
    try {
      await deletePlanItem(id)
    } catch {
      setItems(prev)
      app.toast('המחיקה נכשלה')
    }
  }

  const importRows = async (rows: PlanImport[], label: string) => {
    if (!rows.length) return app.toast(`אין מה לייבא ${label}`)
    setBusy(true)
    try {
      const n = await importPlan(date, rows)
      await reload()
      app.toast(n ? `נוספו ${n} שורות ${label}` : `הכול כבר בתוכנית`)
    } catch {
      app.toast('הייבוא נכשל')
    } finally {
      setBusy(false)
    }
  }

  const importCalendar = () =>
    importRows(
      calendarToday.map((e) => ({ source: 'calendar' as const, source_ref: e.id, title: e.title, start_time: e.event_time ? e.event_time.slice(0, 5) : null, end_time: null, kind: 'meeting' as const })),
      'מהיומן',
    )

  const importTasks = (list: typeof openTasks) =>
    importRows(list.map((t) => ({ source: 'task' as const, source_ref: t.id, title: t.text, start_time: null, end_time: null, kind: 'task' as const })), 'ממשימות')

  const shift = (n: number) => setDate((d) => addDays(d, n))

  return (
    <div className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-5">
        <h1 className="text-3xl font-light">תוכנית העבודה <b>היומית</b></h1>
        <p className="mt-2 text-[15px] text-ink/70">
          כל מה שמתוכנן ליום, במקום אחד: פגישות מהיומן, משימות, ומה שהוספת ידנית. {doneCount} מתוך {items.length} בוצעו.
        </p>
      </header>

      {/* ניווט בין ימים */}
      <nav aria-label="בחירת יום" className="mb-4 flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => shift(-1)}>יום קודם</button>
        <button type="button" className="btn" onClick={() => setDate(todayIso())} disabled={date === todayIso()}>היום</button>
        <button type="button" className="btn" onClick={() => shift(1)}>יום הבא</button>
        <h2 className="ms-2 text-lg font-semibold">{formatLong(date)}</h2>
      </nav>

      {/* ייבוא והוספה */}
      <div className="mb-5 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={add} disabled={busy}>הוסף שורה</button>
        <button type="button" className="btn" onClick={importCalendar} disabled={busy}>ייבא מהיומן ({calendarToday.length})</button>
        <button type="button" className="btn" onClick={() => setShowTasks((s) => !s)} disabled={busy}>
          {showTasks ? 'סגור משימות' : `ייבא ממשימות פתוחות (${openTasks.length})`}
        </button>
        {showTasks && openTasks.length > 0 && (
          <button type="button" className="btn" onClick={() => importTasks(openTasks)} disabled={busy}>ייבא את כולן</button>
        )}
      </div>

      {showTasks && (
        <ul className="mb-5 divide-y rounded-lg bg-white shadow-[0_1px_3px_rgba(26,43,74,.12)]" aria-label="משימות פתוחות לייבוא">
          {openTasks.length === 0 && <li className="p-4 text-ink/60">אין משימות פתוחות שלא נמצאות בתוכנית.</li>}
          {openTasks.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 p-3">
              <span>{t.text}</span>
              <button type="button" className="btn" onClick={() => importTasks([t])} disabled={busy}>הוסף ליום</button>
            </li>
          ))}
        </ul>
      )}

      {/* השורות */}
      {loading ? (
        <p className="p-6 text-ink/60">טוען את התוכנית...</p>
      ) : sorted.length === 0 ? (
        <p className="rounded-lg bg-soft p-6 text-center text-ink/70">אין עדיין שורות ליום הזה. מייבאים מהיומן, מוסיפים שורה, או בוחרים משימות.</p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label="שורות התוכנית">
          {sorted.map((it) => (
            <PlanRow key={it.id} item={it} onSave={(p) => save(it.id, p)} onDelete={() => remove(it.id)} />
          ))}
        </ol>
      )}
    </div>
  )
}

// שורה אחת: שעות, כותרת, סוג, הערה, בוצע ומחיקה. שדה טקסט נשמר ביציאה ממנו
function PlanRow({ item, onSave, onDelete }: { item: PlanItem; onSave: (p: Partial<Pick<PlanItem, 'title' | 'start_time' | 'end_time' | 'kind' | 'note' | 'done'>>) => void; onDelete: () => void }) {
  const [title, setTitle] = useState(item.title)
  const [note, setNote] = useState(item.note ?? '')
  useEffect(() => setTitle(item.title), [item.title])
  useEffect(() => setNote(item.note ?? ''), [item.note])

  return (
    <li className={`rounded-lg bg-white p-3 shadow-[0_1px_3px_rgba(26,43,74,.12)] ${item.done ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={item.done} onChange={(e) => onSave({ done: e.target.checked })} />
          בוצע
        </label>
        <label className="sr-only" htmlFor={`from-${item.id}`}>משעה</label>
        <input id={`from-${item.id}`} type="time" className="rounded-md border border-line px-2 py-1 text-sm" value={item.start_time ?? ''} onChange={(e) => onSave({ start_time: e.target.value || null })} />
        <label className="sr-only" htmlFor={`to-${item.id}`}>עד שעה</label>
        <input id={`to-${item.id}`} type="time" className="rounded-md border border-line px-2 py-1 text-sm" value={item.end_time ?? ''} onChange={(e) => onSave({ end_time: e.target.value || null })} />
        <label className="sr-only" htmlFor={`kind-${item.id}`}>סוג</label>
        <select id={`kind-${item.id}`} className="rounded-md border border-line px-2 py-1 text-sm" value={item.kind} onChange={(e) => onSave({ kind: e.target.value as PlanKind })}>
          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <span className="rounded-md bg-soft px-2 py-0.5 text-xs text-ink/70">{SOURCE_LABEL[item.source]}</span>
        <button type="button" className="btn btn-danger ms-auto text-sm" onClick={onDelete}>מחיקה</button>
      </div>
      <label className="sr-only" htmlFor={`title-${item.id}`}>כותרת</label>
      <input
        id={`title-${item.id}`}
        className={`mt-2 w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-[16px] font-semibold hover:border-line focus:border-navy ${item.done ? 'line-through' : ''}`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title.trim() && title !== item.title ? onSave({ title: title.trim() }) : setTitle(item.title)}
      />
      <label className="sr-only" htmlFor={`note-${item.id}`}>הערה</label>
      <input
        id={`note-${item.id}`}
        className="mt-1 w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-sm text-ink/80 hover:border-line focus:border-navy"
        placeholder="הערה"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== (item.note ?? '') && onSave({ note: note.trim() || null })}
      />
    </li>
  )
}

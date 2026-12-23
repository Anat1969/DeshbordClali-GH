import { supabase } from './supabase'
import { api } from './api'

// תוכנית יומית: בשרת כשמחובר, ואחרת localStorage (מצב הדגמה)
export type PlanKind = 'meeting' | 'task' | 'email' | 'focus' | 'other'
export type PlanSource = 'manual' | 'calendar' | 'task' | 'email'

export interface PlanItem {
  id: string
  plan_date: string
  start_time: string | null // HH:MM
  end_time: string | null
  title: string
  kind: PlanKind
  source: PlanSource
  source_ref: string | null
  note: string | null
  done: boolean
  created_at: string
  urgency?: number // 1 = דחוף
  minutes?: number | null // משך בדקות. ריק: ברירת המחדל של הסוג
  auto?: boolean // השעה נקבעה בשיבוץ אוטומטי, ומותר להזיז אותה
}

export const KIND_LABEL: Record<PlanKind, string> = { meeting: 'פגישה', task: 'משימה', email: 'מייל', focus: 'עבודה ממוקדת', other: 'אחר' }
export const SOURCE_LABEL: Record<PlanSource, string> = { manual: 'ידני', calendar: 'מהיומן', task: 'ממשימה', email: 'ממייל' }

export interface PlanImport {
  source: Exclude<PlanSource, 'manual'>
  source_ref: string
  title: string
  start_time: string | null
  end_time: string | null
  kind: PlanKind
}

const LS = 'sc_plan_v1'
const T = 'yoman-plan'

function readLocal(): PlanItem[] {
  try {
    const raw = localStorage.getItem(LS)
    if (raw) return JSON.parse(raw) as PlanItem[]
  } catch { /* אחסון חסום */ }
  return []
}
function writeLocal(l: PlanItem[]) {
  try { localStorage.setItem(LS, JSON.stringify(l)) } catch { /* אחסון חסום */ }
}

export async function listPlan(date: string): Promise<PlanItem[]> {
  if (!supabase) return readLocal().filter((i) => i.plan_date === date)
  return (await api<{ items: PlanItem[] }>('list', { date }, T)).items
}

export async function createPlanItem(date: string, title: string, kind: PlanKind = 'other'): Promise<PlanItem> {
  if (!supabase) {
    const it: PlanItem = { id: crypto.randomUUID(), plan_date: date, start_time: null, end_time: null, title, kind, source: 'manual', source_ref: null, note: null, done: false, created_at: new Date().toISOString() }
    writeLocal([...readLocal(), it])
    return it
  }
  return (await api<{ item: PlanItem }>('create', { date, title, kind }, T)).item
}

export async function updatePlanItem(id: string, patch: Partial<Pick<PlanItem, 'title' | 'start_time' | 'end_time' | 'kind' | 'note' | 'done' | 'plan_date' | 'urgency' | 'minutes'>>): Promise<PlanItem> {
  if (!supabase) {
    const l = readLocal()
    const i = l.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('השורה לא נמצאה')
    l[i] = { ...l[i], ...patch, auto: 'start_time' in patch ? false : l[i].auto }
    writeLocal(l)
    return l[i]
  }
  return (await api<{ item: PlanItem }>('update', { id, patch }, T)).item
}

export async function deletePlanItem(id: string): Promise<void> {
  if (!supabase) {
    writeLocal(readLocal().filter((x) => x.id !== id))
    return
  }
  await api('delete', { id }, T)
}

// ייבוא מהיומן או מהמשימות ליום. שורה שכבר קיימת לא נכפלת
export async function importPlan(date: string, items: PlanImport[]): Promise<number> {
  if (!supabase) {
    const l = readLocal()
    let added = 0
    for (const r of items) {
      if (l.some((x) => x.plan_date === date && x.source === r.source && x.source_ref === r.source_ref)) continue
      l.push({ id: crypto.randomUUID(), plan_date: date, start_time: r.start_time, end_time: r.end_time, title: r.title, kind: r.kind, source: r.source, source_ref: r.source_ref, note: null, done: false, created_at: new Date().toISOString() })
      added++
    }
    writeLocal(l)
    return added
  }
  return (await api<{ added: number }>('import', { date, items }, T)).added
}

// פריקה: כמה שורות בבת אחת, כל אחת עם היום, השעה, המשך והדחיפות שזוהו בטקסט
export interface DumpRow { date: string; title: string; kind: PlanKind; start_time: string | null; minutes: number | null; urgency: number }
export async function dumpPlan(rows: DumpRow[]): Promise<number> {
  if (!supabase) {
    writeLocal([...readLocal(), ...rows.map((r): PlanItem => ({ id: crypto.randomUUID(), plan_date: r.date, start_time: r.start_time, end_time: null, title: r.title, kind: r.kind, source: 'manual', source_ref: null, note: null, done: false, created_at: new Date().toISOString(), urgency: r.urgency, minutes: r.minutes, auto: false }))])
    return rows.length
  }
  return (await api<{ added: number }>('dump', { items: rows }, T)).added
}

// פתיחת היום: מה שלא בוצע בימים קודמים עובר להיום, ומשימה פתוחה בלי יום נכנסת להיום
export async function syncPlan(date: string): Promise<PlanItem[]> {
  if (!supabase) {
    const l = readLocal().map((i) => (i.plan_date < date && !i.done && i.kind !== 'meeting' && i.source !== 'calendar' ? { ...i, plan_date: date, start_time: null, auto: false } : i))
    writeLocal(l)
    return l.filter((i) => i.plan_date === date)
  }
  return (await api<{ items: PlanItem[] }>('sync', { date }, T)).items
}

// שיבוץ: שעות חדשות לכמה שורות בבת אחת
export type SlotUpdate = { id: string; start_time: string | null; auto: boolean }
export async function bulkPlan(updates: SlotUpdate[]): Promise<void> {
  if (!updates.length) return
  if (!supabase) {
    const by = new Map(updates.map((u) => [u.id, u]))
    writeLocal(readLocal().map((i) => (by.has(i.id) ? { ...i, start_time: by.get(i.id)!.start_time, auto: by.get(i.id)!.auto } : i)))
    return
  }
  await api('bulk', { updates }, T)
}

// לאיזה יום ושעה משובצת כל משימה פתוחה
export type TaskLink = { source_ref: string; plan_date: string; start_time: string | null }
export async function planLinks(): Promise<Map<string, TaskLink>> {
  if (!supabase) return new Map()
  const { links } = await api<{ links: TaskLink[] }>('links', {}, T)
  return new Map(links.map((l) => [l.source_ref, l]))
}

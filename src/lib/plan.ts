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

export async function updatePlanItem(id: string, patch: Partial<Pick<PlanItem, 'title' | 'start_time' | 'end_time' | 'kind' | 'note' | 'done' | 'plan_date'>>): Promise<PlanItem> {
  if (!supabase) {
    const l = readLocal()
    const i = l.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('השורה לא נמצאה')
    l[i] = { ...l[i], ...patch }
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

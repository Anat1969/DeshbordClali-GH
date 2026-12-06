import { supabase } from './supabase'

// דף האפליקציות (ענת, 06.12.2026): פתיחת אפליקציה לפי מילות מפתח. קריאה בלבד מ-aoa_apps, ושמירה בזיכרון הדף לחצי שעה
export interface AppInfo { id: string; name: string; title: string; desc: string; words: string; url: string | null; github: string | null; created: string }

const CACHE = 'sc_apps_v1'
const asList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String)
  if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p.map(String) : [] } catch { return [] } }
  return []
}
const http = (u: unknown) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : null)
const clean = (s: unknown) => String(s ?? '').replace(/\*\*/g, '')

export async function loadApps(): Promise<AppInfo[]> {
  try {
    const c = JSON.parse(sessionStorage.getItem(CACHE) ?? 'null')
    if (c && Date.now() - c.at < 30 * 60_000) return c.list
  } catch { /* אין מטמון */ }
  if (!supabase) return []
  const { data, error } = await supabase.from('aoa_apps')
    .select('id:data->>id,name:data->>name,title:data->>title,desc:data->>desc,tag:data->>tag,keywords:data->keywords,concepts:data->concepts,domains:data->domains,web:data->>websiteUrl,preview:data->>previewUrl,github:data->>githubUrl,created:data->>createdAt')
    .limit(500)
  if (error) throw error
  const list: AppInfo[] = (data ?? []).map((r: Record<string, unknown>) => ({
    id: String(r.id ?? ''),
    name: clean(r.name || r.title),
    title: clean(r.title),
    desc: clean(r.desc),
    words: [...asList(r.keywords), ...asList(r.concepts), ...asList(r.domains), clean(r.tag)].join(' '),
    url: http(r.web) ?? http(r.preview),
    github: http(r.github),
    created: String(r.created ?? '').slice(0, 10),
  })).filter((a) => a.name)
  try { sessionStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), list })) } catch { /* אחסון מלא */ }
  return list
}

// דירוג: התאמה בשם שווה יותר ממילת מפתח, ומילת מפתח יותר מהתיאור. כל מילה בחיפוש צריכה להופיע איפשהו
export function searchApps(list: AppInfo[], q: string): AppInfo[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return list.map((a) => {
    const name = `${a.name} ${a.title}`.toLowerCase(), kw = a.words.toLowerCase(), desc = a.desc.toLowerCase()
    let score = 0
    for (const w of words) {
      const s = (name.includes(w) ? 5 : 0) + (kw.includes(w) ? 3 : 0) + (desc.includes(w) ? 1 : 0)
      if (!s) return { a, score: 0 }
      score += s
    }
    return { a, score: score + (a.url ? 1 : 0) }
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score).slice(0, 8).map((x) => x.a)
}

// נבנתה היום או שודרגה: לפי תאריך היצירה של הרשומה, מול תאריך הדוח, דרך כתובת הריפו
export function builtOn(list: AppInfo[], repo: string, day: string): boolean {
  const a = list.find((x) => x.github && x.github.replace(/\/+$/, '').toLowerCase().endsWith(`/${repo.toLowerCase()}`))
  return !!a && a.created === day
}

import { supabase } from './supabase'
import { api } from './api'

// חדשות היום: בינה מלאכותית ואדריכלות ועירוניות, מהעולם ומהארץ. השרת קורא RSS, בלי בינה ובלי טוקנים
export interface NewsItem { title: string; url: string; source: string; date: string; feature?: boolean }
export interface News { at: string; ai_world: NewsItem[]; ai_il: NewsItem[]; arch_world: NewsItem[]; arch_il: NewsItem[] }

const LS = 'yoman_news_v1'
const FRESH = 30 * 60000

export async function getNews(): Promise<News | null> {
  if (!supabase) return null
  try {
    const c = JSON.parse(localStorage.getItem(LS) ?? 'null') as { t: number; n: News } | null
    if (c && Date.now() - c.t < FRESH) return c.n
  } catch { /* מטמון פגום */ }
  const n = await api<News>('news', {}, 'yoman-news')
  try { localStorage.setItem(LS, JSON.stringify({ t: Date.now(), n })) } catch { /* אחסון חסום */ }
  return n
}

// לפני כמה זמן, בעברית קצרה
export function ago(iso: string): string {
  const m = Math.max(1, Math.round((Date.now() - +new Date(iso)) / 60000))
  if (m < 60) return `לפני ${m} דק'`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : `לפני ${h} שעות`
  const d = Math.round(h / 24)
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`
}

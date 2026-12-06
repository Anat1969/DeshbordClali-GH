// חדשות היום לדף ההשראה: בינה מלאכותית (כולל פיצ'רים חדשים) ואדריכלות ועירוניות, מהעולם ומהארץ.
// קורא מקורות RSS ציבוריים, בלי בינה ובלי טוקנים. מטמון בזיכרון לחצי שעה. אותו מפתח אישי כמו yoman-inspire
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-yoman-key',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

const AI_IL = /AI|בינה|מודל|Claude|GPT|Gemini|סוכנ|אנתרופיק|OpenAI|ג'מיני|צ'אט|אנבידיה|Nvidia/i
const ARCH_IL = /אדריכל|תכנון|עירונ|התחדשות|מרחב ציבורי|המרחב הציבורי|תוכנית מתאר|רכבת|תחבורה ציבורית|פארק|ועדה המקומית|ועדה המחוזית|היתר|תמ"א|פינוי|רחוב/

type Feed = { url: string; source: string; filter?: RegExp }
// ארבע קבוצות: נושא ומקום
const GROUPS: Record<string, Feed[]> = {
  ai_world: [
    { url: 'https://openai.com/news/rss.xml', source: 'OpenAI' },
    { url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', source: 'Google AI' },
    { url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', source: 'The Verge' },
  ],
  // בארץ: חדשות גוגל וגיקטיים חסומים לשרת, ולכן ynet דיגיטל וגלובס טכנולוגיה, מסוננים לבינה מלאכותית
  ai_il: [
    { url: 'https://www.ynet.co.il/Integration/StoryRss544.xml', source: 'ynet', filter: AI_IL },
    { url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=594', source: 'גלובס', filter: AI_IL },
  ],
  arch_world: [
    { url: 'https://www.dezeen.com/architecture/feed/', source: 'Dezeen' },
    { url: 'https://feeds.feedburner.com/Archdaily', source: 'ArchDaily' },
    { url: 'https://www.planetizen.com/frontpage/feed', source: 'Planetizen' },
  ],
  // בארץ: מדורי הנדל"ן של גלובס ו-TheMarker, רק ידיעות על תכנון, עירוניות ואדריכלות (לא מחירי דירות)
  arch_il: [
    { url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=607', source: 'גלובס', filter: ARCH_IL },
    { url: 'https://www.themarker.com/srv/tm-real-estate', source: 'TheMarker', filter: ARCH_IL },
  ],
}

// פיצ'ר חדש: הכרזה, השקה או יכולת
const FEATURE = /introduc|launch|now available|rolling out|releas|new feature|announc|meet |unveil|משיק|השקה|חדש|הכריז|זמין/i

const decode = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#0*39;|&apos;|&#8217;|&rsquo;/g, "'").replace(/&#8216;|&lsquo;/g, "'")
  .replace(/&#822[01];|&[lr]dquo;/g, '"').replace(/&#8211;|&ndash;/g, '–').replace(/&#8212;|&mdash;/g, '—')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, ' ').trim()

const tag = (block: string, names: string[]) => {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`, 'i'))
    if (m) return decode(m[1])
  }
  return ''
}

type Item = { title: string; url: string; source: string; date: string; feature?: boolean }

async function read(f: Feed): Promise<Item[]> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 8000)
  try {
    const r = await fetch(f.url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (yoman news reader)' } })
    if (!r.ok) return []
    const xml = await r.text()
    const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? []
    return blocks.slice(0, 40).flatMap((b) => {
      let title = tag(b, ['title'])
      let link = tag(b, ['link'])
      if (!link) link = b.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? ''
      const raw = tag(b, ['pubDate', 'published', 'updated', 'dc:date'])
      const d = raw ? new Date(raw) : null
      if (!title || !link || !d || isNaN(+d)) return []
      // בחדשות גוגל שם המקור בסוף הכותרת, אחרי מקף
      let source = f.source
      if (!source) {
        const m = title.match(/^(.*) - ([^-]{2,40})$/)
        if (m) { title = m[1].trim(); source = m[2].trim() }
      }
      if (f.filter && !f.filter.test(title)) return []
      return [{ title, url: link.trim(), source: source || 'חדשות', date: d.toISOString() }]
    })
  } catch { return [] } finally { clearTimeout(t) }
}

// קבוצה: כל המקורות, בלי כפילויות, החדשים קודם, ולא יותר משלוש ידיעות ממקור אחד
async function group(feeds: Feed[], ai: boolean): Promise<Item[]> {
  const all = (await Promise.all(feeds.map(read))).flat()
  const seen = new Set<string>()
  const per = new Map<string, number>()
  const week = Date.now() - 7 * 86400000
  return all
    .filter((i) => +new Date(i.date) > week)
    .sort((a, b) => +new Date(b.date) - +new Date(a.date))
    .filter((i) => {
      const k = i.title.slice(0, 40).toLowerCase()
      if (seen.has(k)) return false
      seen.add(k)
      const n = (per.get(i.source) ?? 0) + 1
      per.set(i.source, n)
      return n <= 3
    })
    .slice(0, 6)
    .map((i) => (ai && FEATURE.test(i.title) ? { ...i, feature: true } : i))
}

let cache: { at: number; body: unknown } | null = null

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const key = req.headers.get('x-yoman-key') ?? ''
  if (key.length < 20) return json({ error: 'unauthorized' }, 401)
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: k } = await sb.from('yoman_keys').select('key_hash').eq('key_hash', await sha256(key)).maybeSingle()
  if (!k) return json({ error: 'unauthorized' }, 401)

  if (cache && Date.now() - cache.at < 30 * 60000) return json(cache.body)
  const names = Object.keys(GROUPS)
  const lists = await Promise.all(names.map((n) => group(GROUPS[n], n.startsWith('ai'))))
  const body = { at: new Date().toISOString(), ...Object.fromEntries(names.map((n, i) => [n, lists[i]])) }
  if (lists.some((l) => l.length)) cache = { at: Date.now(), body }
  return json(body)
})

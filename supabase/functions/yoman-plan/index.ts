// תוכנית עבודה יומית: רשימה לפי יום, הוספה, עדכון, מחיקה, וייבוא מהיומן או מהמשימות.
// אותו מפתח אישי כמו yoman-tasks. ייבוא כפול נמנע לפי (בעלים, יום, מקור, מזהה מקור)
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-yoman-key',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

const COLS = 'id,plan_date,start_time,end_time,title,kind,source,source_ref,note,done,created_at'
const KINDS = ['meeting', 'task', 'email', 'focus', 'other']
const SOURCES = ['manual', 'calendar', 'task', 'email']
// שעה בפורמט HH:MM בלבד, או ריק
const hhmm = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null)
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const key = req.headers.get('x-yoman-key') ?? ''
  if (key.length < 20) return json({ error: 'unauthorized' }, 401)
  const owner = await sha256(key)

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: k } = await sb.from('yoman_keys').select('key_hash').eq('key_hash', owner).maybeSingle()
  if (!k) return json({ error: 'unauthorized' }, 401)

  let b: Record<string, any>
  try { b = await req.json() } catch { return json({ error: 'bad_json' }, 400) }

  switch (b.action) {
    case 'list': {
      const date = isoDate(b.date)
      if (!date) return json({ error: 'bad_date' }, 400)
      const { data, error } = await sb.from('yoman_plan_items').select(COLS).eq('owner_hash', owner).eq('plan_date', date).order('start_time', { ascending: true, nullsFirst: false }).limit(300)
      return error ? json({ error: error.message }, 500) : json({ items: data })
    }

    case 'create': {
      const date = isoDate(b.date)
      const title = str(b.title, 200)
      if (!date || !title) return json({ error: 'missing_fields' }, 400)
      const { data, error } = await sb.from('yoman_plan_items').insert({
        owner_hash: owner,
        plan_date: date,
        title,
        start_time: hhmm(b.start_time),
        end_time: hhmm(b.end_time),
        kind: KINDS.includes(b.kind) ? b.kind : 'other',
        source: 'manual',
        note: str(b.note, 6000) || null,
      }).select(COLS).single()
      return error ? json({ error: error.message }, 500) : json({ item: data })
    }

    case 'update': {
      const p = b.patch ?? {}
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if ('title' in p) { const t = str(p.title, 200); if (t) patch.title = t }
      if ('start_time' in p) patch.start_time = hhmm(p.start_time)
      if ('end_time' in p) patch.end_time = hhmm(p.end_time)
      if ('kind' in p && KINDS.includes(p.kind)) patch.kind = p.kind
      if ('note' in p) patch.note = str(p.note, 6000) || null
      if (typeof p.done === 'boolean') patch.done = p.done
      // העברה ליום אחר (סגירת ערב: "מה שלא נגמר עובר למחר")
      if ('plan_date' in p) { const d = isoDate(p.plan_date); if (d) patch.plan_date = d }
      const { data, error } = await sb.from('yoman_plan_items').update(patch).eq('id', b.id).eq('owner_hash', owner).select(COLS).single()
      return error ? json({ error: error.message }, 500) : json({ item: data })
    }

    case 'delete': {
      const { error } = await sb.from('yoman_plan_items').delete().eq('id', b.id).eq('owner_hash', owner)
      return error ? json({ error: error.message }, 500) : json({ ok: true })
    }

    // ייבוא: שורות מהיומן או מהמשימות ליום אחד. שורה שכבר קיימת נשארת כמות שהיא
    case 'import': {
      const date = isoDate(b.date)
      if (!date) return json({ error: 'bad_date' }, 400)
      const rows = (Array.isArray(b.items) ? b.items : []).slice(0, 100).flatMap((r: Record<string, any>) => {
        const source = SOURCES.includes(r.source) && r.source !== 'manual' ? r.source : null
        const title = str(r.title, 200)
        if (!source || !title || !str(r.source_ref, 100)) return []
        return [{
          owner_hash: owner,
          plan_date: date,
          title,
          start_time: hhmm(r.start_time),
          end_time: hhmm(r.end_time),
          kind: KINDS.includes(r.kind) ? r.kind : 'other',
          source,
          source_ref: str(r.source_ref, 100),
        }]
      })
      if (!rows.length) return json({ added: 0 })
      const { data, error } = await sb.from('yoman_plan_items').upsert(rows, { onConflict: 'owner_hash,plan_date,source,source_ref', ignoreDuplicates: true }).select(COLS)
      return error ? json({ error: error.message }, 500) : json({ added: data?.length ?? 0, items: data })
    }

    default:
      return json({ error: 'unknown_action' }, 400)
  }
})

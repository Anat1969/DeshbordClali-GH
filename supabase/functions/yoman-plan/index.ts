// תוכנית עבודה יומית: רשימה לפי יום, הוספה, עדכון, מחיקה, וייבוא מהיומן או מהמשימות.
// משימה ושורה ביום הן דבר אחד (ענת, 23.12.2026): שורת עבודה נוצרת יחד עם משימה, ו"בוצע" מסומן בשתיהן.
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

const COLS = 'id,plan_date,start_time,end_time,title,kind,source,source_ref,note,done,created_at,urgency,minutes,auto'
const BUCKET = 'yoman-documents'
const KINDS = ['meeting', 'task', 'email', 'focus', 'other']
const SOURCES = ['manual', 'calendar', 'task', 'email']
// שעה בפורמט HH:MM בלבד, או ריק
const hhmm = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null)
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const mins = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 5 && n <= 600 ? n : null }
// שורת עבודה (לא פגישה ולא מייל) היא גם משימה ברשימת המשימות
const isWork = (kind: string) => kind !== 'meeting' && kind !== 'email'
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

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

  // שורה חדשה. שורת עבודה נוצרת יחד עם משימה, ומקושרת אליה
  const row = async (date: string, r: Record<string, any>) => {
    const kind = KINDS.includes(r.kind) ? r.kind : 'other'
    const title = str(r.title, 200)
    const start = hhmm(r.start_time)
    let ref: string | null = null
    if (isWork(kind)) {
      const { data: t } = await sb.from('yoman_tasks').insert({ owner_hash: owner, text: title }).select('id').single()
      ref = t?.id ?? null
    }
    return {
      owner_hash: owner, plan_date: date, title, kind, start_time: start, end_time: null,
      source: ref ? 'task' : 'manual', source_ref: ref, note: str(r.note, 6000) || null,
      urgency: r.urgency ? 1 : 0, minutes: mins(r.minutes), auto: false,
    }
  }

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
      const { data, error } = await sb.from('yoman_plan_items').insert(await row(date, b)).select(COLS).single()
      return error ? json({ error: error.message }, 500) : json({ item: data })
    }

    // פריקה: כמה שורות בבת אחת, כל אחת עם היום, השעה, המשך והדחיפות שזוהו בטקסט
    case 'dump': {
      const rows = []
      for (const r of (Array.isArray(b.items) ? b.items : []).slice(0, 40)) {
        const date = isoDate(r?.date)
        if (date && str(r?.title, 200)) rows.push(await row(date, r))
      }
      if (!rows.length) return json({ added: 0 })
      const { data, error } = await sb.from('yoman_plan_items').insert(rows).select(COLS)
      return error ? json({ error: error.message }, 500) : json({ added: data?.length ?? 0 })
    }

    // פתיחת היום: מה שלא בוצע בימים קודמים עובר להיום, ומשימה פתוחה שאין לה יום נכנסת להיום
    case 'sync': {
      const date = isoDate(b.date)
      if (!date) return json({ error: 'bad_date' }, 400)
      const q = () => sb.from('yoman_plan_items')
      const [{ data: old }, { data: now }] = await Promise.all([
        q().select('id,source,source_ref').eq('owner_hash', owner).lt('plan_date', date).gte('plan_date', addDays(date, -60)).eq('done', false).neq('kind', 'meeting').neq('source', 'calendar').limit(300),
        q().select('source,source_ref').eq('owner_hash', owner).eq('plan_date', date).limit(300),
      ])
      const seen = new Set((now ?? []).filter((r) => r.source_ref).map((r) => `${r.source}:${r.source_ref}`))
      const move: string[] = []
      const drop: string[] = []
      for (const r of old ?? []) {
        const k = r.source_ref ? `${r.source}:${r.source_ref}` : ''
        if (k && seen.has(k)) drop.push(r.id)
        else { move.push(r.id); if (k) seen.add(k) }
      }
      if (drop.length) await q().delete().in('id', drop).eq('owner_hash', owner)
      if (move.length) await q().update({ plan_date: date, start_time: null, end_time: null, auto: false, updated_at: new Date().toISOString() }).in('id', move).eq('owner_hash', owner)
      // משימות פתוחות בלי שום שורה בתוכנית
      const { data: open } = await sb.from('yoman_tasks').select('id,text').eq('owner_hash', owner).eq('done', false).order('created_at', { ascending: true }).limit(200)
      if (open?.length) {
        const { data: linked } = await q().select('source_ref').eq('owner_hash', owner).eq('source', 'task').in('source_ref', open.map((t) => t.id))
        const have = new Set((linked ?? []).map((r) => r.source_ref))
        const add = open.filter((t) => !have.has(t.id)).map((t) => ({ owner_hash: owner, plan_date: date, title: str(t.text, 200), kind: 'task', source: 'task', source_ref: t.id }))
        if (add.length) await q().upsert(add, { onConflict: 'owner_hash,plan_date,source,source_ref', ignoreDuplicates: true })
      }
      const { data, error } = await q().select(COLS).eq('owner_hash', owner).eq('plan_date', date).order('start_time', { ascending: true, nullsFirst: false }).limit(300)
      return error ? json({ error: error.message }, 500) : json({ items: data, moved: move.length })
    }

    // שיבוץ: עדכון שעות לכמה שורות בבת אחת
    case 'bulk': {
      const ups = (Array.isArray(b.updates) ? b.updates : []).slice(0, 80)
      await Promise.all(ups.map((u: Record<string, any>) =>
        sb.from('yoman_plan_items').update({ start_time: hhmm(u.start_time), end_time: null, auto: u.auto === true, updated_at: new Date().toISOString() }).eq('id', u.id).eq('owner_hash', owner)))
      return json({ ok: true, n: ups.length })
    }

    // לאיזה יום ושעה משובצת כל משימה פתוחה (למסך המשימות)
    case 'links': {
      const { data, error } = await sb.from('yoman_plan_items').select('source_ref,plan_date,start_time').eq('owner_hash', owner).eq('source', 'task').eq('done', false).limit(500)
      return error ? json({ error: error.message }, 500) : json({ links: data })
    }

    case 'update': {
      const p = b.patch ?? {}
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if ('title' in p) { const t = str(p.title, 200); if (t) patch.title = t }
      if ('start_time' in p) { patch.start_time = hhmm(p.start_time); patch.auto = p.auto === true }
      if ('urgency' in p) patch.urgency = p.urgency ? 1 : 0
      if ('minutes' in p) patch.minutes = mins(p.minutes)
      if ('end_time' in p) patch.end_time = hhmm(p.end_time)
      if ('kind' in p && KINDS.includes(p.kind)) patch.kind = p.kind
      if ('note' in p) patch.note = str(p.note, 6000) || null
      if (typeof p.done === 'boolean') patch.done = p.done
      // העברה ליום אחר (סגירת ערב: "מה שלא נגמר עובר למחר")
      if ('plan_date' in p) { const d = isoDate(p.plan_date); if (d) patch.plan_date = d }
      const { data, error } = await sb.from('yoman_plan_items').update(patch).eq('id', b.id).eq('owner_hash', owner).select(COLS).single()
      if (error) return json({ error: error.message }, 500)
      // אותו דבר במשימה המקושרת: בוצע וכותרת
      if (data.source === 'task' && data.source_ref) {
        const tp: Record<string, unknown> = {}
        if (typeof p.done === 'boolean') { tp.done = p.done; tp.done_at = p.done ? new Date().toISOString() : null }
        if (patch.title) tp.text = patch.title
        if (Object.keys(tp).length) await sb.from('yoman_tasks').update(tp).eq('id', data.source_ref).eq('owner_hash', owner)
      }
      return json({ item: data })
    }

    case 'delete': {
      // שורה שמקושרת למשימה: המשימה נמחקת איתה (כולל הקבצים שלה), אחרת היא תחזור ליום מחר
      const { data: it } = await sb.from('yoman_plan_items').select('source,source_ref').eq('id', b.id).eq('owner_hash', owner).maybeSingle()
      if (it?.source === 'task' && it.source_ref) {
        const { data: t } = await sb.from('yoman_tasks').select('docs').eq('id', it.source_ref).eq('owner_hash', owner).maybeSingle()
        const prefix = `${owner.slice(0, 16)}/tasks/`
        const paths = ((t?.docs ?? []) as { kind: string; path?: string }[]).flatMap((d) => (d.kind === 'file' && d.path?.startsWith(prefix) ? [d.path] : []))
        if (paths.length) await sb.storage.from(BUCKET).remove(paths)
        await sb.from('yoman_tasks').delete().eq('id', it.source_ref).eq('owner_hash', owner)
      }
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

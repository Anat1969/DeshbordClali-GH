// בדיקת המודלים (ענת, 06.12.2026): המודל claude-sonnet-4-5 הוצא משימוש ב-30.11.2026, וכל חילוץ ממסמך נכשל בשקט עד שענת גילתה.
// כל לילה: כל מודל שבשימוש נבדק מול Anthropic (בלי טוקנים), וגם מודל שנקבע בסוד של הפרויקט.
// דף ההוצאה משימוש נסרק, כדי להתריע לפני היום שבו המודל נעלם. ממצא נכנס לתור המשרד ומגיע לתדריך הבוקר.
// הפעלה: pg_cron עם x-cron-secret, כמו משמרת המשרד.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const REPO = 'Anat1969/DeshbordClali-GH'
const PROJECT = 'ktqmwpbzcnzkhjskqisy'
const DOCS = 'https://platform.claude.com/docs/en/about-claude/model-deprecations'
// המודלים שבשימוש בפונקציות של הפרויקט (סריקה מלאה, 06.12.2026)
const IN_USE = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5']
// סודות שמחזיקים שם של מודל. ערך שלהם גובר על הקוד, ולכן גם הוא נבדק
const MODEL_SECRETS = ['CLAUDE_MODEL', 'KNO_MODEL', 'ANTHROPIC_MODEL']

type Finding = { model: string; where: string; status: 'gone' | 'warned'; detail: string }

async function check(key: string, model: string): Promise<number> {
  const r = await fetch(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, {
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(10000),
  })
  await r.body?.cancel()
  return r.status
}

function prompt(model: string, where: string, detail: string) {
  return [
    'בדיקת סף, חובה לפני כל פעולה:',
    `1. הפרומפט הזה מיועד לריפו ${REPO} בלבד. הרץ git remote get-url origin, ואם הכתובת לא מסתיימת ב-${REPO}: עצור מיד וכתוב "עצרתי: ריפו שגוי".`,
    '',
    `משימה: המודל ${model} לא זמין או עומד לצאת משימוש.`,
    `איפה: ${where}`,
    `מה נמצא: ${detail}`,
    '',
    'מה לעשות:',
    `1. בכלי Supabase, פרויקט ${PROJECT}: עבור על כל פונקציות ה-Edge, ומצא כל שימוש ב-${model}.`,
    '2. החלף במודל העדכני מאותה רמה (sonnet, haiku או opus), לפי GET https://api.anthropic.com/v1/models ודף ההוצאה משימוש. אל תשנה שום דבר אחר בקוד.',
    '3. פרוס כל פונקציה שהשתנתה בדיוק עם אותם קבצים ואותו verify_jwt, וקרא אותה שוב כדי לוודא.',
    `4. אם המודל מגיע מסוד (${MODEL_SECRETS.join(', ')}): אל תשנה סודות. כתוב לענת בדיוק איזה סוד לעדכן ולאיזה ערך.`,
    `5. עדכן את IN_USE ב-supabase/functions/yoman-models/index.ts ואת המודלים ב-yoman-work וב-yoman-api בריפו הזה, ומזג ל-main.`,
    '',
    'בסוף, שורה אחרונה בדיוק בפורמט: "תוצאה: הצליח | <מה הוחלף>" או "תוצאה: נכשל | <מה נדרש מענת>".',
  ].join('\n')
}

async function propose(sb: SupabaseClient, f: Finding, day: string): Promise<boolean> {
  const gone = f.status === 'gone'
  const { error } = await sb.from('yoman_office_jobs').insert({
    kind: 'model_fix', level: 2, executor: 'claude_code', status: 'proposed', source: 'system',
    title: gone ? `המודל ${f.model} לא זמין יותר` : `המודל ${f.model} מופיע בדף ההוצאה משימוש`,
    found: `${f.where}. ${f.detail}`,
    why: gone ? 'כל פעולת בינה שמשתמשת בו נכשלת עכשיו, בלי הודעה ברורה.' : 'ביום ההוצאה, כל פעולת בינה שמשתמשת בו תיכשל בשקט.',
    solution: 'החלפה למודל העדכני מאותה רמה בכל הפונקציות, בלי שינוי אחר בקוד.',
    value: 'החילוץ ממסמכים, השיחה והאפליקציות שתלויות במודל ממשיכים לעבוד.',
    risks: 'פריסה של הפונקציות שהשתנו. מודל מסוד דורש עדכון ידני שלך.',
    app_name: 'יומן', repo: REPO, live_url: 'https://yoman-gh.vercel.app/office',
    score: gone ? 95 : 70,
    // ממצא אחד לכל מודל ומצב: התראה שנדחתה לא חוזרת, ומודל שנעלם פותח עבודה חדשה גם אם הייתה התראה
    dedupe_key: `model:${f.status}:${f.model}${gone ? `:${day.slice(0, 7)}` : ''}`,
    prompt: prompt(f.model, f.where, f.detail),
  })
  if (error && !/duplicate key/i.test(error.message)) throw new Error(error.message)
  return !error
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: cfg } = await sb.from('yoman_office_config').select('cron_secret').eq('id', 1).maybeSingle()
  if (!cfg?.cron_secret || req.headers.get('x-cron-secret') !== cfg.cron_secret) return json({ error: 'unauthorized' }, 401)
  const key = Deno.env.get('ANTHROPIC_API_KEY')
  if (!key) return json({ error: 'no_anthropic_key' }, 503)

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
  const targets = new Map<string, string>(IN_USE.map((m) => [m, 'בקוד של פונקציות הפרויקט']))
  for (const s of MODEL_SECRETS) {
    const v = (Deno.env.get(s) ?? '').trim()
    if (/^claude-[a-z0-9.-]+$/.test(v)) targets.set(v, `בסוד ${s} של הפרויקט (גובר על הקוד)`)
  }

  const findings: Finding[] = []
  const ok: string[] = []
  for (const [model, where] of targets) {
    const st = await check(key, model).catch(() => 0)
    if (st === 404) findings.push({ model, where, status: 'gone', detail: 'Anthropic מחזיר 404: המודל לא קיים או הוצא משימוש.' })
    else if (st === 200) ok.push(model)
  }

  // התרעה מראש: הדף הוא טבלה, "מודל, מצב, תאריך הוצאה, תאריך פרישה". קוראים רק את המצב שבא מיד אחרי שם המודל,
  // כי מילים כמו Retired בשורות השכנות הן של מודלים אחרים (בדיקה ראשונה, 06.12.2026: שלוש התראות שווא)
  let docsRead = false
  const states: Record<string, string> = {}
  try {
    const html = await (await fetch(DOCS, { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'yoman-models' } })).text()
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    docsRead = text.length > 2000
    for (const model of ok) {
      const esc = model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // שם המודל המדויק (לא חלק משם ארוך יותר), ואחריו המצב והתאריכים של אותה שורה
      const m = text.match(new RegExp(`(?<![\\w-])${esc}(?:-\\d{8})?\\s+(Active|Deprecated|Retired|Legacy)\\b\\s*((?:[A-Z][a-z]+ \\d{1,2}, \\d{4}|N/A|To be announced|Not sooner than [A-Z][a-z]+ \\d{1,2}, \\d{4})\\s*){0,2}`))
      if (!m) continue
      states[model] = m[1]
      if (m[1] !== 'Active') findings.push({ model, where: targets.get(model)!, status: 'warned', detail: `בדף ההוצאה משימוש: ${m[0].trim()}` })
    }
  } catch { /* הדף לא זמין: בודקים רק זמינות */ }

  let opened = 0
  for (const f of findings) if (await propose(sb, f, day)) opened++

  const summary = findings.length
    ? `נבדקו ${targets.size} מודלים: ${findings.filter((f) => f.status === 'gone').length} לא זמינים, ${findings.filter((f) => f.status === 'warned').length} בדף ההוצאה משימוש. נפתחו ${opened} הצעות.`
    : `נבדקו ${targets.size} מודלים, כולם זמינים${docsRead ? ' ואף אחד לא בדף ההוצאה משימוש' : ''}.`
  return json({ ok: true, summary, checked: [...targets.keys()], states, findings, docsRead })
})

import { addDays, parseIso, toIso, weekdayOf } from './dateUtils'
import type { DumpRow, PlanKind } from './plan'

// פריקה (ענת, 23.12.2026): כותבים כל מה שצריך לעשות, שורה לכל דבר, והמערכת מבינה לבד
// יום ("מחר", "ביום שלישי", "25.12"), שעה ("ב-10", "14:30"), משך ("חצי שעה", "20 דק'"), דחיפות ("דחוף", "!") וסוג (פגישה, מייל).
// בלי בינה: מיידי, חינם, ותמיד אותה תוצאה. מה שזוהה מוצג מתחת לתיבה לפני השליחה.

const DAYS: [RegExp, number][] = [[/ראשון|א['׳]/, 0], [/שני|ב['׳]/, 1], [/שלישי|ג['׳]/, 2], [/רביעי|ד['׳]/, 3], [/חמישי|ה['׳]/, 4], [/שישי|ו['׳]/, 5], [/שבת/, 6]]
const PARTS: [RegExp, string][] = [[/(?:^|\s)בבוקר(?=\s|$)/, '09:00'], [/(?:^|\s)בצהריים(?=\s|$)/, '13:00'], [/(?:^|\s)אחר הצהריים(?=\s|$)/, '16:00'], [/(?:^|\s)בערב(?=\s|$)/, '19:00']]
const pad = (n: number) => String(n).padStart(2, '0')

export function parseLine(raw: string, base: string): DumpRow | null {
  let s = ' ' + raw.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim() + ' '
  if (!s.trim()) return null
  const cut = (re: RegExp) => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m }

  // דחיפות
  let urgency = 0
  if (cut(/\s(?:דחוף|דחופה|בהול|בהולה)(?=[\s,.!:]|$)/)) urgency = 1
  if (/!/.test(s)) { urgency = 1; s = s.replace(/!+/g, ' ') }

  // משך
  let minutes: number | null = null
  let m: RegExpMatchArray | null
  if (cut(/\sשעה וחצי(?=\s)/)) minutes = 90
  else if (cut(/\sשעתיים(?=\s)/)) minutes = 120
  else if (cut(/\s(?:ל)?חצי שעה(?=\s)/)) minutes = 30
  else if (cut(/\s(?:ל)?רבע שעה(?=\s)/)) minutes = 15
  else if ((m = cut(/\s(\d{1,3})\s*(?:דקות|דק['׳]?|ד['׳])(?=\s)/))) minutes = Number(m[1])
  else if ((m = cut(/\s(\d)\s*שעות(?=\s)/))) minutes = Number(m[1]) * 60
  else if (cut(/\s(?:ל|למשך )?שעה(?=\s)/)) minutes = 60
  if (minutes != null && (minutes < 5 || minutes > 600)) minutes = null

  // יום
  let date = base
  if ((m = cut(/\s(?:ב-?|עד ה?-?)?(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?=[\s,]|$)/))) {
    const d = Number(m[1]), mo = Number(m[2])
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      const by = parseIso(base).y
      let y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : by
      if (!m[3] && toIso(y, mo - 1, d) < addDays(base, -30)) y++
      date = toIso(y, mo - 1, d)
    }
  } else if (cut(/\sמחרתיים(?=[\s,]|$)/)) date = addDays(base, 2)
  else if (cut(/\sמחר(?=[\s,]|$)/)) date = addDays(base, 1)
  else if (cut(/\sהיום(?=[\s,]|$)/)) date = base
  else if ((m = cut(/\s(?:ב|ל)?יום (ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|[א-ו]['׳])(?=[\s,]|$)/))) {
    const wd = DAYS.find(([re]) => re.test(m![1]))![1]
    date = addDays(base, (wd - weekdayOf(base) + 7) % 7 || 7)
  }

  // שעה
  let start: string | null = null
  if ((m = cut(/\s(?:בשעה |ב-?)?(\d{1,2}):(\d{2})(?=[\s,]|$)/))) {
    if (Number(m[1]) < 24 && Number(m[2]) < 60) start = `${pad(Number(m[1]))}:${m[2]}`
  } else if ((m = cut(/\s(?:בשעה |ב-)(\d{1,2})(?=[\s,]|$)/))) {
    let h = Number(m[1])
    if (h >= 1 && h <= 6) h += 12 // "ב-3" הוא שלוש אחר הצהריים
    if (h < 24) start = `${pad(h)}:00`
  } else {
    for (const [re, t] of PARTS) if (cut(re)) { start = t; break }
  }

  // סוג
  // פגישה רק כשהשורה פותחת בה ("סיכום ישיבה" הוא משימה)
  const kind: PlanKind = /^\s*(?:פגישה|פגישת|ישיבה|ישיבת|זום|ועדה|ועדת|סיור)(?=\s)|\sפגישה עם\s/.test(s) ? 'meeting' : /^\s*מייל(?=\s)|\sלשלוח מייל\s|להשיב ל|לענות ל/.test(s) ? 'email' : 'task'

  const title = s.replace(/\s+/g, ' ').replace(/^[\s,.:–-]+|[\s,.:–-]+$/g, '')
  if (!title) return null
  return { date, title: title.slice(0, 200), kind, start_time: start, minutes, urgency }
}

// שורה לכל דבר. גם נקודה-פסיק מפרידה
export const parseDump = (text: string, base: string): DumpRow[] =>
  text.split(/\n|;/).flatMap((l) => { const r = parseLine(l, base); return r ? [r] : [] })

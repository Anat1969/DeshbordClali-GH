import type { Contact } from './work'

// כפילויות בספר אנשי הקשר: אותו אדם בכתיב אחר, בסדר מילים אחר, או עם אותו מייל או טלפון.
// לא מאחדים לבד: מציגים זוג, וענת מחליטה (07.12.2026)

// מילים שלא מזהות אדם: תואר, סוג חברה, מקצוע
const NOISE = new Set(['אד', 'אדר', 'אדריכל', 'אדריכלים', 'אדריכלות', 'בעמ', 'חברה', 'לבניה', 'לבנין', 'לבניין', 'השקעות', 'ייזום', 'ובנייה', 'בע'])

const words = (name: string) => name
  .replace(/["'׳״`.,()\-–]/g, ' ')
  .split(/\s+/)
  .map((w) => w.trim())
  .filter((w) => w && !NOISE.has(w))

// מרחק עריכה עם החלפת סדר של שתי אותיות סמוכות (גיא מול גאי)
function dist(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

export interface Dupe { a: Contact; b: Contact; why: string }
export const dupeKey = (d: Dupe) => [d.a.name, d.b.name].sort().join('|')

export function findDupes(list: Contact[]): Dupe[] {
  const prep = list.map((c) => {
    const w = words(c.name)
    return { c, w, key: [...w].sort().join(' '), phone: c.phone.replace(/\D/g, '').slice(-9), mail: c.email.toLowerCase() }
  })
  const out: Dupe[] = []
  for (let i = 0; i < prep.length; i++) {
    for (let j = i + 1; j < prep.length; j++) {
      const x = prep[i], y = prep[j]
      let why = ''
      if (x.mail && x.mail === y.mail) why = 'אותו מייל'
      else if (x.phone.length >= 8 && x.phone === y.phone) why = 'אותו טלפון'
      else if (x.key && x.key === y.key) why = 'אותן מילים'
      else if (x.key.length >= 5 && y.key.length >= 5 && dist(x.key, y.key) <= 1) why = 'כתיב דומה'
      else {
        const [s, l] = x.w.length <= y.w.length ? [x.w, y.w] : [y.w, x.w]
        if (s.length && s.length < l.length && s.join('').length >= 4 && s.every((w) => l.includes(w))) why = 'שם בתוך שם'
      }
      if (why) out.push({ a: x.c, b: y.c, why })
    }
  }
  return out
}

// איחוד: מי שיש לו יותר פרטים נשאר, והשני משלים לו רק שדה ריק
export function mergePair(a: Contact, b: Contact): { keep: Contact; drop: Contact } {
  const score = (c: Contact) => Number(!!c.email) * 2 + Number(!!c.phone) + Number(!!c.org)
  const [k, d] = score(a) >= score(b) ? [a, b] : [b, a]
  return {
    keep: { name: k.name, email: k.email || d.email, phone: k.phone || d.phone, ...((k.org || d.org) ? { org: k.org || d.org } : {}) },
    drop: d,
  }
}

import { useEffect, useMemo, useState } from 'react'
import { getContacts, type Contact } from '../lib/work'

// ספר אנשי הקשר נטען פעם אחת לכל הדף, וכל שדה מייל משתמש בו
let cache: Promise<Contact[]> | null = null
export function useContactBook(): Contact[] {
  const [list, setList] = useState<Contact[]>([])
  useEffect(() => {
    cache ??= getContacts().catch(() => { cache = null; return [] })
    cache.then(setList)
  }, [])
  return list
}
export const resetContactBook = () => { cache = null }

// חיפוש לפי שם, מייל או ארגון. שם שמתחיל במילה קודם
export function findContacts(list: Contact[], q: string, max = 6): Contact[] {
  const s = q.trim().toLowerCase()
  if (!s) return []
  return list
    .map((c) => {
      const name = c.name.toLowerCase()
      const score = name.startsWith(s) ? 4 : name.split(/\s+/).some((w) => w.startsWith(s)) ? 3 : c.email.toLowerCase().startsWith(s) ? 3 : name.includes(s) ? 2 : c.email.toLowerCase().includes(s) || (c.org ?? '').toLowerCase().includes(s) ? 1 : 0
      return { c, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || Number(!!b.c.email) - Number(!!a.c.email))
    .slice(0, max)
    .map((x) => x.c)
}

// שני שדות, "אל" ו"כתובת", עם בחירה מספר אנשי הקשר: מקלידים שם או מייל, ובחירה ממלאת את שניהם
export default function ContactFields({ name, email, onChange, onCommit, className = '' }: {
  name: string
  email: string
  onChange: (name: string, email: string) => void
  onCommit?: (name: string, email: string) => void
  className?: string
}) {
  const book = useContactBook()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const hits = useMemo(() => findContacts(book, q), [book, q])
  const field = 'w-full rounded-md bg-soft px-2 py-1.5 text-sm outline-none focus:shadow-[0_0_0_2px_#1A2B4A]'

  const pick = (c: Contact) => {
    onChange(c.name, c.email)
    onCommit?.(c.name, c.email)
    setOpen(false)
    setQ('')
  }
  const keys = (e: React.KeyboardEvent) => {
    if (!open || !hits.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % hits.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + hits.length) % hits.length) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(hits[hi]) }
    else if (e.key === 'Escape') setOpen(false)
  }
  const type = (n: string, m: string, typed: string) => { onChange(n, m); setQ(typed); setHi(0); setOpen(true) }

  return (
    <div className={`relative ${className}`}>
      <div className="grid grid-cols-2 gap-1.5">
        <input aria-label="אל" className={field} value={name} placeholder="אל: שם" autoComplete="off"
          onChange={(e) => type(e.target.value, email, e.target.value)} onKeyDown={keys}
          onBlur={() => { window.setTimeout(() => setOpen(false), 150); onCommit?.(name, email) }} />
        <input aria-label="כתובת מייל" dir="ltr" className={`${field} text-left`} value={email} placeholder="כתובת מייל" autoComplete="off"
          onChange={(e) => type(name, e.target.value, e.target.value)} onKeyDown={keys}
          onBlur={() => { window.setTimeout(() => setOpen(false), 150); onCommit?.(name, email) }} />
      </div>
      {open && hits.length > 0 && (
        <ul role="listbox" aria-label="אנשי קשר" className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded-lg bg-white p-1 shadow-pop">
          {hits.map((c, i) => (
            <li key={`${c.name}|${c.email}`} role="option" aria-selected={i === hi}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(c) }} onMouseEnter={() => setHi(i)}
                className={`flex w-full items-baseline justify-between gap-3 rounded-md px-2.5 py-2 text-right ${i === hi ? 'bg-[#F8EEF0]' : ''}`}>
                <span className="min-w-0">
                  <b className="block truncate text-[15px]">{c.name}</b>
                  {c.org && c.org !== c.name && <span className="block truncate text-xs text-mute">{c.org}</span>}
                </span>
                <span dir="ltr" className={`shrink-0 text-sm ${c.email ? 'text-navy' : 'text-mute'}`}>{c.email || 'אין מייל'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

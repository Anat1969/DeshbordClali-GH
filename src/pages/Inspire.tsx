import { useEffect, useMemo, useState } from 'react'
import Clock from '../components/Clock'
import MiniCalendar from '../components/MiniCalendar'
import Weather from '../components/Weather'
import { Card } from './Welcome'
import { useApp } from '../lib/ctx'
import { milestoneMap } from '../lib/projects'
import { getInspiration, markSeen, type InspireCard } from '../lib/inspire'
import { ago, getNews, type News, type NewsItem } from '../lib/news'
import { formatLong, todayIso } from '../lib/dateUtils'

// השראה: הבוקר במבט אחד. שעון, לוח קטן ומזג אוויר, כרטיסים מ-8 אפליקציות עם קישור ישר לרעיון, וחדשות היום
// סדר הכרטיסים ורוחבם בגריד של ארבעה טורים: כל שורה מתמלאת עד הסוף
const ORDER: { kind: InspireCard['kind']; span: string }[] = [
  { kind: 'power', span: 'lg:col-span-2' },
  { kind: 'insight', span: '' },
  { kind: 'exercise', span: '' },
  { kind: 'muse', span: 'lg:col-span-2' },
  { kind: 'train', span: 'lg:col-span-2' },
  { kind: 'news', span: '' },
  { kind: 'distilled', span: '' },
  { kind: 'song', span: '' },
  { kind: 'word', span: '' },
]

export default function Inspire() {
  const app = useApp()
  const today = todayIso()
  const [cards, setCards] = useState<InspireCard[] | null>(null)
  const [news, setNews] = useState<News | null>(null)
  const [cardsFailed, setCardsFailed] = useState(false)
  const [newsFailed, setNewsFailed] = useState(false)

  useEffect(() => {
    markSeen()
    getInspiration().then(setCards).catch(() => setCardsFailed(true))
    getNews().then(setNews).catch(() => setNewsFailed(true))
  }, [])

  const marked = useMemo(() => new Set(milestoneMap(app.projects.projects).keys()), [app.projects.projects])
  const apps = cards ? new Set(cards.map((c) => c.app?.name ?? c.source)).size : 0
  const deep = cards ? cards.filter((c) => c.deep).length : 0
  const [weekday, ...rest] = formatLong(today).split(', ')

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-14 pt-6 sm:px-8">
      {/* הבוקר: תאריך, שעון, מזג אוויר ולוח */}
      <section className="grid items-center gap-6 lg:grid-cols-[1fr_auto]" aria-label="הבוקר">
        <div className="min-w-0">
          <p className="m-0 text-sm font-semibold text-mute">השראה להיום</p>
          <h1 className="m-0 mt-1 text-4xl font-light leading-tight sm:text-6xl">{weekday}</h1>
          <p className="m-0 mt-1 text-lg">{rest.join(', ')}</p>
          {cards && (
            <p className="m-0 mt-3 max-w-xl text-[15px] text-mute">
              <b className="text-ink">{cards.length} רעיונות מ-{apps} אפליקציות.</b> {deep} מהם מובילים ישר למקום של הרעיון באפליקציה המקורית.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-start justify-center gap-x-4 gap-y-6 sm:gap-8 lg:justify-end">
          {/* בנייד השעון קטן ולצד מזג האוויר, כדי שההשראה תתחיל במסך הראשון */}
          <div className="flex items-start gap-4 sm:gap-8">
            <div className="w-[112px] sm:w-[168px] [&>svg]:h-auto [&>svg]:w-full"><Clock size={168} /></div>
            <Weather />
          </div>
          <MiniCalendar events={app.ev.events} marked={marked} />
        </div>
      </section>

      {/* השראה מהאפליקציות */}
      <h2 className="mb-4 mt-10 flex items-baseline gap-3 border-b-2 border-ink pb-2 text-2xl font-semibold sm:text-3xl">
        <span className="num text-mute">1</span>מהאפליקציות שלך
      </h2>
      {cardsFailed && <p className="rounded-lg bg-[#FBECEA] p-3 text-bad" role="alert">ההשראה לא נטענה כרגע.</p>}
      {!cards && !cardsFailed && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-44" />)}
        </div>
      )}
      {cards && (
        <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ORDER.flatMap((o, i) => cards.filter((c) => c.kind === o.kind).map((c) => (
            <div key={c.id} className={o.span}><Card card={c} big={c.kind === 'power'} index={i} /></div>
          )))}
        </div>
      )}

      {/* חדשות היום */}
      <h2 className="mb-4 mt-12 flex items-baseline gap-3 border-b-2 border-ink pb-2 text-2xl font-semibold sm:text-3xl">
        <span className="num text-mute">2</span>חדשות היום
        {news && <span className="ms-auto text-sm font-normal text-mute">עודכן {ago(news.at)}</span>}
      </h2>
      {newsFailed && <p className="rounded-lg bg-[#FBECEA] p-3 text-bad" role="alert">החדשות לא נטענו כרגע.</p>}
      {!news && !newsFailed && <div className="grid gap-6 lg:grid-cols-2" aria-busy="true"><div className="skeleton h-80" /><div className="skeleton h-80" /></div>}
      {news && (
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
          <Topic title="בינה מלאכותית" note="מודלים, פיצ'רים חדשים ומה שקורה בתעשייה" bar="#2B6CD9" world={news.ai_world} il={news.ai_il} />
          <Topic title="אדריכלות ועירוניות" note="פרויקטים, תכנון ומרחב ציבורי" bar="#2E9E5B" world={news.arch_world} il={news.arch_il} />
        </div>
      )}
    </div>
  )
}

// נושא: בעולם ובארץ, זה מעל זה
function Topic({ title, note, bar, world, il }: { title: string; note: string; bar: string; world: NewsItem[]; il: NewsItem[] }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="m-0 text-xl font-semibold" style={{ boxShadow: `inset 0 -6px 0 ${bar}33` }}>{title}</h3>
      <p className="m-0 mt-1 text-sm text-mute">{note}</p>
      <Feed label="בעולם" items={world} />
      <Feed label="בארץ" items={il} />
    </section>
  )
}

function Feed({ label, items }: { label: string; items: NewsItem[] }) {
  return (
    <div className="mt-4">
      <p className="m-0 mb-1 text-xs font-semibold tracking-wide text-mute">{label}</p>
      {items.length === 0 ? <p className="m-0 text-sm text-mute">אין ידיעות חדשות מהימים האחרונים.</p> : (
        <ol className="m-0 grid list-none gap-0 p-0">
          {items.map((n, i) => (
            <li key={n.url} className="border-b border-[#EEF0F3] last:border-0">
              <a href={n.url} target="_blank" rel="noopener noreferrer" className="group flex gap-3 py-2.5">
                <span className="num w-4 shrink-0 pt-0.5 text-sm text-mute">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block break-words text-[16px] leading-snug group-hover:text-navy group-hover:underline" dir="auto">{n.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-mute">
                    <span className="font-semibold">{n.source}</span>
                    <span>{ago(n.date)}</span>
                    {n.feature && <span className="rounded bg-[#FFE066] px-1.5 font-semibold text-ink">פיצ'ר חדש</span>}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

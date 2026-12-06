import { useEffect, useState } from 'react'

// מזג אוויר קטן: עכשיו, והיום ומחר. Open-Meteo, בלי מפתח. ברירת המחדל תל אביב, ו"המיקום שלי" שומר את המיקום בדפדפן
const LS = 'yoman_weather_loc_v1'
type Loc = { lat: number; lon: number; name: string }
const TLV: Loc = { lat: 32.08, lon: 34.78, name: 'תל אביב' }

// קודי מזג האוויר של WMO, בעברית
function sky(code: number): string {
  if (code === 0) return 'בהיר'
  if (code <= 2) return 'מעונן חלקית'
  if (code === 3) return 'מעונן'
  if (code <= 48) return 'ערפל'
  if (code <= 57) return 'טפטוף'
  if (code <= 67) return 'גשם'
  if (code <= 77) return 'שלג'
  if (code <= 82) return 'ממטרים'
  return 'סופת רעמים'
}

interface Data {
  now: { t: number; code: number; wind: number }
  days: { max: number; min: number; rain: number; code: number }[]
}

export default function Weather() {
  const [loc, setLoc] = useState<Loc>(() => {
    try { return JSON.parse(localStorage.getItem(LS) ?? 'null') ?? TLV } catch { return TLV }
  })
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=2&timezone=Asia%2FJerusalem`
    setFailed(false)
    fetch(u)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => setData({
        now: { t: j.current.temperature_2m, code: j.current.weather_code, wind: j.current.wind_speed_10m },
        days: [0, 1].map((i) => ({ max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max[i] ?? 0, code: j.daily.weather_code[i] })),
      }))
      .catch(() => setFailed(true))
  }, [loc])

  const mine = () => navigator.geolocation?.getCurrentPosition((p) => {
    const l = { lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2), name: 'המיקום שלי' }
    try { localStorage.setItem(LS, JSON.stringify(l)) } catch { /* אחסון חסום */ }
    setLoc(l)
  })

  return (
    <section className="w-[200px] shrink-0 sm:w-[216px]" aria-label={`מזג האוויר, ${loc.name}`}>
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-semibold">מזג האוויר</span>
        <button type="button" onClick={mine} className="rounded px-1 text-xs text-mute hover:bg-soft hover:text-ink" title="לפי המיקום שלי">{loc.name}</button>
      </div>
      {failed ? <p className="mt-2 text-sm text-mute">לא נטען כרגע.</p> : !data ? <div className="skeleton mt-2 h-28" aria-busy="true" /> : (
        <>
          <p className="m-0 mt-1 flex items-baseline gap-2">
            <span className="num text-5xl font-light leading-none">{Math.round(data.now.t)}°</span>
            <span className="text-[15px]">{sky(data.now.code)}</span>
          </p>
          <p className="m-0 mt-1 text-xs text-mute">רוח <span className="num">{Math.round(data.now.wind)}</span> קמ"ש</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {data.days.map((d, i) => (
              <div key={i} className="rounded-lg bg-soft px-2.5 py-2">
                <p className="m-0 text-xs font-semibold">{i === 0 ? 'היום' : 'מחר'}</p>
                <p className="num m-0 text-[15px]"><span dir="ltr">{Math.round(d.min)}°–{Math.round(d.max)}°</span></p>
                <p className="m-0 text-xs text-mute">{sky(d.code)}{d.rain >= 20 ? `, גשם ${d.rain}%` : ''}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

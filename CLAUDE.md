# CLAUDE.md — יומן חכם (Smart Calendar)

## מה האפליקציה עושה
מארגנת פגישות, תאריכים, שעות, אנשים ומקומות.
ענת זורקת מסמך (PDF, תמונה, אימייל, טקסט).
המערכת מחלצת את הפרטים, שומרת, מציגה בלוח שנה חודשי, ושולחת ווצאפ יום לפני האירוע.

---

## Stack

| שכבה | טכנולוגיה |
|------|------------|
| Frontend | React + TypeScript + Vite |
| Styling | Tailwind CSS (RTL) |
| Backend / DB | Supabase (Auth + PostgreSQL + Storage + Edge Functions) |
| AI חילוץ | Anthropic Claude API (claude-sonnet-4-5) |
| WhatsApp | Twilio WhatsApp API |
| Hosting | Vercel |
| Auth | Supabase Auth — Google Sign-In |

---

## מבנה תיקיות

```
smart-calendar/
├── CLAUDE.md
├── .env.local                  # מקומי בלבד, לא ב-git
├── .env.example                # תבנית — נכנס ל-git
├── package.json
├── vite.config.ts
├── tailwind.config.ts
├── index.html
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── components/
│   │   ├── CalendarMonthView.tsx   # לוח שנה חודשי
│   │   ├── EventCard.tsx           # כרטיס אירוע בלוח
│   │   ├── EventModal.tsx          # פרטי אירוע מלאים
│   │   ├── UploadZone.tsx          # drag & drop + preview
│   │   ├── ExtractionReview.tsx    # מה חולץ — לאישור ענת
│   │   ├── TopBar.tsx              # סרגל עליון קבוע
│   │   └── AIMenu.tsx              # <ai-menu> לוגו יחיד
│   ├── pages/
│   │   ├── Home.tsx                # לוח + העלאה
│   │   ├── EventDetail.tsx         # אירוע בודד
│   │   └── Settings.tsx            # ווצאפ, שפה, חשבון
│   ├── lib/
│   │   ├── supabase.ts             # client
│   │   ├── claude.ts               # קריאה ל-API לחילוץ
│   │   ├── whatsapp.ts             # Twilio WhatsApp
│   │   └── dateUtils.ts            # עזרי תאריך בעברית
│   ├── hooks/
│   │   ├── useEvents.ts
│   │   └── useUpload.ts
│   └── types/
│       └── index.ts
├── supabase/
│   ├── migrations/
│   │   └── 001_init.sql
│   └── functions/
│       └── daily-reminder/
│           └── index.ts            # Edge Function — cron יומי
└── docs/
    └── flow.md
```

---

## סכמת בסיס נתונים (Supabase PostgreSQL)

```sql
-- 001_init.sql

create extension if not exists "uuid-ossp";

create table events (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  event_date date not null,
  event_time time,
  location text,
  people text[],                     -- מערך שמות
  description text,
  raw_source text,                   -- הטקסט שחולץ מהמסמך
  source_file_url text,              -- URL ב-Storage
  source_file_name text,
  reminder_sent boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- אינדקסים
create index on events(user_id, event_date);
create index on events(event_date, reminder_sent);

-- RLS
alter table events enable row level security;

create policy "users see own events" on events
  for all using (auth.uid() = user_id);
```

---

## זרימת העבודה המלאה

### 1. העלאת מסמך
```
UploadZone
  → קובץ מועלה ל-Supabase Storage (bucket: documents, path: {user_id}/{timestamp}_{filename})
  → תוכן מחולץ לטקסט (PDF.js / image OCR)
  → נשלח ל-Claude API לחילוץ פרטים
```

### 2. חילוץ AI
```typescript
// src/lib/claude.ts
const EXTRACTION_PROMPT = `
אתה מחלץ פרטי אירוע מטקסט.
החזר JSON בלבד, ללא הסבר, בפורמט הזה:
{
  "title": "שם האירוע",
  "event_date": "YYYY-MM-DD",
  "event_time": "HH:MM" | null,
  "location": "מיקום" | null,
  "people": ["שם1", "שם2"] | [],
  "description": "תיאור קצר"
}
אם לא ניתן לחלץ תאריך — החזר null ב-event_date.
טקסט לחילוץ:
`;
```

### 3. אישור ענת
- ExtractionReview מציג את הפרטים שחולצו
- ענת יכולה לערוך כל שדה
- לחיצה על "שמור" → INSERT לטבלת events

### 4. לוח שנה חודשי
- CalendarMonthView מציג גריד 7×5/6 ימים
- כל יום מציג נקודה / כרטיסון אם יש אירוע
- לחיצה על אירוע → EventModal עם כל הפרטים

### 5. תזכורת ווצאפ
- Edge Function רצה כל יום ב-08:00 (cron: `0 6 * * *` UTC = 08:00 ישראל)
- מחפשת אירועים שה-event_date שלהם = מחר וה-reminder_sent = false
- שולחת ווצאפ דרך Twilio
- מעדכנת reminder_sent = true

---

## Edge Function — daily-reminder

```typescript
// supabase/functions/daily-reminder/index.ts
import { createClient } from '@supabase/supabase-js'
import twilio from 'twilio'

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split('T')[0]

  const { data: events } = await supabase
    .from('events')
    .select('*, auth.users!inner(phone)')
    .eq('event_date', tomorrowStr)
    .eq('reminder_sent', false)

  const client = twilio(
    Deno.env.get('TWILIO_ACCOUNT_SID'),
    Deno.env.get('TWILIO_AUTH_TOKEN')
  )

  for (const event of events ?? []) {
    const msg = buildWhatsAppMessage(event)
    await client.messages.create({
      from: 'whatsapp:+14155238886',   // Twilio sandbox
      to: `whatsapp:${Deno.env.get('OWNER_WHATSAPP')}`,
      body: msg,
    })
    await supabase
      .from('events')
      .update({ reminder_sent: true })
      .eq('id', event.id)
  }

  return new Response('OK')
})

function buildWhatsAppMessage(event: any): string {
  const time = event.event_time ? ` בשעה ${event.event_time.slice(0, 5)}` : ''
  const location = event.location ? `\n📍 ${event.location}` : ''
  const people = event.people?.length ? `\n👥 ${event.people.join(', ')}` : ''
  return `🗓 מחר — ${event.title}${time}${location}${people}`
}
```

---

## משתני סביבה (.env.local)

```env
# Supabase
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

# Claude API
VITE_CLAUDE_API_KEY=

# Twilio
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
OWNER_WHATSAPP=+972XXXXXXXXX

# Supabase Edge Functions (מוגדר ב-Supabase dashboard)
SUPABASE_SERVICE_ROLE_KEY=
```

---

## עיצוב — עקרונות

- **רקע**: לבן (#FFFFFF)
- **טקסט ראשי**: שחור (#111111)
- **צבע אקטיבי**: כחול נייבי (#1A2B4A) — לאירועים ולכפתור שמירה
- **גופן**: Heebo (עברית) + Inter (מספרים)
- **כיוון**: RTL לאורך כל הממשק
- **סרגל עליון**: שם האפליקציה משמאל → לוגו `<ai-menu>` מימין, ללא מסגרת
- **כפתורים**: ללא border, צורה נקראת מהרקע ומהצל
- **לוח שנה**: גריד נקי, יום = תא 48px מינימום, נקודה כחולה כשיש אירוע
- **מסך העלאה**: Drag & Drop ממורכז, עם אנימציית border כשמגיעה קובץ

---

## סדר הבנייה

1. **בסיס** — Vite + React + TypeScript + Tailwind + Supabase auth (Google)
2. **DB** — migration 001_init.sql + RLS
3. **TopBar + AIMenu** — סרגל עליון קבוע
4. **CalendarMonthView** — לוח ריק קודם
5. **UploadZone** — drag & drop, העלאה ל-Storage
6. **חילוץ AI** — lib/claude.ts + ExtractionReview
7. **EventModal** — פרטי אירוע, עריכה, מחיקה
8. **Edge Function** — daily-reminder + cron
9. **Settings** — מספר ווצאפ, בדיקת שליחה
10. **Vercel deploy** + רישום ב-aoa_apps

---

## חידוש ייחודי באפליקציה זו
**חילוץ AI ממסמך לא מובנה** — ענת זורקת כל פורמט (PDF, תמונה, טקסט חופשי, אימייל) והמערכת מחלצת את המידע ומציגה אותו לאישור לפני השמירה.
זה לא קיים בשום לוח שנה סטנדרטי.

---

## כללי בנייה (מ-Claude-GH)
- עברית בכל שורה, כולל הערות קוד
- רואים לפני שפורסים — בדיקה ויזואלית בנייד ובמחשב
- מיזוג ל-main אחרי בדיקה ירוקה, פריסה מיידית ל-Vercel
- כתובת חיה + קישור ישיר בכל מסירה
- לא נוגעים ב-aoa_apps ללא הוראה מפורשת

---

## שדרוג אפליקציות (17.11.2026)
- דף `/upgrades`: דוח לילי מזוקק. מה נעשה בכל אפליקציה ביום העבודה, ומה לא מוזג או לא נפרס.
- הנתונים: טבלה `yoman_app_reports` (שורה לכל יום, `report_date` מפתח). קריאה דרך Edge Function `yoman-reports`. כתיבה ישירה במסד מהמשימה המתוזמנת.
- המשימה רצה כל לילה ב-04:00 שעון ישראל ובודקת את יום העבודה שהסתיים. הסקריפט: `Claude-GH/tools/merge-check.sh`.

---

## אסתרטגיה: מהיומן למרכז פעולה (21.11.2026)
- **"מה אפשר כאן"**: כפתור צהוב קבוע בסרגל העליון (`components/Guide.tsx`, התוכן ב-`lib/guide.ts`). נפתח רק בלחיצה (ענת, 21.11.2026), ומתחת לסרגל יש שורת הסבר קצרה וקבועה (`GuideLine`). אפשרות שאפשר להפעיל היא כפתור, ומה שנוסה מסומן. מסך חדש או יכולת חדשה: מוסיפים שורה ב-`lib/guide.ts`.
- **שיחה** (`/work`): דיאלוג בבועות. הבוט מימין, ענת משמאל, ותיבת הכתיבה קבועה בתחתית. כשהבוט שואל, התיבה מסומנת בכתום ונכתב מעליה שכאן עונים, ויש תשובות מוצעות בלחיצה. השרת (`yoman-work`) מקבל `history` ומחזיר `options`.
- **אנשי קשר** (`/contacts`): מסך נפרד. חיפוש, מייל, ווצאפ, ניסוח בשיחה, עריכה, והדבקת רשימה (`contacts_merge`: מוסיף רק חסרים).
- **שדרוג אפליקציות**: כל "חסר" הוא כרטיס פעולה: המשך בשיחה של האפליקציה (ראו "שיחה לכל אפליקציה" למטה), למשימות, וסימון טופל (`yoman_app_reports.handled`).
- **שיחה לכל אפליקציה** (ענת, 21.11.2026: "אתה פותח שיחה עם הריפו של היומן, ולא של האפליקציה"): אין קישור שפותח שיחה חדשה על ריפו מסוים, ו-claude.ai/code נפתח על הריפו האחרון. לכן מי שכותב את הדוח (המשימה הלילית או שיחה) יוצר לכל אפליקציה עם "חסר" שיחה ריקה עם `create_session` (`source_url` של הריפו, בלי `prompt`, תגית `yoman-upgrade`), ושומר ב-`yoman_app_reports.sessions` מפה של `"owner/repo": "https://claude.ai/code/<session_id>"`. הכפתור פותח את הכתובת הזו ומעתיק את ההנחיה. בלי כתובת, הכפתור נופל להעתקה ופתיחת Claude Code.
- **חלופות תצוגה** (ענת, 21.11.2026): כפתור "תצוגה" בסרגל (`components/ViewPicker.tsx`, `lib/view.ts`) מחליף את דף הבית בין רגיל (ברירת המחדל), מגזין בוקר, שולחן עבודה וציר זמן (`pages/HomeViews.tsx`). הבחירה נשמרת בדפדפן. תצוגה חדשה: שורה ב-`VIEWS` ורכיב ב-`HomeViews.tsx`.
- **רקע ימים בלוח** (ענת, 21.11.2026: "יש בלגן בעיניים"): רק "היום" צבוע בצהוב. יום אחר לא נצבע בצבע הקטגוריה של אירועיו, כי האירועים עצמם כבר צבועים.

---

## המשרד: מיומן למערכת הפעלה (25.11.2026)
**המשרד** (`/office`) הוא צוות שעובד גם כשענת לא כאן: היא מחליטה, הוא מבצע, בודק ומתעד. התשתית אמיתית, לא הדמיה.

### שתי משמרות, תור אחד
- **התור** (`yoman_office_jobs`): כל עבודה מהצעה ועד ביצוע. `dedupe_key` מונע כפילות. `yoman_office_claim` נועל עבודות ב-`for update skip locked` עם זמן נעילה, ועבודה שהריצה שלה נקטעה חוזרת לתור לבד. `yoman_office_finish` מתעד ריצה, וכישלון חוזר לתור עם השהיה הולכת וגדלה עד 3 ניסיונות.
- **משמרת השרת** (Edge Function `yoman-office`, pg_cron `yoman-office-shift` כל 10 דקות, הסוד נקרא מ-`yoman_office_config`): סנכרון הדוח הלילי לתור (כל שעה), בדיקת זמינות של כל האפליקציות מ-`aoa_apps` (כל 6 שעות), איתור מה שנתקע, ניקוי כפילויות זהות (כל מחיקה ב-`yoman_history` וניתנת לשחזור), סגירת יום אוטומטית מ-21:00, וסריקת חדשנות במוצאי שבת. נעילה (`yoman_office_lock`) מונעת שתי משמרות במקביל.
- **משמרת הלילה** (משימה מתוזמנת "המשרד: משמרת הלילה", כל ערב 19:31 UTC): לוקחת מהתור עבודות `claude_code`, יוצרת לכל אחת שיחה חדשה עם `source_url` של הריפו שלה, עוקבת עד 21:55 UTC, מאמתת בעצמה (כתובת חיה ופריסה READY) לפני שמסמנת הצלחה, כותבת `yoman_office_days.night_result` ושולחת דוח במייל. **החיבורים Supabase, Vercel ו-Gmail מוסיפים למשימה במסך המשימות ב-claude.ai.**

### הרשאות
- `yoman_office_policies`: לכל סוג עבודה רמה (1 שגרה, 2 שדרוג במדיניות, 3 החלטה של ענת) ו-`auto`. ברירת מחדל זהירה: שגרה בלי קוד אוטומטית, שינוי קוד בהצעה עד שענת מפעילה. רמה 3 נעולה (`locked`) ותמיד מחכה להחלטה.
- **מפתח אישור** (`x-yoman-approver`): האתר פתוח והמפתח האישי נמצא בקוד, ולכן החלטות, הרשאות, תקציב וניסיון חוזר דורשים מפתח נפרד. רק ה-hash שלו ב-`yoman_office_config.approver_hash`. ענת מזינה אותו פעם אחת בכל מכשיר במסך "הרשאות". החלפה: hash חדש בעמודה.
- בלי מפתח אישור אפשר לקרוא, לבקש, לבטל ולהריץ שגרה. בקשה בלעדיו נכנסת כהצעה.

### ריפו נכון, תמיד
- הריפו של כל עבודה נלקח מ-`aoa_apps.data.githubUrl` (קריאה בלבד) ונבדק בשרת. הצעה של המודל לריפו שלא ברישום נשמרת בלי ריפו ובלי פרומפט, ואי אפשר לאשר אותה.
- כל פרומפט נבנה בשרת ופותח ב**בדיקת סף**: `git remote get-url origin`, ועצירה לפני כל שינוי אם הריפו שונה.
- "פתח ב-Claude Code": שיחה שנוצרה מראש לריפו (מהדוח הלילי) נפתחת ישירות. בלעדיה הפרומפט מועתק, שם הריפו מוצג בגדול, והדרך המומלצת היא "שליחה למשמרת הלילה", שיוצרת שיחה ישר על הריפו.
- היומן החכם רשום ב-`aoa_apps` (מזהה `app-1794731639620`, שם "יומן"), עם `githubUrl` ו-`websiteUrl` מ-26.11.2026. לפני כן הייתה רק רשומת שלד בלי ריפו, ולכן המשרד לא זיהה אותו. רשומת שלד בלי `githubUrl` נחשבת לא רשומה.
- ענף ברירת המחדל של הריפו הוא `main`, ו-Vercel פורס לייצור רק ממנו.

### מסכים
- **בוקר**: מה התקדם מאז הסגירה, מה דורש אותך בסדר מומלץ (עד 5, החלטות קודם), מה הצוות עושה, הזדמנויות, זמינות, ומדדי שבוע (דקות שנחסכו כהערכה, פעולות עצמאיות, שדרוגים, תקלות, עלות AI). צעד שפותח מסך אחר משאיר שורת "חזרה לתוכנית העבודה" (`OfficeReturn`).
- **ערב**: שבע שאלות. הסגירה כותבת סיכום (Haiku, על העובדות בלבד) ותוכנית לילה לפי תקציב השיחות.
- **החלטות**: כל הצעה עם שבעה שדות, זהות ביצוע (ריפו, ענף, תיקייה, מבצע) ופרומפט. דחייה עם סיבה נשמרת כהחלטה ומונעת הצעה דומה.
- **תור ויומן**, **הרשאות** (כולל תקציב טוקנים ושיחות ופריסות שמורות), **למידה** (החלטה נקודתית מול עיקרון קבוע, רק ענת מאשרת).

### מודלים ועלות
- `claude-haiku-5-5` לסיכום הערב, `claude-sonnet-5-5` לסריקת החדשנות, עם נפילה ל-4.5 אם המודל לא זמין. טוקנים ועלות נרשמים ב-`yoman_office_runs`. תקציב יומי ב-`yoman_office_config.budget`, ובחריגה העבודה נדחית למחר בלי להיחשב ככישלון.
- פער ידוע: סגירת יום ידנית (מהמסך) לא נרשמת ב-`yoman_office_runs`, ולכן העלות שלה (כ-0.001 דולר) לא נספרת.

---

## השראה: קישור ישר לרעיון (ענת, 26.11.2026)
ענת: "המטרה להתחבר ישירות למקום בו מופיע הרעיון ממש, כדי להעמיק בו, ולא לאפליקציה ולך תחפש".
- `yoman-inspire` מחזיר לכל כרטיס `deep`: כתובת ישירה לפריט באפליקציה המקורית. הכרטיס מציג "להעמקה ב<אפליקציה>" ומקשר אליה. בלי `deep`, הקישור נופל לדף האפליקציה ("מתוך").
- המבנה של כל אפליקציה נבדק בקוד שלה: מושגי תרבות `/cultura-GH/#/article/<id>`, מהות `/#/a/<id>`, זיקוק `/dna/<id>`, רדאר `/topic/<topic_id>`, דפ"ר `/practice?domain=&layer=` (אין דף לשאלה בודדת), נקודות מבט `/#/faces/words` (אין דף למילה בודדת), שיר ביום בלי ריפו ולכן בלי קישור עמוק.
- מקור חדש לכרטיס: מוסיפים `ref` בבחירה ושורה ב-`DEEP`. בודקים שהדף באפליקציה המקורית נטען גם בדפדפן ריק (מושגי תרבות לא נטען: תוקן ב-cultura-GH PR 20).

---

## שיחה: מסמך הוא חלק מהבקשה (ענת, 06.12.2026)
ענת: "העלתי מסמך וביקשתי שישמור את המייל והנייד כאיש קשר. זה לא קורה! אני מבקשת והוא מבצע. ואם הוא לא מבין, שישאל."
- **קובץ מצורף נשלח לבוט עצמו**, יחד עם הבקשה (`yoman-work`, שדה `file`). תמונה, PDF או קובץ טקסט (גם eml ו-vcf). הקובץ מחכה בתיבה עד השליחה, ואפשר לשלוח אותו בלי טקסט: הבוט מכין את הברור (כרטיס ביקור, צילום יומן) או אומר מה ראה ושואל, עם תשובות בלחיצה. הקובץ נשלח שוב בשש ההודעות הבאות, כדי שתשובה לשאלה תתבצע על אותו מסמך.
- **תמונה מוקטנת בדפדפן** ל-1800 פיקסלים ב-JPEG (`lib/attach.ts`). צילום נייד עובר את מגבלת 5MB של Claude.
- פעולות חדשות: `dna` (פלטה, גופנים, קומפוזיציה ועקרונות, להעתקה או לשמירה), `note` (פתק). שניהם נשמרים כמשימה עם הפרטים בהערה. כמה אנשי קשר או כמה אירועים מוצגים יחד עם "שמירת כולם".
- **המודל `claude-sonnet-4-5` הוצא משימוש ב-30.11.2026**, ומאז כל חילוץ ממסמך נכשל. `yoman-work` ו-`yoman-api` עברו ל-`claude-sonnet-5-5`. `yoman-extract` עודכן בקוד בלבד: האתר לא קורא לו.
- תשובה של המודל שאינה JSON מוצגת כתשובה של הבוט, ולא כשגיאה. כישלון של Claude נרשם ביומן הפונקציה עם הסיבה.

---

## בדיקת המודלים הלילית (06.12.2026)
המודל `claude-sonnet-4-5` נעלם ב-30.11.2026, וכל חילוץ ממסמך נכשל בשקט שבוע שלם. מאז יש בדיקה שמתריעה לפני.
- **Edge Function `yoman-models`** (verify_jwt false, אימות ב-`x-cron-secret` מ-`yoman_office_config`), pg_cron `yoman-models-nightly` ב-01:07 UTC.
- בודקת כל מודל ב-`IN_USE`, וגם ערך של הסודות `CLAUDE_MODEL`, `KNO_MODEL` ו-`ANTHROPIC_MODEL` אם הוא מודל Claude, מול `GET /v1/models/<id>` (בלי טוקנים). 404 הוא "לא זמין".
- סורקת את דף ההוצאה משימוש של Anthropic. הדף הוא טבלה, ולכן נקרא רק המצב שבא מיד אחרי שם המודל (Active, Deprecated, Retired). חיפוש המילה בסביבה הקרובה נתן שלוש התראות שווא בבדיקה הראשונה.
- ממצא נכנס לתור המשרד כהצעה מסוג `model_fix` (רמה 2, `claude_code`, לא אוטומטי), עם פרומפט שמחליף את המודל בכל הפונקציות ולא נוגע בסודות. ענת רואה אותה בהחלטות ובתדריך הבוקר.
- מודל חדש בשימוש: מוסיפים ל-`IN_USE` ב-`supabase/functions/yoman-models/index.ts`.
- **סריקת 06.12.2026:** כ-90 פונקציות בפרויקט. תוקנו `yoman-work`, `yoman-api`, `yoman-extract` ו-`architaip-claude` (haiku-4-5 ל-haiku-5-5). נשארו לבדיקה: `idiot-role` (נתיב fal עם `anthropic/claude-sonnet-4.5`, גיבוי שלישי), ברירת המחדל `claude-opus-5` ב-`architaip-claude`, ו-`concept-post` ו-`concept-to-recipe` שנטענים מ-ModelChai-GH.

---

## שיחה: טקסט הופך למסמך להורדה (ענת, 06.12.2026)
ענת: "ביקשתי שתהפוך טקסט למסמך, שאוכל לצרף אותו, אם זה PDF, אם זה Word. אתה לא עושה את זה, תעשה."
- **פעולה `doc`** ב-`yoman-work` (`title`, `body`, `format`: docx או pdf). כלל 12 אוסר על הבוט לכתוב שאינו יכול ליצור קובץ: האפליקציה יוצרת אותו.
- **`lib/docfile.ts`**: Word הוא קובץ docx אמיתי שנבנה בדפדפן (zip בלי דחיסה, בלי חבילה), מימין לשמאל, עם כותרת, כותרות משנה (שורה שמסתיימת בנקודתיים) ותבליטים. PDF נוצר דרך חלון הדפסה עם Heebo, כי ספריית PDF בדפדפן לא מציגה עברית בלי גופן מוטמע.
- **כל פתק** (וגם DNA) יורד כ-Word או כ-PDF בלחיצה, לא רק מסמך שהבוט הכין.
- **ההקשר שנשלח לבוט** כולל עכשיו את הטקסט המלא של פתק, מסמך ומייל שהוכנו (עד 4000 תווים לתור). קודם נשלחה רק הכותרת, ולכן "תהפוך את הפתק למסמך" לא יכלה לעבוד.

---

## היום: סדר עבודה מהבוקר עד הערב (ענת, 06.12.2026)
ענת: "workflow ברור, מובנה, של סדר פעולות מהבוקר עד הערב... תפריד בין מיילים לפגישות, שהרי כל אחד מהם צריך התייחסות אחרת."
- **`/today`** (הקובץ `pages/Plan.tsx`; `/plan` מפנה אליו). רצועת שבוע (לחיצה על יום פותחת אותו), שורת בוקר (כמה פגישות, מיילים ומשימות, והפגישה הבאה), שורת הוספה אחת עם סוג, וארבעה שלבים: פגישות, מיילים, משימות, סגירת ערב.
- **אירועי היומן נכנסים לבד** בכל פתיחה של יום, בלי בינה ובלי לחיצה.
- **פגישה:** "הכנה לפגישה" (מטרה, משתתפים, מה להביא, שאלות, החלטה). **מייל:** מדביקים את המייל שהתקבל, ו"ניסוח תשובה" מחזיר אל, כתובת, נושא וגוף, עם "פתיחה ב-Gmail". שתיהן `yoman-work` בפעולה `prepare`, ב-Haiku בלי חשיבה פנימית, ונשמרות בהערה של השורה (סימני `=== הכנה ===` ו-`=== טיוטה ===`), ולכן מחושבות פעם אחת.
- **סגירת ערב:** מה שלא נגמר (חוץ מפגישה) עובר למחר. `yoman-plan` מקבל `plan_date` בעדכון, וההערה עד 6000 תווים.
- **בלוח:** לחיצה על מספר היום, על כותרת יום בשבוע או על כותרת עמודה בתצוגת שבוע פותחת את `/day`.
- **התפריט** לפי סדר היום: היום, יומן, שיחה, משימות, אנשי קשר, פרויקטים, אפליקציות, המשרד. דף הבית בלוגו, שמוצג עכשיו גם בנייד.

## האפליקציות: חיפוש וסיכום קצר (06.12.2026)
- **`/apps`** (`pages/Upgrades.tsx`, `/upgrades` נשאר). חיפוש לפי מילת מפתח ב-`aoa_apps` (קריאה בלבד, `lib/apps.ts`, מטמון בדפדפן לחצי שעה). Enter פותח את התוצאה הראשונה: `websiteUrl`, אחרת `previewUrl` אם הוא http, אחרת GitHub.
- **"נבנה" מול "שודרג"**: לפי `createdAt` של הרשומה מול תאריך הדוח, דרך `githubUrl`. משפט ראשון בלבד מכל אפליקציה. הרשימה הארוכה "מה נעשה" הוסרה.

## חיסכון בטוקנים בשיחה (06.12.2026)
נמדד: עבודות השרת של המשרד לא צורכות טוקנים (חוץ מסגירת ערב וסריקת חדשנות). העלות העיקרית הייתה ההנחיה של השיחה.
- **הכללים הקבועים** (כ-2200 טוקנים) נשלחים כ-`system` עם `cache_control`. נבדק: הקריאה השנייה תוך 5 דקות קוראת אותם מהמטמון.
- **רק אנשי קשר רלוונטיים** (שמוזכרים בבקשה או בשני התורות האחרונים, עד 15. בקשה כללית: עד 40), במקום 100 בכל הודעה.
- **היסטוריה מקוצרת:** שני התורות האחרונים עד 4000 תווים, הקודמים עד 500.
- **בחירת מודל:** Haiku 5.5 בלי חשיבה לבקשה קצרה בלי קובץ. Sonnet 5.5 במאמץ בינוני לקובץ, לטקסט ארוך, למסמך ול-DNA. ב-Sonnet 5.5 `thinking: disabled` מחזיר 400, ולכן רק המאמץ יורד.
- **לקח:** Haiku 5.5 חושב כברירת מחדל, והחשיבה נספרת ב-`max_tokens`. בבדיקה ההכנה לפגישה נקטעה (660 מתוך 700 טוקנים הלכו לחשיבה). לכן `thinking: {type: 'disabled'}` בכל קריאה קצרה.
- **מסמך:** כפתור "שליחה במייל עם הקובץ" (Web Share עם קובץ ה-Word בנייד, ואחרת הורדה ופתיחת Gmail).

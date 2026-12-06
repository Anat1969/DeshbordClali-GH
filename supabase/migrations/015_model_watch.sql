-- בדיקת המודלים (06.12.2026): כל לילה ב-03:07 שעון ישראל (01:07 UTC בחורף).
-- ממצא נכנס לתור המשרד כהצעה מסוג model_fix, שמחכה להחלטה של ענת.
insert into public.yoman_office_policies (kind, level, auto, executor, label, description, minutes_saved, locked)
values ('model_fix', 2, false, 'claude_code', 'החלפת מודל שיצא משימוש',
  'מודל בינה שבשימוש לא זמין או מופיע בדף ההוצאה משימוש. החלפה למודל העדכני מאותה רמה בכל הפונקציות.', 40, false)
on conflict (kind) do nothing;

select cron.schedule('yoman-models-nightly', '7 1 * * *', $$
  select net.http_post(
    url := 'https://ktqmwpbzcnzkhjskqisy.supabase.co/functions/v1/yoman-models',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select cron_secret from public.yoman_office_config where id = 1)),
    timeout_milliseconds := 60000) $$);

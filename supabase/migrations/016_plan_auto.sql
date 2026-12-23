-- תוכנית יומית אוטומטית (ענת, 23.12.2026): דחיפות, משך, וסימון שעה שהמערכת קבעה.
-- auto = true: השעה נקבעה בשיבוץ אוטומטי, ומותר להזיז אותה. false: ענת קבעה, והשעה נעולה.
alter table yoman_plan_items add column if not exists urgency smallint not null default 0;
alter table yoman_plan_items add column if not exists minutes integer;
alter table yoman_plan_items add column if not exists auto boolean not null default false;
create index if not exists yoman_plan_items_task_ref on yoman_plan_items(owner_hash, source, source_ref);

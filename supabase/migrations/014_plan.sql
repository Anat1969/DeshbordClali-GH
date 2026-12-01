-- יומן חכם: תוכנית עבודה יומית. שורות לכל יום, מהיומן, מהמשימות או ידניות.
-- גישה רק דרך Edge Function yoman-plan (service role), כמו משימות
create table yoman_plan_items (
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null references yoman_keys(key_hash) on delete cascade on update cascade,
  plan_date date not null,
  start_time time,
  end_time time,
  title text not null,
  kind text not null default 'other' check (kind in ('meeting', 'task', 'email', 'focus', 'other')),
  source text not null default 'manual' check (source in ('manual', 'calendar', 'task', 'email')),
  source_ref text,
  note text,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- מונע ייבוא כפול: אותו אירוע או אותה משימה לא נכנסים פעמיים לאותו יום
  unique (owner_hash, plan_date, source, source_ref)
);
create index on yoman_plan_items(owner_hash, plan_date, start_time);
alter table yoman_plan_items enable row level security;

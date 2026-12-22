-- Anonymous daily usage counts for the "Match me to events" quiz.
-- No personal data: one row per (day, metric) with a running count.

create table if not exists public.event_quiz_daily_stats (
  day date not null default (now() at time zone 'Europe/London')::date,
  metric text not null,
  count integer not null default 0,
  primary key (day, metric)
);

comment on table public.event_quiz_daily_stats is
  'Daily counters for the events quiz: opened, previewed, unlocked, repeat_unlock.';

alter table public.event_quiz_daily_stats enable row level security;

grant select, insert, update, delete on public.event_quiz_daily_stats to service_role;

create or replace function public.increment_event_quiz_stat(p_metric text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.event_quiz_daily_stats (day, metric, count)
  values ((now() at time zone 'Europe/London')::date, p_metric, 1)
  on conflict (day, metric) do update
    set count = public.event_quiz_daily_stats.count + 1;
$$;

revoke all on function public.increment_event_quiz_stat(text) from public, anon, authenticated;
grant execute on function public.increment_event_quiz_stat(text) to service_role;

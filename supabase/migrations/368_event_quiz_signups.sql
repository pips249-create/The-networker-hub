-- "Find your perfect event" quiz leads (events browse teaser → email unlock).

create table if not exists public.event_quiz_signups (
  id uuid primary key default uuid_generate_v4(),
  email text not null,
  name text not null default '',
  location text not null default '',
  preferences jsonb not null default '{}'::jsonb,
  match_summary jsonb not null default '{}'::jsonb,
  source text not null default 'events_quiz',
  created_at timestamptz not null default now(),
  constraint event_quiz_signups_email_unique unique (email)
);

create index if not exists event_quiz_signups_created_at_idx
  on public.event_quiz_signups (created_at desc);

comment on table public.event_quiz_signups is
  'Email + preference captures from the events-page perfect-event quiz. Marketing opt-in implied by unlock submit.';

alter table public.event_quiz_signups enable row level security;

grant select, insert, update, delete on public.event_quiz_signups to service_role;

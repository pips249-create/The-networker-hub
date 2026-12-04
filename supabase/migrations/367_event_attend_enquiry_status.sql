-- Organiser workspace status for attend enquiries (ROI / inbox parity with opportunity enquiries).
alter table public.event_attend_enquiries
  add column if not exists status text not null default 'new'
    check (status in ('new', 'read', 'responded'));

alter table public.event_attend_enquiries
  add column if not exists read_at timestamptz;

alter table public.event_attend_enquiries
  add column if not exists responded_at timestamptz;

create index if not exists event_attend_enquiries_organiser_status_idx
  on public.event_attend_enquiries (organiser_id, status, created_at desc);

-- Administrative CRM database. Campaigns start as drafts and cannot send mail.
begin;
create table if not exists public.address_confirmation_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Confirmación de direcciones',
  status text not null default 'draft' check (status in ('draft','active','completed')),
  is_test boolean not null default false,
  report_email text not null default 'manuel@project-robin.com',
  created_by text not null,
  created_at timestamptz not null default now(),
  launched_at timestamptz,
  completed_at timestamptz,
  last_report_at timestamptz
);
create unique index if not exists address_confirmation_one_live_campaign
  on public.address_confirmation_campaigns ((true)) where not is_test and status in ('draft','active');
alter table public.address_confirmation_campaigns enable row level security;
revoke all on public.address_confirmation_campaigns from public, anon, authenticated;
grant all on public.address_confirmation_campaigns to service_role;
commit;

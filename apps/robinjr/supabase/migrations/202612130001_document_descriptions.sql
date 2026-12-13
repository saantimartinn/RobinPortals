-- Shared definitions; individual requests and uploaded files are unchanged.
begin;
create table if not exists public.document_catalogue (
  name_key text primary key check (length(name_key) between 1 and 500),
  name text not null check (length(btrim(name)) between 1 and 500),
  description text not null default '' check (length(description)<=4000),
  legacy boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (legacy or length(btrim(description))>0)
);
alter table public.document_catalogue enable row level security;
revoke all on public.document_catalogue from public,anon,authenticated;
grant select,insert,update,delete on public.document_catalogue to service_role;
commit;

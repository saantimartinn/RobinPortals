-- Apply to the student Portal database before deploying university requirement editing.
create table if not exists public.university_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 180),
  name_key text not null unique check (length(name_key) > 0),
  required_docs jsonb not null default '[]'::jsonb check (jsonb_typeof(required_docs) = 'array'),
  created_by text not null,
  updated_at timestamptz not null default now()
);
alter table public.university_templates enable row level security;
revoke all on public.university_templates from anon, authenticated;
grant select, insert, update, delete on public.university_templates to service_role;

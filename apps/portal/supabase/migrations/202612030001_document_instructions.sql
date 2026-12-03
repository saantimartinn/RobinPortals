-- Keep special signing/certification instructions separately from official titles.
alter table public.documents add column if not exists instructions text;

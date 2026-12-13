-- Application status belongs to the student's assignment, not the shared career.
alter table public.client_careers
  add column if not exists is_applied boolean not null default false;

comment on column public.client_careers.is_applied is
  'True when the advisor has marked this student''s application to this career as submitted.';

notify pgrst, 'reload schema';

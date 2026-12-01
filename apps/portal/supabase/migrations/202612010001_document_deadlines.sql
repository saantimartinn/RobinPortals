-- Standalone requests keep their deadline on the document itself. Existing
-- documents remain undated until an advisor explicitly sets a deadline choice.
alter table public.documents
  add column if not exists deadline date,
  add column if not exists no_deadline boolean not null default false,
  add constraint documents_deadline_choice check (not no_deadline or deadline is null);

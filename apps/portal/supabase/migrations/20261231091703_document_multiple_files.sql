-- Preserve the first file in the existing columns; store further files on the same requirement.
alter table public.documents add column if not exists additional_files jsonb not null default '[]'::jsonb
  constraint documents_additional_files_array check (
    jsonb_typeof(additional_files) = 'array' and jsonb_array_length(additional_files) <= 9
  );
comment on column public.documents.additional_files is 'Archivos adicionales de la entrega actual; el primer archivo se conserva en file_path/file_filename/file_mime.';

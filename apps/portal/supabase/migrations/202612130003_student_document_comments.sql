-- Optional student comment attached to the current document submission.
alter table public.documents add column if not exists student_comment text
  constraint documents_student_comment_length check (char_length(student_comment) <= 2000);
comment on column public.documents.student_comment is 'Comentario opcional del alumno sobre su entrega actual.';

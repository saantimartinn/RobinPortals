-- Run after 202612040002. University additions are atomic; ordinary template edits do not propagate.
create table if not exists public.student_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 500),
  deadline date not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists student_events_user_id_idx on public.student_events(user_id);
alter table public.student_events enable row level security;
revoke all on public.student_events from anon, authenticated;
grant select, insert, update, delete on public.student_events to service_role;

create or replace function public.append_university_requirement(p_university jsonb, p_careers jsonb, p_documents jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  current_uni university_templates%rowtype;
  current_career career_templates%rowtype;
  item jsonb;
  inserted_path text;
  created_count integer := 0;
  used_paths jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_university->>'name_key', 0));
  select * into current_uni from university_templates where name_key = p_university->>'name_key' for update;
  if (current_uni.id is not null and
      (current_uni.id::text is distinct from p_university->>'id' or current_uni.updated_at is distinct from (p_university->>'expected_updated_at')::timestamptz))
     or (current_uni.id is null and p_university->>'id' is not null) then
    raise exception 'university_edit_conflict' using errcode = '40001';
  end if;
  for item in select value from jsonb_array_elements(p_careers) loop
    select * into current_career from career_templates where id = (item->>'id')::uuid for update;
    if not found or current_career.required_docs is distinct from item->'expected_docs'
        or current_career.name is distinct from item->>'expected_name'
        or current_career.university is distinct from item->>'expected_university' then
      raise exception 'career_edit_conflict' using errcode = '40001';
    end if;
    update career_templates set required_docs = item->'required_docs' where id = (item->>'id')::uuid;
  end loop;
  insert into university_templates(name, name_key, required_docs, created_by)
    values(p_university->>'name', p_university->>'name_key', p_university->'required_docs', p_university->>'created_by')
    on conflict(name_key) do update set required_docs = excluded.required_docs,
      updated_at = greatest(clock_timestamp(), university_templates.updated_at + interval '1 microsecond')
    returning * into current_uni;
  for item in select value from jsonb_array_elements(p_documents) loop
    -- Preserve existing requests and files, including those shared by several careers.
    if not exists (select 1 from documents where user_id = (item->>'user_id')::uuid
        and lower(btrim(name)) = lower(btrim(item->>'name'))) then
      insert into documents(user_id, career_template_id, name, required, status, source, deadline, no_deadline,
          instructions, template_path, template_filename, template_mime)
        values((item->>'user_id')::uuid, (item->>'career_template_id')::uuid, item->>'name',
          (item->>'required')::boolean, 'required', 'career_template', (item->>'deadline')::date,
          coalesce((item->>'no_deadline')::boolean, false), item->>'instructions', item->>'template_path',
          item->>'template_filename', item->>'template_mime') returning template_path into inserted_path;
      created_count := created_count + 1;
      if inserted_path is not null then used_paths := used_paths || jsonb_build_array(inserted_path); end if;
    end if;
  end loop;
  return jsonb_build_object('university_id', current_uni.id, 'careers_updated', jsonb_array_length(p_careers),
    'documents_created', created_count, 'used_template_paths', used_paths);
end;
$$;
revoke all on function public.append_university_requirement(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.append_university_requirement(jsonb, jsonb, jsonb) to service_role;

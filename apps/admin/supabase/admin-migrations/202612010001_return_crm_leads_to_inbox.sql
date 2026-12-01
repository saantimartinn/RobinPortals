-- Devolver leads de Lost o del archivo de próximos cursos a la bandeja.
-- Aplicar en el Supabase administrativo (ADMIN_SUPABASE_URL).
create or replace function public.return_crm_lead_to_inbox(
  p_lead_id uuid,
  p_from_future boolean,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  source_lead public.crm_leads%rowtype;
  archived public.crm_future_leads%rowtype;
  call_row public.crm_lead_calls%rowtype;
  snapshot_columns text;
  returned_at timestamptz := now();
begin
  if p_from_future then
    select * into archived from public.crm_future_leads where id = p_lead_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'future_lead_not_found';
    end if;

    -- Algunas fichas entraron directamente al archivo antes de tener todos los
    -- campos del CRM. Restaurar los campos guardados y usar los defaults solo
    -- para los que nunca existieron, incluido display_id en archivos antiguos.
    select string_agg(format('%I', attribute.attname), ', ' order by attribute.attnum)
    into snapshot_columns
    from pg_attribute attribute
    where attribute.attrelid = 'public.crm_leads'::regclass
      and attribute.attnum > 0 and not attribute.attisdropped and attribute.attgenerated = ''
      and (archived.lead_snapshot ? attribute.attname::text or attribute.attname = 'id');
    execute format('insert into public.crm_leads (%1$s) select %1$s from jsonb_populate_record(null::public.crm_leads, $1) returning *', snapshot_columns)
      into source_lead using archived.lead_snapshot || jsonb_build_object('id', archived.original_lead_id);

    -- Restaurar una ficha existente no es una captación nueva. Sustituir solo
    -- sus eventos recién generados por el historial guardado en el archivo.
    delete from public.crm_lead_events where lead_id = source_lead.id;
    insert into public.crm_lead_events
      select * from jsonb_populate_recordset(null::public.crm_lead_events, archived.event_history);
    for call_row in select * from jsonb_populate_recordset(null::public.crm_lead_calls, archived.call_history)
    loop
      call_row.kind := coalesce(call_row.kind, 'call');
      insert into public.crm_lead_calls select call_row.*;
    end loop;
  else
    select * into source_lead from public.crm_leads where id = p_lead_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'lead_not_found';
    end if;
    -- Evitar desasignar un lead que otro asesor ya haya retomado.
    if source_lead.crm_stage <> 'Lost' and not (
      source_lead.crm_stage = 'Por contactar'
      and coalesce(array_length(source_lead.owner_names, 1), 0) = 0
      and source_lead.owner_id is null
    ) then
      raise exception using errcode = '22023', message = 'lead_no_longer_in_lost';
    end if;
  end if;

  insert into public.crm_lead_events (lead_id, user_id, actor_id, event_type, from_value, to_value, metadata)
  values (
    source_lead.id, p_actor_id, p_actor_id, 'returned_to_inbox', source_lead.crm_stage, 'Por contactar',
    jsonb_build_object(
      'previous_owner_names', source_lead.owner_names,
      'previous_owner_id', source_lead.owner_id,
      'future_archive', case when p_from_future then
        to_jsonb(archived) - 'lead_snapshot' - 'call_history' - 'event_history'
      else null end
    )
  );

  update public.crm_leads
  set crm_stage = 'Por contactar', owner_names = '{}', owner_id = null,
      updated_by_user_id = p_actor_id, stage_entered_at = returned_at,
      source_payload = source_payload || jsonb_build_object('inbox_returned_at', returned_at)
  where id = source_lead.id;

  if p_from_future then
    delete from public.crm_future_leads where id = archived.id;
  end if;
  return (select to_jsonb(lead) from public.crm_leads lead where id = source_lead.id);
end;
$$;

revoke all on function public.return_crm_lead_to_inbox(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.return_crm_lead_to_inbox(uuid, boolean, uuid) to service_role;

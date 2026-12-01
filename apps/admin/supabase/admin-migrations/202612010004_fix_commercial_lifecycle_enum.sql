-- CRM lifecycle is an enum in production; an empty string is not an enum value.
begin;

create or replace function public.commercial_lead_block(p_email text,p_lead_id uuid,p_campaign text)
returns text language plpgsql security invoker set search_path=public as $$
declare l public.crm_leads;
begin
  if exists(select 1 from public.crm_email_suppressions where email=lower(trim(p_email))) then return 'suppressed'; end if;
  if p_lead_id is not null and not exists(select 1 from public.crm_leads where id=p_lead_id and lower(trim(email))=lower(trim(p_email))) then return 'email_changed'; end if;
  for l in select * from public.crm_leads where id=p_lead_id or lower(trim(email))=lower(trim(p_email)) loop
    if l.is_test or coalesce((l.source_payload->>'is_test')::boolean,false) or coalesce((l.source_payload->>'simulated')::boolean,false) then return 'test'; end if;
    if coalesce(l.crm_stage,'Por contactar') <> 'Por contactar' or coalesce(l.lifecycle::text,'') ~* '^(LOST|INSIDE)' then return 'closed_or_contacted'; end if;
    if cardinality(l.owner_names)>0 then return 'assigned'; end if;
    if l.contact_at is not null or exists(select 1 from public.crm_lead_calls where lead_id=l.id) then return 'human_contact'; end if;
    if l.inside_at is not null or coalesce((to_jsonb(l)->>'first_payment_received')::boolean,false) or l.source_payload->>'target_user_id' is not null or exists(select 1 from jsonb_each_text(coalesce(l.source_payload->'portal_accounts','{}'::jsonb)) where value is not null and value<>'') then return 'converted'; end if;
    if coalesce((l.source_payload->>'unsubscribed')::boolean,false) or coalesce((l.source_payload->>'opt_out')::boolean,false) or coalesce((l.source_payload->>'bounced')::boolean,false) or coalesce((l.source_payload->>'complained')::boolean,false) then return 'suppressed'; end if;
    if l.source_payload ? 'retargeting_reservation' then return 'booking'; end if;
    if l.source_payload->>'commercial_sequence' is not null and l.source_payload->>'commercial_sequence'<>p_campaign then return 'other_sequence'; end if;
  end loop;
  return null;
end $$;

revoke execute on function public.commercial_lead_block(text,uuid,text) from public,anon,authenticated;
grant execute on function public.commercial_lead_block(text,uuid,text) to service_role;

commit;
notify pgrst, 'reload schema';

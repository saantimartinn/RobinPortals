-- Two owner-approved campaigns. Credentials and enabling remain separate operations.
begin;
alter table public.crm_reactivation_settings drop constraint if exists crm_reactivation_settings_campaign_id_check;
alter table public.crm_reactivation_settings add constraint crm_reactivation_settings_campaign_id_check check (campaign_id in ('holanda-inactive-30d-v1','webinar-20261121-v1'));
alter table public.crm_reactivation_settings add column if not exists starts_on date not null default '2026-12-01';
alter table public.crm_reactivation_settings add column if not exists ends_on date not null default '2027-04-30';
alter table public.crm_reactivation_settings add column if not exists day_offsets integer[] not null default '{0,14,30,51,75,99,124,150}';
alter table public.crm_reactivation_settings add column if not exists daily_limit integer not null default 30 check (daily_limit between 1 and 90);
alter table public.crm_reactivation_settings add column if not exists audience jsonb not null default '[]'::jsonb;
alter table public.crm_reactivation_settings add column if not exists reply_since timestamptz;
insert into public.crm_reactivation_settings(campaign_id,starts_on,ends_on,daily_limit,reply_since)
values ('webinar-20261121-v1','2026-12-01','2027-01-14',60,'2026-11-21T11:00:00Z') on conflict do nothing;
alter table public.crm_lead_reactivations alter column lead_id drop not null;
alter table public.crm_lead_reactivations add column if not exists recipient jsonb not null default '{}'::jsonb;
create unique index if not exists crm_one_active_commercial_email on public.crm_lead_reactivations(email) where status='active';

create or replace function public.commercial_lead_block(p_email text,p_lead_id uuid,p_campaign text)
returns text language plpgsql security invoker set search_path=public as $$
declare l public.crm_leads;
begin
  if exists(select 1 from public.crm_email_suppressions where email=lower(trim(p_email))) then return 'suppressed'; end if;
  if p_lead_id is not null and not exists(select 1 from public.crm_leads where id=p_lead_id and lower(trim(email))=lower(trim(p_email))) then return 'email_changed'; end if;
  for l in select * from public.crm_leads where id=p_lead_id or lower(trim(email))=lower(trim(p_email)) loop
    if l.is_test or coalesce((l.source_payload->>'is_test')::boolean,false) or coalesce((l.source_payload->>'simulated')::boolean,false) then return 'test'; end if;
    if coalesce(l.crm_stage,'Por contactar') <> 'Por contactar' or coalesce(l.lifecycle,'') ~* '^(LOST|INSIDE)' then return 'closed_or_contacted'; end if;
    if cardinality(l.owner_names)>0 then return 'assigned'; end if;
    if l.contact_at is not null or exists(select 1 from public.crm_lead_calls where lead_id=l.id) then return 'human_contact'; end if;
    if l.inside_at is not null or coalesce((to_jsonb(l)->>'first_payment_received')::boolean,false) or l.source_payload->>'target_user_id' is not null or exists(select 1 from jsonb_each_text(coalesce(l.source_payload->'portal_accounts','{}'::jsonb)) where value is not null and value<>'') then return 'converted'; end if;
    if coalesce((l.source_payload->>'unsubscribed')::boolean,false) or coalesce((l.source_payload->>'opt_out')::boolean,false) or coalesce((l.source_payload->>'bounced')::boolean,false) or coalesce((l.source_payload->>'complained')::boolean,false) then return 'suppressed'; end if;
    if l.source_payload ? 'retargeting_reservation' then return 'booking'; end if;
    if l.source_payload->>'commercial_sequence' is not null and l.source_payload->>'commercial_sequence'<>p_campaign then return 'other_sequence'; end if;
  end loop;
  return null;
end $$;

create or replace function public.enroll_commercial_lead(p_campaign_id text,p_lead_id uuid,p_email text,p_start_on date,p_recipient jsonb)
returns uuid language plpgsql security invoker set search_path=public as $$
declare s public.crm_reactivation_settings; l public.crm_leads; v_id uuid; v_email text:=lower(trim(p_email)); v_start date; v_end date; v_batch integer;
begin
  select * into s from public.crm_reactivation_settings where campaign_id=p_campaign_id;
  if not found or not s.enabled or s.activated_at is null then return null; end if;
  if public.commercial_lead_block(v_email,p_lead_id,p_campaign_id) is not null then return null; end if;
  if p_lead_id is not null then select * into l from public.crm_leads where id=p_lead_id for update; end if;
  v_start:=greatest(p_start_on,s.starts_on);
  if p_campaign_id='holanda-inactive-30d-v1' then
    if p_lead_id is null or greatest(coalesce(l.source_created_at,l.created_at),coalesce(nullif(l.source_payload->>'inbox_returned_at','')::timestamptz,'-infinity'::timestamptz))>=now()-interval '30 days' then return null; end if;
    if lower(trim(coalesce(l.source_payload->>'campaign_name',l.campaign_notion_urls[1],'')))='webinar 21-11' or coalesce(l.source_payload->>'page_url','') ~* '/(webinar|webianr)21-11/?([?#]|$)' or exists(select 1 from public.crm_reactivation_settings w, jsonb_array_elements(w.audience) a where w.campaign_id='webinar-20261121-v1' and lower(a->>'email')=v_email) then return null; end if;
  else
    if not exists(select 1 from jsonb_array_elements(s.audience) a where lower(a->>'email')=v_email) then return null; end if;
    select coalesce((a->>'batch')::integer,0) into v_batch from jsonb_array_elements(s.audience) a where lower(a->>'email')=v_email limit 1;
    v_start:=greatest(v_start,s.starts_on+v_batch);
    v_end:=s.ends_on-2+least(v_batch,2);
  end if;
  if v_start>s.ends_on or (p_campaign_id='webinar-20261121-v1' and (v_start>p_start_on or v_start>v_end-7)) then return null; end if;
  -- A recipient can never receive both series, even after completing one.
  if exists(select 1 from public.crm_lead_reactivations where email=v_email or (p_lead_id is not null and lead_id=p_lead_id)) then return null; end if;
  insert into public.crm_lead_reactivations(lead_id,campaign_id,email,recipient,original_campaign)
  values(p_lead_id,p_campaign_id,v_email,p_recipient,coalesce(l.source_payload->>'campaign_name',l.campaign_notion_urls[1],p_recipient->'source_payload'->>'campaign_name'))
  on conflict do nothing returning id into v_id;
  if v_id is null then return null; end if;
  if p_campaign_id='webinar-20261121-v1' then
    insert into public.crm_lead_reactivation_messages(enrollment_id,message_number,template,scheduled_at)
    select v_id,n,'webinar_'||n,((v_start+round((v_end-v_start)*(n-1)/7.0)::integer)+time '20:00') at time zone 'Europe/Madrid' from generate_series(1,8) n;
  else
    insert into public.crm_lead_reactivation_messages(enrollment_id,message_number,template,scheduled_at)
    select v_id,n,'reactivation_'||n,((v_start+days)+time '20:00') at time zone 'Europe/Madrid' from unnest(s.day_offsets) with ordinality as offsets(days,n) where v_start+days<=s.ends_on;
  end if;
  if p_lead_id is not null then
    update public.crm_leads set source_payload=coalesce(source_payload,'{}'::jsonb)||jsonb_build_object('reactivation_30d',jsonb_build_object('campaign_id',p_campaign_id,'enrollment_id',v_id,'enrolled_at',now())) where id=p_lead_id;
  end if;
  return v_id;
end $$;

-- Preserve the existing operator/API entry while using the new long cadence.
create or replace function public.enroll_lead_reactivation(p_lead_id uuid,p_email text,p_start_on date)
returns uuid language sql security invoker set search_path=public as $$
  select public.enroll_commercial_lead('holanda-inactive-30d-v1',p_lead_id,p_email,p_start_on,'{}'::jsonb);
$$;

create or replace function public.claim_lead_reactivation_message(p_message_id uuid,p_payload jsonb)
returns setof public.crm_lead_reactivation_messages language plpgsql security invoker set search_path=public as $$
declare m public.crm_lead_reactivation_messages; e public.crm_lead_reactivations; s public.crm_reactivation_settings; v_today date:=(now() at time zone 'Europe/Madrid')::date; v_sent timestamptz; v_previous timestamptz; v_gap integer;
begin
  select * into m from public.crm_lead_reactivation_messages where id=p_message_id;
  if not found then return; end if;
  select * into e from public.crm_lead_reactivations where id=m.enrollment_id for update;
  if e.status<>'active' then return; end if;
  select * into m from public.crm_lead_reactivation_messages where id=p_message_id for update;
  if m.status not in ('scheduled','failed','sending') or m.scheduled_at>now() or m.claimed_until>now() then return; end if;
  if m.first_attempt_at<now()-interval '23 hours' then update public.crm_lead_reactivation_messages set status='review',error='idempotency_window_expired' where id=p_message_id; return; end if;
  -- Serialize the quota reservation across both campaigns, counting active claims.
  perform 1 from public.crm_reactivation_settings order by campaign_id for update;
  select * into s from public.crm_reactivation_settings where campaign_id=e.campaign_id;
  if not s.enabled or s.activated_at is null or v_today>s.ends_on then return; end if;
  if public.commercial_lead_block(e.email,e.lead_id,e.campaign_id) is not null then return; end if;
  if exists(select 1 from public.crm_lead_reactivation_messages where enrollment_id=e.id and message_number<m.message_number and (status<>'sent' or delivery_status is distinct from 'delivered')) then return; end if;
  if (select count(*) from public.crm_lead_reactivation_messages x where (x.sent_at at time zone 'Europe/Madrid')::date=v_today or (x.status='sending' and x.claimed_until>now() and x.id<>m.id))>=90 then return; end if;
  if (select count(*) from public.crm_lead_reactivation_messages x join public.crm_lead_reactivations y on y.id=x.enrollment_id where y.campaign_id=e.campaign_id and ((x.sent_at at time zone 'Europe/Madrid')::date=v_today or (x.status='sending' and x.claimed_until>now() and x.id<>m.id)))>=s.daily_limit then return; end if;
  select sent_at,scheduled_at into v_sent,v_previous from public.crm_lead_reactivation_messages where enrollment_id=e.id and message_number<m.message_number order by message_number desc limit 1;
  v_gap:=case when v_previous is null then 0 else (m.scheduled_at at time zone 'Europe/Madrid')::date-(v_previous at time zone 'Europe/Madrid')::date end;
  if v_sent is not null and v_today<(v_sent at time zone 'Europe/Madrid')::date+v_gap then return; end if;
  return query update public.crm_lead_reactivation_messages set status='sending',payload=coalesce(payload,p_payload),first_attempt_at=coalesce(first_attempt_at,now()),claimed_until=now()+interval '10 minutes',attempts=attempts+1,error=null where id=p_message_id returning *;
end $$;

create or replace function public.reactivate_lead_booking(p_enrollment_id uuid,p_booking jsonb)
returns void language plpgsql security invoker set search_path=public as $$
declare e public.crm_lead_reactivations; v_lead_id uuid;
begin
  select * into e from public.crm_lead_reactivations where id=p_enrollment_id for update;
  if not found then return; end if;
  v_lead_id:=e.lead_id;
  if v_lead_id is null then select id into v_lead_id from public.crm_leads where lower(trim(email))=e.email order by created_at desc limit 1; end if;
  if v_lead_id is not null then
    update public.crm_leads set source_payload=coalesce(source_payload,'{}'::jsonb)||jsonb_build_object('retargeting_reservation',p_booking||jsonb_build_object('campaign_id',e.campaign_id,'email',e.email)) where id=v_lead_id;
    update public.crm_lead_reactivations set lead_id=v_lead_id where id=e.id;
  end if;
  perform public.stop_lead_reactivation(e.id,'booking');
end $$;
revoke execute on function public.commercial_lead_block(text,uuid,text),public.enroll_commercial_lead(text,uuid,text,date,jsonb) from public,anon,authenticated;
grant execute on function public.commercial_lead_block(text,uuid,text),public.enroll_commercial_lead(text,uuid,text,date,jsonb) to service_role;
commit;

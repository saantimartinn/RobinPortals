-- Installing the event campaign does not send mail or enable it.
begin;
alter table public.crm_reactivation_settings drop constraint if exists crm_reactivation_settings_campaign_id_check;
alter table public.crm_reactivation_settings add constraint crm_reactivation_settings_campaign_id_check
  check (campaign_id in ('holanda-inactive-30d-v1','webinar-20261121-v1','webinar-20261219-v1'));
alter table public.crm_reactivation_settings add column if not exists campaign_options jsonb not null default '{}';
alter table public.crm_reactivation_settings drop constraint if exists crm_reactivation_settings_daily_limit_check;
alter table public.crm_reactivation_settings add constraint crm_reactivation_settings_daily_limit_check
  check (daily_limit between 1 and 90 or (campaign_id='webinar-20261219-v1' and daily_limit between 1 and 1000));
alter table public.crm_lead_reactivation_messages drop constraint if exists crm_lead_reactivation_messages_message_number_check;
alter table public.crm_lead_reactivation_messages add constraint crm_lead_reactivation_messages_message_number_check check (message_number between 1 and 14);
insert into public.crm_reactivation_settings(campaign_id,starts_on,ends_on,daily_limit,consent_basis)
values('webinar-20261219-v1','2026-12-15','2027-01-14',1000,'Owner approved event audience, exclusions and no-reply sender on 2026-12-15') on conflict do nothing;

create or replace function public.webinar1912_candidates()
returns setof public.crm_leads language sql stable security invoker set search_path=public as $$
  select l.* from public.crm_leads l where
    lower(trim(coalesce(nullif(l.source_payload->>'campaign_name',''),l.campaign_notion_urls[1],'')))='webinar 19-12'
    or coalesce(l.source_payload->>'page_url','') ~* '^(https?://(www\.)?project-robin\.com)?/webinar19-12/?([?#].*)?$'
    or coalesce(l.comment,'') ~* '(^|\n)P[áa]gina:\s*(https?://(www\.)?project-robin\.com)?/webinar19-12/?([?#][^\n]*)?(\n|$)';
$$;

create or replace function public.webinar1912_block(p_email text,p_lead_id uuid,p_number integer)
returns text language plpgsql stable security invoker set search_path=public as $$
declare l public.crm_leads; options jsonb; v_email text:=lower(trim(p_email));
begin
  select campaign_options into options from public.crm_reactivation_settings where campaign_id='webinar-20261219-v1';
  -- Activation requires the privately configured exclusion set, including all
  -- operator-resolved emails and IDs, so duplicates cannot bypass a phone match.
  if options->>'exclusions_configured' is distinct from 'true' then return 'exclusions_not_configured'; end if;
  select * into l from public.crm_leads where id=p_lead_id and lower(trim(email))=v_email;
  if not found then return 'email_changed'; end if;
  if not exists(select 1 from public.webinar1912_candidates() c where c.id=l.id) then return 'not_webinar_1912'; end if;
  if options->'excluded_lead_ids' ? l.id::text or options->'excluded_emails' ? v_email
     or options->'excluded_phones' ? regexp_replace(regexp_replace(coalesce(l.phone,''),'[^0-9]','','g'),'^00','') then return 'owner_excluded'; end if;
  if l.is_test or l.source_payload->>'is_test'='true' or l.source_payload->>'simulated'='true' then return 'test'; end if;
  if exists(select 1 from public.crm_email_suppressions where email=v_email)
    or l.source_payload->>'unsubscribed'='true' or l.source_payload->>'opt_out'='true'
    or l.source_payload->>'bounced'='true' or l.source_payload->>'complained'='true' then return 'suppressed'; end if;
  -- Event reminders go to registered people regardless of CRM assignment.
  -- After the event, preserve the existing commercial exit rules.
  if p_number>6 then return public.commercial_lead_block(v_email,p_lead_id,'webinar-20261219-v1'); end if;
  return null;
end $$;

create or replace function public.enroll_webinar1912(p_lead_id uuid,p_email text,p_now timestamptz)
returns uuid language plpgsql security invoker set search_path=public as $$
declare s public.crm_reactivation_settings; v_id uuid; v_email text:=lower(trim(p_email)); item record;
begin
  select * into s from public.crm_reactivation_settings where campaign_id='webinar-20261219-v1';
  if not found or not s.enabled or s.activated_at is null or p_now<'2026-12-15T00:00:00+01' or p_now>='2026-12-19T11:00:00+01' then return null; end if;
  if public.webinar1912_block(v_email,p_lead_id,1) is not null then return null; end if;
  insert into public.crm_lead_reactivations(lead_id,campaign_id,email,original_campaign)
  values(p_lead_id,s.campaign_id,v_email,'Webinar 19-12') on conflict do nothing returning id into v_id;
  if v_id is null then return null; end if;
  -- A current event registration takes priority over an older sales sequence.
  for item in select id from public.crm_lead_reactivations where email=v_email and id<>v_id and status='active' loop
    perform public.stop_lead_reactivation(item.id,'webinar_1912_priority');
  end loop;
  insert into public.crm_lead_reactivation_messages(enrollment_id,message_number,template,scheduled_at)
  select v_id,n,'webinar1912_'||n,at from (values
    (1,p_now),(2,'2026-12-17T11:00:00+01'::timestamptz),(3,'2026-12-18T11:00:00+01'::timestamptz),
    (4,'2026-12-19T10:00:00+01'::timestamptz),(5,'2026-12-19T10:50:00+01'::timestamptz),(6,'2026-12-19T11:00:00+01'::timestamptz),
    (7,'2026-12-21T20:00:00+01'::timestamptz),(8,'2026-12-23T20:00:00+01'::timestamptz),(9,'2026-12-28T20:00:00+01'::timestamptz),
    (10,'2026-12-30T20:00:00+01'::timestamptz),(11,'2027-01-04T20:00:00+01'::timestamptz),(12,'2027-01-07T20:00:00+01'::timestamptz),
    (13,'2027-01-11T20:00:00+01'::timestamptz),(14,'2027-01-14T20:00:00+01'::timestamptz)
  ) as pieces(n,at) where n=1 or at>p_now;
  return v_id;
end $$;

create or replace function public.webinar1912_due(p_now timestamptz)
returns table(id uuid,enrollment_id uuid,lead_id uuid,email text,recipient jsonb,enrolled_at timestamptz,message_number integer,payload jsonb)
language plpgsql security invoker set search_path=public as $$
begin
  -- Drop missed live reminders after downtime instead of replaying them later.
  update public.crm_lead_reactivation_messages m set status='cancelled',error='event_reminder_expired'
  from public.crm_lead_reactivations e where e.id=m.enrollment_id and e.campaign_id='webinar-20261219-v1'
    and m.message_number<=6 and m.status in ('scheduled','failed') and (
      p_now>='2026-12-19T11:15:00+01'::timestamptz or exists(
        select 1 from public.crm_lead_reactivation_messages n where n.enrollment_id=e.id and n.message_number>m.message_number and n.message_number<=6 and n.scheduled_at<=p_now));
  return query select distinct on(e.id) m.id,e.id,e.lead_id,e.email,to_jsonb(l),e.enrolled_at,m.message_number,m.payload
  from public.crm_lead_reactivations e join public.crm_lead_reactivation_messages m on m.enrollment_id=e.id join public.crm_leads l on l.id=e.lead_id
  where e.campaign_id='webinar-20261219-v1' and e.status='active' and m.status in ('scheduled','failed','sending') and m.scheduled_at<=p_now
    and p_now<'2027-01-15T00:00:00+01'::timestamptz
  order by e.id,m.message_number;
end $$;

create or replace function public.claim_webinar1912_message(p_message_id uuid,p_payload jsonb,p_now timestamptz)
returns setof public.crm_lead_reactivation_messages language plpgsql security invoker set search_path=public as $$
declare m public.crm_lead_reactivation_messages; e public.crm_lead_reactivations; s public.crm_reactivation_settings;
begin
  select * into m from public.crm_lead_reactivation_messages where id=p_message_id;
  if not found then return; end if;
  select * into e from public.crm_lead_reactivations where id=m.enrollment_id for update;
  if e.campaign_id<>'webinar-20261219-v1' or e.status<>'active' then return; end if;
  select * into m from public.crm_lead_reactivation_messages where id=p_message_id for update;
  select * into s from public.crm_reactivation_settings where campaign_id=e.campaign_id for update;
  if not s.enabled or s.activated_at is null or p_now>='2027-01-15T00:00:00+01'::timestamptz then return; end if;
  if m.status not in ('scheduled','failed','sending') or m.scheduled_at>p_now or m.claimed_until>p_now then return; end if;
  if public.webinar1912_block(e.email,e.lead_id,m.message_number) is not null then return; end if;
  if m.message_number<=6 and (p_now>='2026-12-19T11:15:00+01'::timestamptz or exists(select 1 from public.crm_lead_reactivation_messages n where n.enrollment_id=e.id and n.message_number>m.message_number and n.message_number<=6 and n.scheduled_at<=p_now)) then return; end if;
  if m.message_number>6 and exists(select 1 from public.crm_lead_reactivation_messages n where n.enrollment_id=e.id and n.message_number>6 and n.message_number<m.message_number and (n.status<>'sent' or n.delivery_status is distinct from 'delivered')) then return; end if;
  if m.first_attempt_at<p_now-interval '23 hours' then
    update public.crm_lead_reactivation_messages set status='review',error='idempotency_window_expired' where id=m.id; return;
  end if;
  if (select count(*) from public.crm_lead_reactivation_messages n join public.crm_lead_reactivations r on r.id=n.enrollment_id where r.campaign_id=e.campaign_id and ((n.sent_at at time zone 'Europe/Madrid')::date=(p_now at time zone 'Europe/Madrid')::date or (n.status='sending' and n.claimed_until>p_now)))>=s.daily_limit then return; end if;
  return query update public.crm_lead_reactivation_messages set status='sending',payload=coalesce(payload,p_payload),first_attempt_at=coalesce(first_attempt_at,p_now),claimed_until=p_now+interval '10 minutes',attempts=attempts+1,error=null where id=m.id returning *;
end $$;

revoke execute on function public.webinar1912_candidates(),public.webinar1912_block(text,uuid,integer),public.enroll_webinar1912(uuid,text,timestamptz),public.webinar1912_due(timestamptz),public.claim_webinar1912_message(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.webinar1912_candidates(),public.webinar1912_block(text,uuid,integer),public.enroll_webinar1912(uuid,text,timestamptz),public.webinar1912_due(timestamptz),public.claim_webinar1912_message(uuid,jsonb,timestamptz) to service_role;
-- Preserve the original combined budget for the two older campaigns.
-- December event reminders use their own budget and must not consume it.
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
  if (select count(*) from public.crm_lead_reactivation_messages x join public.crm_lead_reactivations r on r.id=x.enrollment_id where r.campaign_id in ('holanda-inactive-30d-v1','webinar-20261121-v1') and ((x.sent_at at time zone 'Europe/Madrid')::date=v_today or (x.status='sending' and x.claimed_until>now() and x.id<>m.id)))>=90 then return; end if;
  if (select count(*) from public.crm_lead_reactivation_messages x join public.crm_lead_reactivations y on y.id=x.enrollment_id where y.campaign_id=e.campaign_id and ((x.sent_at at time zone 'Europe/Madrid')::date=v_today or (x.status='sending' and x.claimed_until>now() and x.id<>m.id)))>=s.daily_limit then return; end if;
  select sent_at,scheduled_at into v_sent,v_previous from public.crm_lead_reactivation_messages where enrollment_id=e.id and message_number<m.message_number order by message_number desc limit 1;
  v_gap:=case when v_previous is null then 0 else (m.scheduled_at at time zone 'Europe/Madrid')::date-(v_previous at time zone 'Europe/Madrid')::date end;
  if v_sent is not null and v_today<(v_sent at time zone 'Europe/Madrid')::date+v_gap then return; end if;
  return query update public.crm_lead_reactivation_messages set status='sending',payload=coalesce(payload,p_payload),first_attempt_at=coalesce(first_attempt_at,now()),claimed_until=now()+interval '10 minutes',attempts=attempts+1,error=null where id=p_message_id returning *;
end $$;
commit;
notify pgrst,'reload schema';

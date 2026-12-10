-- Apply to Portal and Robin Jr. Claim each email once across concurrent workers.
begin;
alter table public.address_confirmation_requests
  add column if not exists last_emailed_at timestamptz,
  add column if not exists email_send_count integer not null default 0 check (email_send_count>=0),
  add column if not exists email_claim_id uuid,
  add column if not exists email_lock_until timestamptz;
update public.address_confirmation_requests set last_emailed_at=invited_at,email_send_count=1
  where invited_at is not null and last_emailed_at is null;

create or replace function public.claim_address_confirmation_email(p_request_id uuid,p_claim_id uuid,p_now timestamptz)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare r public.address_confirmation_requests;
begin
  if p_claim_id is null or p_now is null then raise exception 'invalid_email_claim'; end if;
  select * into r from public.address_confirmation_requests where id=p_request_id for update;
  if not found or r.is_test or r.status<>'pending' or r.email_lock_until>p_now
    or coalesce(r.last_emailed_at,r.invited_at)+interval '48 hours'>p_now then return null; end if;
  update public.address_confirmation_requests set email_claim_id=p_claim_id,email_lock_until=p_now+interval '2 minutes',
    -- Keep new reminders usable even when the campaign lasts longer than 90 days.
    expires_at=case when expires_at<=p_now+interval '2 days' then p_now+interval '90 days' else expires_at end
    where id=r.id returning * into r;
  return to_jsonb(r);
end;
$$;

create or replace function public.finish_address_confirmation_email(
  p_request_id uuid,p_claim_id uuid,p_sent boolean,p_provider_id text,p_error text,p_now timestamptz
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare r public.address_confirmation_requests;
begin
  if p_claim_id is null or p_sent is null or p_now is null then raise exception 'invalid_email_claim'; end if;
  update public.address_confirmation_requests set
    invited_at=case when p_sent then coalesce(invited_at,p_now) else invited_at end,
    last_emailed_at=case when p_sent then p_now else last_emailed_at end,
    email_send_count=email_send_count+case when p_sent then 1 else 0 end,
    provider_message_id=case when p_sent then p_provider_id else provider_message_id end,
    last_send_error=case when p_sent then null else p_error end,
    email_claim_id=null,email_lock_until=null
    where id=p_request_id and email_claim_id=p_claim_id returning * into r;
  if not found then raise exception 'email_claim_lost'; end if;
  return to_jsonb(r);
end;
$$;
revoke all on function public.claim_address_confirmation_email(uuid,uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.finish_address_confirmation_email(uuid,uuid,boolean,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_address_confirmation_email(uuid,uuid,timestamptz) to service_role;
grant execute on function public.finish_address_confirmation_email(uuid,uuid,boolean,text,text,timestamptz) to service_role;
commit;

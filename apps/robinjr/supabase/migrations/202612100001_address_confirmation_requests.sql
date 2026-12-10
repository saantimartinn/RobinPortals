-- Apply the same migration to Portal and Robin Jr. All writes are server-only.
begin;
create table if not exists public.address_confirmation_requests (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  user_id uuid references public.users(id) on delete cascade,
  name text not null,
  email text,
  original_address text not null default '',
  confirmed_address text,
  status text not null default 'pending' check (status in ('pending','confirmed','updated')),
  responded_at timestamptz,
  token_nonce uuid not null default gen_random_uuid(),
  expires_at timestamptz not null default now() + interval '90 days',
  invited_at timestamptz,
  provider_message_id text,
  last_send_error text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  check ((is_test and user_id is null) or (not is_test and user_id is not null)),
  check ((status='pending' and responded_at is null and confirmed_address is null)
    or (status<>'pending' and responded_at is not null and confirmed_address is not null and length(trim(confirmed_address)) between 1 and 500)),
  unique (campaign_id,user_id)
);
create index if not exists address_confirmation_campaign_idx on public.address_confirmation_requests(campaign_id);
alter table public.address_confirmation_requests enable row level security;
revoke all on public.address_confirmation_requests from public, anon, authenticated;
grant all on public.address_confirmation_requests to service_role;

create or replace function public.respond_address_confirmation(
  p_request_id uuid, p_nonce uuid, p_action text, p_address text, p_expected_address text
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare r public.address_confirmation_requests; current_address text; next_address text;
begin
  select * into r from public.address_confirmation_requests where id=p_request_id for update;
  if not found or r.token_nonce is distinct from p_nonce or r.expires_at<=now() then
    raise exception using errcode='P0001',message='invalid_confirmation_link';
  end if;
  if p_action is null or p_action not in ('confirm','update') then raise exception using errcode='P0001',message='invalid_action'; end if;
  if r.is_test then current_address:=coalesce(r.confirmed_address,r.original_address,'');
  else
    select coalesce(direccion,'') into current_address from public.users where id=r.user_id for update;
    if not found then raise exception using errcode='P0001',message='client_not_found'; end if;
  end if;
  current_address:=btrim(replace(replace(current_address,E'\r\n',E'\n'),E'\r',E'\n'),E' \t\r\n'||chr(160));
  next_address:=case when p_action='confirm' then current_address
    else btrim(replace(replace(coalesce(p_address,''),E'\r\n',E'\n'),E'\r',E'\n'),E' \t\r\n'||chr(160)) end;
  if length(next_address)=0 or length(next_address)>500 or (p_action='update' and length(next_address)<8) then
    raise exception using errcode='P0001',message='invalid_address';
  end if;
  -- Retrying a completed submission never changes its timestamp or a newer address.
  if r.status<>'pending' and r.confirmed_address=next_address and current_address=next_address then
    return to_jsonb(r);
  end if;
  if current_address is distinct from coalesce(p_expected_address,'') then
    raise exception using errcode='P0001',message='address_changed';
  end if;
  if not r.is_test and p_action='update' and current_address is distinct from next_address then
    update public.users set direccion=next_address,updated_at=now() where id=r.user_id;
  end if;
  update public.address_confirmation_requests set
    status=case when p_action='update' then 'updated' else 'confirmed' end,
    confirmed_address=next_address,responded_at=now()
    where id=r.id returning * into r;
  return to_jsonb(r);
end;
$$;
revoke all on function public.respond_address_confirmation(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.respond_address_confirmation(uuid,uuid,text,text,text) to service_role;
commit;

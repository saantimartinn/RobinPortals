-- Review and apply in staging before deployment. No existing booking is removed.
alter table public.bookings add column if not exists application_phase smallint;
alter table public.bookings add column if not exists reason text check (char_length(reason) <= 2000);
alter table public.bookings add column if not exists documents jsonb not null default '[]'::jsonb check (jsonb_typeof(documents) = 'array');

-- Historical phases were not recorded. Recover only calls booked since the
-- current limited phase began; calls from other phases remain unclassified.
update public.bookings b set application_phase = u.application_phase
from public.users u
where b.user_id = u.id and u.application_phase in (2, 3)
  and coalesce(u.tipo, '') <> 'llegada' and b.application_phase is null
  and b.created_at >= coalesce(u.phase_changed_at, u.created_at);

create table public.booking_call_allowances (
  user_id uuid not null references public.users(id) on delete cascade,
  application_phase smallint not null check (application_phase in (2, 3)),
  extra_calls integer not null default 0 check (extra_calls >= 0),
  request_status text check (request_status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid references public.users(id),
  primary key (user_id, application_phase)
);
alter table public.booking_call_allowances enable row level security;
revoke all on public.booking_call_allowances from public, anon, authenticated;
grant select, insert, update on public.booking_call_allowances to service_role;

create or replace function public.change_booking_call_allowance(target_user_id uuid, request_action text, actor_id uuid, target_phase smallint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  target public.users;
  allowance public.booking_call_allowances;
  used integer;
  base_limit integer;
begin
  if request_action not in ('request', 'approve', 'reject') then
    raise exception 'invalid_request';
  end if;
  -- Same lock as booking insertion: requests and approvals cannot race a booking.
  perform pg_advisory_xact_lock(hashtext('booking_user:' || target_user_id::text)::bigint);
  select * into target from public.users where id = target_user_id;
  if not found or target.application_phase not in (2, 3) or target.application_phase is null or target.tipo = 'llegada' then
    raise exception 'limited_phase_required';
  end if;
  if target.application_phase is distinct from target_phase then raise exception 'booking_phase_changed'; end if;
  base_limit := case when target_phase = 2 then 2 else 1 end;
  insert into public.booking_call_allowances(user_id, application_phase) values (target_user_id, target_phase) on conflict do nothing;
  select * into allowance from public.booking_call_allowances where user_id = target_user_id and application_phase = target_phase;
  if request_action = 'request' then
    if actor_id is distinct from target_user_id then raise exception 'forbidden'; end if;
    select count(*) into used from public.bookings
      where user_id = target_user_id and application_phase = target_phase and status <> 'cancelled';
    if used < base_limit + allowance.extra_calls then raise exception 'phase_calls_available'; end if;
    if allowance.request_status = 'pending' then return; end if;
    update public.booking_call_allowances
      set request_status = 'pending', requested_at = now(), resolved_at = null, resolved_by = null
      where user_id = target_user_id and application_phase = target_phase;
  else
    -- Ownership/shared-client permissions are enforced by the authenticated API.
    -- This RPC is executable only by service_role, never by browser roles.
    if actor_id = target_user_id then raise exception 'forbidden'; end if;
    if allowance.request_status is distinct from 'pending' then raise exception 'no_pending_request'; end if;
    update public.booking_call_allowances
      set extra_calls = extra_calls + case when request_action = 'approve' then 1 else 0 end,
          request_status = case when request_action = 'approve' then 'approved' else 'rejected' end,
          resolved_at = now(), resolved_by = actor_id
      where user_id = target_user_id and application_phase = target_phase;
  end if;
end;
$$;
revoke all on function public.change_booking_call_allowance(uuid, text, uuid, smallint) from public, anon, authenticated;
grant execute on function public.change_booking_call_allowance(uuid, text, uuid, smallint) to service_role;

create or replace function public.enforce_booking_call_allowance()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  current_phase smallint;
  client_type text;
  extra integer;
  used integer;
  base_limit integer;
begin
  perform pg_advisory_xact_lock(hashtext('booking_user:' || new.user_id::text)::bigint);
  if tg_op = 'INSERT' then
    select application_phase, tipo into current_phase, client_type from public.users where id = new.user_id;
    if new.application_phase is not null and new.application_phase is distinct from current_phase then
      raise exception 'booking_phase_changed' using errcode = '23P01';
    end if;
    new.application_phase := case when client_type = 'llegada' then null else current_phase end;
  elsif new.user_id is not distinct from old.user_id
    and new.application_phase is not distinct from old.application_phase
    and (old.status <> 'cancelled' or new.status = 'cancelled') then
    return new;
  end if;
  if new.application_phase is null or new.application_phase not in (2, 3) or new.status = 'cancelled' then return new; end if;
  base_limit := case when new.application_phase = 2 then 2 else 1 end;
  select coalesce((select extra_calls from public.booking_call_allowances where user_id = new.user_id and application_phase = new.application_phase), 0) into extra;
  select count(*) into used from public.bookings
    where user_id = new.user_id and application_phase = new.application_phase and status <> 'cancelled'
      and id is distinct from new.id;
  if used >= base_limit + extra then raise exception 'phase_call_limit' using errcode = '23P01'; end if;
  return new;
end;
$$;
create trigger bookings_phase_allowance before insert or update of user_id, application_phase, status
  on public.bookings for each row execute function public.enforce_booking_call_allowance();

begin;

create table if not exists public.student_referral_credits (
  crm_lead_id uuid primary key,
  student_id uuid not null references public.users(id),
  amount numeric(12,2) not null default 150 check (amount = 150),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists student_referral_credits_student_idx on public.student_referral_credits(student_id);
alter table public.student_referral_credits enable row level security;
revoke all on public.student_referral_credits from public,anon,authenticated;
grant select,insert on public.student_referral_credits to service_role;

-- Every writer (including price recalculation) uses the same discounted amount.
create or replace function public.price_student_referral_payment()
returns trigger language plpgsql security invoker set search_path=public as $$
declare credit numeric; base numeric; old_discount numeric := 0; old_base numeric;
begin
  if new.installment <> 3 or new.status = 'paid' or upper(coalesce(new.currency,'EUR'))<>'EUR' or coalesce(new.payment_data->>'annulled_at','')<>'' then return new; end if;
  select coalesce(sum(amount),0) into credit from public.student_referral_credits where student_id=new.user_id;
  if tg_op='UPDATE' then
    old_discount:=coalesce((old.payment_data->>'referral_discount_amount')::numeric,0);
    old_base:=(old.payment_data->>'referral_base_amount')::numeric;
  end if;
  if credit=0 and old_discount=0 then return new; end if;
  if exists(select 1 from public.payment_attempts where payment_id=new.id and status not in ('completed','failed','cancelled','canceled','expired','declined')) then
    if tg_op='UPDATE' then
      new.amount:=old.amount;
      new.payment_data:=coalesce(new.payment_data,'{}'::jsonb) || jsonb_build_object(
        'referral_discount_amount',old_discount,'referral_base_amount',coalesce(old_base,old.amount));
    end if;
    return new;
  end if;
  if tg_op='INSERT' then base:=new.amount;
  elsif new.amount is not distinct from old.amount then base:=coalesce(old_base,old.amount+old_discount);
  elsif coalesce((new.payment_data->>'amount_custom')::boolean,false) then base:=new.amount+old_discount;
  else base:=new.amount;
  end if;
  base:=greatest(0,base);
  new.amount:=greatest(0,base-credit);
  new.payment_data:=coalesce(new.payment_data,'{}'::jsonb) || jsonb_build_object(
    'referral_base_amount',base,'referral_credit_total',credit,'referral_discount_amount',least(base,credit));
  if new.amount=0 then
    new.status:='paid'; new.paid_at:=coalesce(new.paid_at,now());
    new.payment_data:=new.payment_data || jsonb_build_object('settled_by','referral_discount');
  end if;
  return new;
end $$;
drop trigger if exists price_student_referral_payment on public.payments;
create trigger price_student_referral_payment before insert or update on public.payments
for each row execute function public.price_student_referral_payment();

-- Serialize a checkout with referral changes before any provider order is made.
create or replace function public.guard_referral_checkout_amount()
returns trigger language plpgsql security invoker set search_path=public as $$
declare p public.payments;
begin
  if new.kind<>'installment' or new.payment_id is null then return new; end if;
  select * into p from public.payments where id=new.payment_id for update;
  if p.installment<>3 then return new; end if;
  if p.user_id<>new.user_id or p.status='paid' or round(p.amount*100)<>new.amount_minor or upper(p.currency)<>upper(new.currency) then
    raise exception 'payment_amount_changed' using errcode='40001';
  end if;
  return new;
end $$;
drop trigger if exists guard_referral_checkout_amount on public.payment_attempts;
create trigger guard_referral_checkout_amount before insert on public.payment_attempts
for each row execute function public.guard_referral_checkout_amount();

create or replace function public.refresh_referral_after_checkout()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
  if new.status in ('failed','cancelled','canceled','expired','declined') and new.status is distinct from old.status then
    update public.payments set amount=amount where id=new.payment_id and installment=3 and status<>'paid';
  end if;
  return new;
end $$;
drop trigger if exists refresh_referral_after_checkout on public.payment_attempts;
create trigger refresh_referral_after_checkout after update of status on public.payment_attempts
for each row execute function public.refresh_referral_after_checkout();

create or replace function public.grant_student_referral_credit(p_crm_lead_id uuid,p_student_id uuid,p_created_by text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing public.student_referral_credits; student public.users; payment public.payments; total numeric;
begin
  select * into student from public.users where id=p_student_id for update;
  if not found or lower(coalesce(student.role::text,'')) in ('admin','supervisor','application_admin','subscriber_admin')
    or lower(coalesce(student.email,'')) in ('manuel@project-robin.com','noel@project-robin.com','maria@project-robin.com','santimartin1203@gmail.com')
    or (coalesce(student.lead_id,'') like 'ROBIN_RELEASE_TEST_%' and lower(coalesce(student.email,'')) like '%@release-test.invalid')
    or coalesce((student.contract_data->>'simulated')::boolean,false) or coalesce((student.contract_data->>'is_test')::boolean,false) then
    raise exception 'invalid_referral_student' using errcode='22023';
  end if;
  select * into existing from public.student_referral_credits where crm_lead_id=p_crm_lead_id;
  if found and existing.student_id<>p_student_id then raise exception 'referral_already_credited' using errcode='22023'; end if;
  insert into public.student_referral_credits(crm_lead_id,student_id,created_by)
  values(p_crm_lead_id,p_student_id,p_created_by) on conflict(crm_lead_id) do nothing;
  select * into existing from public.student_referral_credits where crm_lead_id=p_crm_lead_id;
  if existing.student_id<>p_student_id then raise exception 'referral_already_credited' using errcode='22023'; end if;
  update public.payments set amount=amount where user_id=p_student_id and installment=3 and status<>'paid';
  select * into payment from public.payments where user_id=p_student_id and installment=3 limit 1;
  select sum(amount) into total from public.student_referral_credits where student_id=p_student_id;
  return jsonb_build_object('credit',150,'total_credit',total,'third_payment_amount',payment.amount,
    'applied_discount',coalesce((payment.payment_data->>'referral_discount_amount')::numeric,0),
    'pending',payment.id is null or coalesce((payment.payment_data->>'referral_discount_amount')::numeric,0)<total);
end $$;

revoke execute on function public.grant_student_referral_credit(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.grant_student_referral_credit(uuid,uuid,text) to service_role;
create or replace function public.grant_student_referral_credits(p_referrals jsonb,p_created_by text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare item jsonb; results jsonb:='[]'::jsonb;
begin
  if jsonb_typeof(p_referrals)<>'array' or jsonb_array_length(p_referrals)>200 then raise exception 'invalid_referrals' using errcode='22023'; end if;
  -- Stable ordering also serializes batches referring to the same students.
  for item in select value from jsonb_array_elements(p_referrals) order by value->>'student_id',value->>'crm_lead_id' loop
    results:=results || jsonb_build_array(jsonb_build_object('crm_lead_id',item->>'crm_lead_id') ||
      public.grant_student_referral_credit((item->>'crm_lead_id')::uuid,(item->>'student_id')::uuid,p_created_by));
  end loop;
  return results;
end $$;
revoke execute on function public.grant_student_referral_credits(jsonb,text) from public,anon,authenticated;
grant execute on function public.grant_student_referral_credits(jsonb,text) to service_role;
revoke execute on function public.price_student_referral_payment(),public.guard_referral_checkout_amount(),public.refresh_referral_after_checkout() from public,anon,authenticated;
grant execute on function public.price_student_referral_payment(),public.guard_referral_checkout_amount(),public.refresh_referral_after_checkout() to service_role;

comment on table public.student_referral_credits is 'One EUR 150 credit per CRM referral, accumulated against the referring student''s third installment.';
notify pgrst,'reload schema';
commit;

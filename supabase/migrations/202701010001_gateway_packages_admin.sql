
-- CrypticAsad Gateway: gated free access, paid packages, manual bKash/Nagad review.
-- Owner authorization is always checked against auth.users.email on the server.
create table if not exists public.cs_gateway_payment_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null check (plan_id in ('starter','pro','ultra')),
  amount_bdt integer not null check (amount_bdt in (99,299,799)),
  payment_method text not null check (payment_method in ('bkash','nagad')),
  sender_number text not null check (length(sender_number) between 10 and 16),
  transaction_id text not null check (length(transaction_id) between 6 and 64),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(payment_method, transaction_id)
);
create index if not exists cs_gateway_payment_requests_user_idx on public.cs_gateway_payment_requests(user_id,created_at desc);
alter table public.cs_gateway_payment_requests enable row level security;
drop policy if exists cs_gateway_payment_requests_self_select on public.cs_gateway_payment_requests;
create policy cs_gateway_payment_requests_self_select on public.cs_gateway_payment_requests for select to authenticated using(user_id=(select auth.uid()));
drop policy if exists cs_gateway_payment_requests_self_insert on public.cs_gateway_payment_requests;
create policy cs_gateway_payment_requests_self_insert on public.cs_gateway_payment_requests for insert to authenticated with check(user_id=(select auth.uid()) and status='pending');
grant select,insert on public.cs_gateway_payment_requests to authenticated;
revoke update,delete on public.cs_gateway_payment_requests from anon,authenticated;

create table if not exists public.cs_gateway_payment_settings (
 id boolean primary key default true check(id),
 bkash_number text not null default '',
 nagad_number text not null default '',
 updated_at timestamptz not null default now()
);
insert into public.cs_gateway_payment_settings(id) values(true) on conflict(id) do nothing;
alter table public.cs_gateway_payment_settings enable row level security;
revoke all on public.cs_gateway_payment_settings from anon,authenticated;

alter table public.cs_platform_users
 add column if not exists free_approved boolean not null default false,
 add column if not exists suspended boolean not null default false,
 add column if not exists plan_credits_remaining bigint not null default 0;

create or replace function public.cs_platform_is_owner()
returns boolean language sql stable security definer set search_path=public,auth
as $$ select exists(select 1 from auth.users where id=auth.uid()
 and lower(email)='mdasadhabib69@gmail.com' and email_confirmed_at is not null); $$;
revoke all on function public.cs_platform_is_owner() from public;
grant execute on function public.cs_platform_is_owner() to authenticated;

create or replace function public.cs_gateway_public_billing()
returns jsonb language sql stable security definer set search_path=public,auth
as $$
 select jsonb_build_object(
 'settings',jsonb_build_object(
   'bkash_number',coalesce((select bkash_number from public.cs_gateway_payment_settings where id=true),''),
   'nagad_number',coalesce((select nagad_number from public.cs_gateway_payment_settings where id=true),'')
 ),
 'plans',jsonb_build_array(
   jsonb_build_object('id','starter','name','Starter','price_bdt',99,'credits',1000,'days',30),
   jsonb_build_object('id','pro','name','Pro','price_bdt',299,'credits',5000,'days',30),
   jsonb_build_object('id','ultra','name','Ultra','price_bdt',799,'credits',20000,'days',30)
 ));
$$;
revoke all on function public.cs_gateway_public_billing() from public;
grant execute on function public.cs_gateway_public_billing() to anon,authenticated;

create or replace function public.cs_gateway_admin_dashboard()
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_users jsonb; v_payments jsonb; v_settings jsonb;
begin
 if not public.cs_platform_is_owner() then raise exception 'Forbidden' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(u) order by u.created_at desc),'[]'::jsonb) into v_users
 from (select id,email,role,plan,plan_active,plan_expires_at,token_credits,free_approved,suspended,plan_credits_remaining,created_at
       from public.cs_platform_users) u;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'user_id',r.user_id,'email',au.email,
   'plan_id',r.plan_id,'amount_bdt',r.amount_bdt,'payment_method',r.payment_method,
   'sender_number',r.sender_number,'transaction_id',r.transaction_id,'status',r.status,'created_at',r.created_at)
   order by r.created_at desc),'[]'::jsonb) into v_payments
 from public.cs_gateway_payment_requests r join auth.users au on au.id=r.user_id;
 select jsonb_build_object('bkash_number',bkash_number,'nagad_number',nagad_number)
 into v_settings from public.cs_gateway_payment_settings where id=true;
 return jsonb_build_object('users',v_users,'payments',v_payments,'settings',coalesce(v_settings,'{}'::jsonb));
end; $$;
revoke all on function public.cs_gateway_admin_dashboard() from public;
grant execute on function public.cs_gateway_admin_dashboard() to authenticated;

create or replace function public.cs_gateway_admin_update_user(
 p_user_id uuid,p_action text,p_plan text default 'free',p_credits bigint default 100,p_days integer default 30
) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_email text;
begin
 if not public.cs_platform_is_owner() then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_action not in ('approve_free','activate_plan','suspend','unsuspend','revoke_access','grant_credits') then raise exception 'Invalid admin action'; end if;
 select lower(email) into v_email from auth.users where id=p_user_id;
 if v_email is null then raise exception 'User not found'; end if;
 if v_email='mdasadhabib69@gmail.com' then raise exception 'Owner account cannot be modified'; end if;
 insert into public.cs_platform_users(id,email) values(p_user_id,v_email)
 on conflict(id) do update set email=excluded.email,updated_at=now();
 if p_action='approve_free' then
  update public.cs_platform_users set free_approved=true,suspended=false,plan='none',plan_active=false,
   plan_expires_at=null,token_credits=greatest(0,p_credits),updated_at=now() where id=p_user_id;
 elsif p_action='activate_plan' then
  if p_plan not in ('basic','pro') then raise exception 'Invalid plan'; end if;
  update public.cs_platform_users set free_approved=true,suspended=false,plan=p_plan,plan_active=true,
   plan_expires_at=now()+make_interval(days=>greatest(1,least(p_days,365))),
   plan_credits_remaining=greatest(0,p_credits),updated_at=now() where id=p_user_id;
 elsif p_action='suspend' then
  update public.cs_platform_users set suspended=true,plan_active=false,updated_at=now() where id=p_user_id;
 elsif p_action='unsuspend' then
  update public.cs_platform_users set suspended=false,updated_at=now() where id=p_user_id;
 elsif p_action='revoke_access' then
  update public.cs_platform_users set free_approved=false,plan_active=false,plan='none',
   plan_credits_remaining=0,token_credits=0,updated_at=now() where id=p_user_id;
 elsif p_action='grant_credits' then
  update public.cs_platform_users set token_credits=token_credits+greatest(0,p_credits),
   free_approved=true,suspended=false,updated_at=now() where id=p_user_id;
 end if;
 return jsonb_build_object('ok',true,'user_id',p_user_id,'action',p_action);
end; $$;
revoke all on function public.cs_gateway_admin_update_user(uuid,text,text,bigint,integer) from public;
grant execute on function public.cs_gateway_admin_update_user(uuid,text,text,bigint,integer) to authenticated;

create or replace function public.cs_gateway_admin_review_payment(p_payment_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare r public.cs_gateway_payment_requests%rowtype; v_plan text; v_credits bigint;
begin
 if not public.cs_platform_is_owner() then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_decision not in ('approve','reject') then raise exception 'Invalid decision'; end if;
 select * into r from public.cs_gateway_payment_requests where id=p_payment_id for update;
 if not found or r.status<>'pending' then raise exception 'Payment request not pending'; end if;
 if p_decision='reject' then
  update public.cs_gateway_payment_requests set status='rejected',reviewed_at=now() where id=p_payment_id;
  return jsonb_build_object('ok',true,'status','rejected');
 end if;
 v_plan:=case when r.plan_id='starter' then 'basic' else 'pro' end;
 v_credits:=case when r.plan_id='starter' then 1000 when r.plan_id='pro' then 5000 else 20000 end;
 insert into public.cs_platform_users(id,email) select id,lower(email) from auth.users where id=r.user_id on conflict(id) do nothing;
 update public.cs_platform_users set free_approved=true,suspended=false,plan=v_plan,plan_active=true,
  plan_expires_at=now()+interval '30 days',plan_credits_remaining=v_credits,updated_at=now() where id=r.user_id;
 update public.cs_gateway_payment_requests set status='approved',reviewed_at=now() where id=p_payment_id;
 return jsonb_build_object('ok',true,'status','approved','credits',v_credits);
end; $$;
revoke all on function public.cs_gateway_admin_review_payment(uuid,text) from public;
grant execute on function public.cs_gateway_admin_review_payment(uuid,text) to authenticated;

create or replace function public.cs_gateway_admin_update_payment_settings(p_bkash text,p_nagad text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
begin
 if not public.cs_platform_is_owner() then raise exception 'Forbidden' using errcode='42501'; end if;
 update public.cs_gateway_payment_settings set bkash_number=left(coalesce(p_bkash,''),32),
  nagad_number=left(coalesce(p_nagad,''),32),updated_at=now() where id=true;
 return jsonb_build_object('ok',true);
end; $$;
revoke all on function public.cs_gateway_admin_update_payment_settings(text,text) from public;
grant execute on function public.cs_gateway_admin_update_payment_settings(text,text) to authenticated;

create or replace function public.cs_gateway_my_access()
returns jsonb language sql stable security definer set search_path=public,auth
as $$ select coalesce((select jsonb_build_object('plan',plan,'plan_active',plan_active,
 'plan_expires_at',plan_expires_at,'token_credits',token_credits,
 'plan_credits_remaining',plan_credits_remaining,'free_approved',free_approved,'suspended',suspended)
 from public.cs_platform_users where id=auth.uid()),'{}'::jsonb); $$;
revoke all on function public.cs_gateway_my_access() from public;
grant execute on function public.cs_gateway_my_access() to authenticated;

create or replace function public.cs_gateway_submit_payment(p_plan text,p_method text,p_sender text,p_transaction text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_amount integer; v_user uuid:=auth.uid(); v_email text;
begin
 if v_user is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_plan not in ('starter','pro','ultra') or p_method not in ('bkash','nagad') then raise exception 'Invalid package or payment method'; end if;
 v_amount:=case p_plan when 'starter' then 99 when 'pro' then 299 else 799 end;
 if length(coalesce(p_sender,'')) not between 10 and 16 or length(coalesce(p_transaction,'')) not between 6 and 64 then raise exception 'Sender number and transaction ID are required'; end if;
 select lower(email) into v_email from auth.users where id=v_user;
 if v_email='mdasadhabib69@gmail.com' then raise exception 'Owner does not need a paid plan'; end if;
 insert into public.cs_gateway_payment_requests(user_id,plan_id,amount_bdt,payment_method,sender_number,transaction_id)
 values(v_user,p_plan,v_amount,p_method,regexp_replace(p_sender,'[^0-9+]','','g'),upper(trim(p_transaction)));
 return jsonb_build_object('ok',true,'amount_bdt',v_amount,'status','pending');
end; $$;
revoke all on function public.cs_gateway_submit_payment(text,text,text,text) from public;
grant execute on function public.cs_gateway_submit_payment(text,text,text,text) to authenticated;

create or replace function public.cs_platform_authorize_action(p_user_id uuid,p_request_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_email text; v_confirmed timestamptz; v_profile public.cs_platform_users%rowtype;
begin
 if auth.uid() is null or auth.uid()<>p_user_id then raise exception 'Authenticated user mismatch' using errcode='42501'; end if;
 select lower(email),email_confirmed_at into v_email,v_confirmed from auth.users where id=p_user_id;
 if v_email is null then return jsonb_build_object('allowed',false,'reason','user_not_found'); end if;
 if v_email='mdasadhabib69@gmail.com' then
  if v_confirmed is null then return jsonb_build_object('allowed',false,'reason','email_unconfirmed'); end if;
  insert into public.cs_platform_users(id,email,role,plan,plan_active,plan_expires_at,free_approved,suspended)
  values(p_user_id,v_email,'owner','unlimited_free',true,null,true,false)
  on conflict(id) do update set role='owner',plan='unlimited_free',plan_active=true,
   plan_expires_at=null,free_approved=true,suspended=false,updated_at=now();
  return jsonb_build_object('allowed',true,'billing_source','owner','action',p_action);
 end if;
 insert into public.cs_platform_users(id,email) values(p_user_id,v_email)
 on conflict(id) do update set email=excluded.email,updated_at=now();
 select * into v_profile from public.cs_platform_users where id=p_user_id for update;
 if v_profile.suspended then return jsonb_build_object('allowed',false,'reason','suspended'); end if;
 if not v_profile.free_approved and not (v_profile.plan_active and v_profile.plan_expires_at>now()) and v_profile.token_credits<=0 then
  return jsonb_build_object('allowed',false,'reason','payment_required');
 end if;
 return jsonb_build_object('allowed',true,'billing_source',case when v_profile.plan_active then 'plan' else 'approved_or_credit' end,'action',p_action);
end; $$;

-- Execution and inference deduct one platform credit per successful authorization.
create or replace function public.cs_platform_resolve_execution(p_key_hash text,p_slug text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare k record; a record; v record; u public.cs_platform_users%rowtype; v_req uuid:=gen_random_uuid(); v_owner boolean:=false;
begin
 select x.*,au.email,au.email_confirmed_at into k from public.cs_gateway_api_keys x
 join auth.users au on au.id=x.user_id where x.key_hash=p_key_hash and x.revoked_at is null limit 1;
 if not found then return jsonb_build_object('error','invalid_key'); end if;
 v_owner:=lower(k.email)='mdasadhabib69@gmail.com' and k.email_confirmed_at is not null;
 select * into a from public.cs_platform_apis where slug=p_slug and visibility in ('public','unlisted') limit 1;
 if not found then return jsonb_build_object('error','api_not_found'); end if;
 select * into v from public.cs_platform_api_versions where id=a.active_version_id and status='published';
 if not found then return jsonb_build_object('error','api_not_published'); end if;
 insert into public.cs_platform_users(id,email,role,plan,plan_active,plan_expires_at,free_approved,suspended)
 values(k.user_id,lower(k.email),case when v_owner then 'owner' else 'user' end,
  case when v_owner then 'unlimited_free' else 'none' end,v_owner,null,v_owner,false)
 on conflict(id) do update set email=excluded.email,
  role=case when v_owner then 'owner' else public.cs_platform_users.role end,
  plan=case when v_owner then 'unlimited_free' else public.cs_platform_users.plan end,
  plan_active=case when v_owner then true else public.cs_platform_users.plan_active end,
  plan_expires_at=case when v_owner then null else public.cs_platform_users.plan_expires_at end,
  free_approved=case when v_owner then true else public.cs_platform_users.free_approved end,updated_at=now();
 select * into u from public.cs_platform_users where id=k.user_id for update;
 if u.suspended and not v_owner then return jsonb_build_object('error','account_suspended'); end if;
 if not v_owner then
  if u.plan_active and u.plan_expires_at>now() then
   if u.plan_credits_remaining<=0 then return jsonb_build_object('error','payment_required'); end if;
   update public.cs_platform_users set plan_credits_remaining=plan_credits_remaining-1 where id=k.user_id;
  elsif u.free_approved and u.token_credits>0 then
   update public.cs_platform_users set token_credits=token_credits-1 where id=k.user_id;
   insert into public.cs_platform_credit_ledger(user_id,amount,reason,request_id) values(k.user_id,-1,'usage_deduction',v_req);
  else return jsonb_build_object('error','payment_required'); end if;
 end if;
 return jsonb_build_object('api_id',a.id,'owner_id',a.owner_id,'slug',a.slug,'spec',v.spec_json,'version',v.version,
  'owner_email',k.email,'is_owner',v_owner,'request_id',v_req);
end; $$;

create or replace function public.cs_gateway_resolve_key(p_hash text,p_provider text)
returns table(key_id uuid,user_id uuid,secret_ciphertext text,recent_count bigint,is_owner boolean)
language plpgsql security definer set search_path=public,auth as $$
declare k record; u public.cs_platform_users%rowtype; v_owner boolean:=false; v_secret text;
begin
 select x.id,x.user_id,x.key_hash,au.email,au.email_confirmed_at into k
 from public.cs_gateway_api_keys x join auth.users au on au.id=x.user_id
 where x.key_hash=p_hash and x.revoked_at is null limit 1;
 if not found then return; end if;
 select p.secret_ciphertext into v_secret from public.cs_gateway_provider_credentials p
 where p.user_id=k.user_id and p.provider=p_provider and p.deleted_at is null
 order by p.created_at desc limit 1;
 if v_secret is null then return; end if;
 v_owner:=lower(k.email)='mdasadhabib69@gmail.com' and k.email_confirmed_at is not null;
 insert into public.cs_platform_users(id,email,role,plan,plan_active,plan_expires_at,free_approved,suspended)
 values(k.user_id,lower(k.email),case when v_owner then 'owner' else 'user' end,
  case when v_owner then 'unlimited_free' else 'none' end,v_owner,null,v_owner,false)
 on conflict(id) do update set email=excluded.email,
  role=case when v_owner then 'owner' else public.cs_platform_users.role end,
  plan=case when v_owner then 'unlimited_free' else public.cs_platform_users.plan end,
  plan_active=case when v_owner then true else public.cs_platform_users.plan_active end,
  plan_expires_at=case when v_owner then null else public.cs_platform_users.plan_expires_at end,
  free_approved=case when v_owner then true else public.cs_platform_users.free_approved end,updated_at=now();
 select * into u from public.cs_platform_users where id=k.user_id for update;
 if u.suspended and not v_owner then return; end if;
 if not v_owner then
  if u.plan_active and u.plan_expires_at>now() then
   if u.plan_credits_remaining<=0 then return; end if;
   update public.cs_platform_users set plan_credits_remaining=plan_credits_remaining-1 where id=k.user_id;
  elsif u.free_approved and u.token_credits>0 then
   update public.cs_platform_users set token_credits=token_credits-1 where id=k.user_id;
   insert into public.cs_platform_credit_ledger(user_id,amount,reason) values(k.user_id,-1,'gateway_inference');
  else return; end if;
 end if;
 return query select k.id,k.user_id,v_secret,
  (select count(*) from public.cs_gateway_request_logs l where l.user_id=k.user_id and l.created_at>now()-interval '1 minute'),v_owner;
end; $$;

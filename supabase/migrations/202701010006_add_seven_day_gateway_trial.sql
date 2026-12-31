alter table public.cs_platform_users drop constraint if exists cs_platform_users_plan_check;
alter table public.cs_platform_users add constraint cs_platform_users_plan_check
 check (plan = any (array['unlimited_free'::text,'trial'::text,'basic'::text,'pro'::text,'ultra'::text,'none'::text]));

create or replace function public.cs_platform_bootstrap_user()
returns trigger language plpgsql security definer set search_path=public,auth as $$
declare
 v_email text:=lower(coalesce(new.email,''));
 v_owner boolean:=v_email='mdasadhabib69@gmail.com' and new.email_confirmed_at is not null;
 v_trial boolean:=new.email_confirmed_at is not null;
begin
 insert into public.cs_platform_users(id,email,role,plan,plan_active,plan_expires_at,plan_credits_remaining,free_approved,suspended)
 values(new.id,v_email,case when v_owner then 'owner' else 'user' end,
  case when v_owner then 'unlimited_free' when v_trial then 'trial' else 'none' end,
  (v_owner or v_trial),case when v_trial and not v_owner then now()+interval '7 days' else null end,
  case when v_trial and not v_owner then 100 else 0 end,v_owner,false)
 on conflict(id) do update set email=excluded.email,
  role=case when v_owner then 'owner' else public.cs_platform_users.role end,
  plan=case when v_owner then 'unlimited_free'
    when excluded.plan='trial' and public.cs_platform_users.plan='none'
      and not public.cs_platform_users.free_approved
      and public.cs_platform_users.token_credits<=0
      and public.cs_platform_users.plan_credits_remaining<=0 then 'trial'
    else public.cs_platform_users.plan end,
  plan_active=case when v_owner then true
    when excluded.plan='trial' and public.cs_platform_users.plan='none'
      and not public.cs_platform_users.free_approved
      and public.cs_platform_users.token_credits<=0
      and public.cs_platform_users.plan_credits_remaining<=0 then true
    else public.cs_platform_users.plan_active end,
  plan_expires_at=case when v_owner then null
    when excluded.plan='trial' and public.cs_platform_users.plan='none'
      and not public.cs_platform_users.free_approved
      and public.cs_platform_users.token_credits<=0
      and public.cs_platform_users.plan_credits_remaining<=0 then excluded.plan_expires_at
    else public.cs_platform_users.plan_expires_at end,
  plan_credits_remaining=case when v_owner then public.cs_platform_users.plan_credits_remaining
    when excluded.plan='trial' and public.cs_platform_users.plan='none'
      and not public.cs_platform_users.free_approved
      and public.cs_platform_users.token_credits<=0
      and public.cs_platform_users.plan_credits_remaining<=0 then 100
    else public.cs_platform_users.plan_credits_remaining end,
  free_approved=case when v_owner then true else public.cs_platform_users.free_approved end,
  suspended=case when v_owner then false else public.cs_platform_users.suspended end,
  updated_at=now();
 return new;
end; $$;

update public.cs_platform_users
set plan='trial',plan_active=true,plan_expires_at=now()+interval '7 days',
    plan_credits_remaining=100,updated_at=now()
where lower(email)<>'mdasadhab69@gmail.com'
  and plan='none' and not free_approved and not suspended
  and token_credits<=0 and plan_credits_remaining<=0;

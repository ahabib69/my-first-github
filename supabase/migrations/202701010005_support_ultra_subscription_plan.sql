alter table public.cs_platform_users drop constraint if exists cs_platform_users_plan_check;
alter table public.cs_platform_users add constraint cs_platform_users_plan_check
 check (plan = any (array['unlimited_free'::text,'basic'::text,'pro'::text,'ultra'::text,'none'::text]));

-- Extend owner plan activation to Ultra and map the Ultra package to its own plan.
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
  if p_plan not in ('basic','pro','ultra') then raise exception 'Invalid plan'; end if;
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
 v_plan:=case r.plan_id when 'starter' then 'basic' when 'pro' then 'pro' else 'ultra' end;
 v_credits:=case r.plan_id when 'starter' then 1000 when 'pro' then 5000 else 20000 end;
 insert into public.cs_platform_users(id,email) select id,lower(email) from auth.users where id=r.user_id on conflict(id) do nothing;
 update public.cs_platform_users set free_approved=true,suspended=false,plan=v_plan,plan_active=true,
  plan_expires_at=now()+interval '30 days',plan_credits_remaining=v_credits,updated_at=now() where id=r.user_id;
 update public.cs_gateway_payment_requests set status='approved',reviewed_at=now() where id=p_payment_id;
 return jsonb_build_object('ok',true,'status','approved','credits',v_credits);
end; $$;
revoke all on function public.cs_gateway_admin_update_user(uuid,text,text,bigint,integer) from anon;
grant execute on function public.cs_gateway_admin_update_user(uuid,text,text,bigint,integer) to authenticated;
revoke all on function public.cs_gateway_admin_review_payment(uuid,text) from anon;
grant execute on function public.cs_gateway_admin_review_payment(uuid,text) to authenticated;

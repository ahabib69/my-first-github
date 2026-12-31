-- Approved paid/free users may use their own provider key or the owner's shared key.
-- The caller's own key takes precedence. Platform quota is deducted per inference request.
create or replace function public.cs_gateway_resolve_key(p_hash text,p_provider text)
returns table(key_id uuid,user_id uuid,secret_ciphertext text,recent_count bigint,is_owner boolean)
language plpgsql security definer set search_path=public,auth
as $$
declare k record; u public.cs_platform_users%rowtype; v_owner boolean:=false; v_secret text;
begin
 select x.id,x.user_id,x.key_hash,au.email,au.email_confirmed_at into k
 from public.cs_gateway_api_keys x join auth.users au on au.id=x.user_id
 where x.key_hash=p_hash and x.revoked_at is null limit 1;
 if not found then return; end if;
 v_owner:=lower(k.email)='mdasadhabib69@gmail.com' and k.email_confirmed_at is not null;
 select p.secret_ciphertext into v_secret
 from public.cs_gateway_provider_credentials p
 join auth.users provider_owner on provider_owner.id=p.user_id
 where p.provider=p_provider and p.deleted_at is null
   and (p.user_id=k.user_id or lower(provider_owner.email)='mdasadhabib69@gmail.com')
 order by (p.user_id=k.user_id) desc,p.created_at desc limit 1;
 if v_secret is null then return; end if;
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
end;
$$;

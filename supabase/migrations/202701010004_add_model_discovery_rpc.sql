create or replace function public.cs_gateway_list_providers(p_hash text)
returns table(provider text)
language plpgsql security definer set search_path=public,auth
as $$
declare v_user uuid; v_email text; v_owner boolean:=false; u public.cs_platform_users%rowtype;
begin
 select k.user_id,lower(au.email) into v_user,v_email
 from public.cs_gateway_api_keys k join auth.users au on au.id=k.user_id
 where k.key_hash=p_hash and k.revoked_at is null limit 1;
 if v_user is null then return; end if;
 v_owner:=v_email='mdasadhabib69@gmail.com';
 select * into u from public.cs_platform_users where id=v_user;
 if not v_owner then
   if u.id is null or u.suspended then return; end if;
   if not ((u.plan_active and u.plan_expires_at>now() and u.plan_credits_remaining>0)
       or (u.free_approved and u.token_credits>0)) then return; end if;
 end if;
 return query
 select distinct p.provider from public.cs_gateway_provider_credentials p
 join auth.users provider_owner on provider_owner.id=p.user_id
 where p.deleted_at is null and
   (p.user_id=v_user or lower(provider_owner.email)='mdasadhabib69@gmail.com')
 order by p.provider;
end;
$$;
revoke all on function public.cs_gateway_list_providers(text) from public;
grant execute on function public.cs_gateway_list_providers(text) to anon,authenticated;

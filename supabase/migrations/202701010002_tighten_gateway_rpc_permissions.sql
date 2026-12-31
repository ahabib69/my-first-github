-- Tighten RPC exposure after creating the billing/admin endpoints.
revoke all on function public.cs_gateway_admin_dashboard() from anon;
revoke all on function public.cs_gateway_admin_review_payment(uuid,text) from anon;
revoke all on function public.cs_gateway_admin_update_payment_settings(text,text) from anon;
revoke all on function public.cs_gateway_admin_update_user(uuid,text,text,bigint,integer) from anon;
revoke all on function public.cs_gateway_my_access() from anon;
revoke all on function public.cs_gateway_submit_payment(text,text,text,text) from anon;
revoke all on function public.cs_platform_is_owner() from anon,authenticated;
drop policy if exists cs_gateway_payment_settings_deny_all on public.cs_gateway_payment_settings;
create policy cs_gateway_payment_settings_deny_all on public.cs_gateway_payment_settings
 for all to anon,authenticated using(false) with check(false);

create extension if not exists pgcrypto;
create table if not exists public.profiles(id uuid primary key references auth.users(id) on delete cascade,email text,created_at timestamptz not null default now());
create table if not exists public.api_keys(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,name text not null check(length(name) between 1 and 64),prefix text not null,key_hash text not null unique,created_at timestamptz not null default now(),last_used_at timestamptz,revoked_at timestamptz);
create index if not exists api_keys_user_idx on public.api_keys(user_id);
create table if not exists public.provider_credentials(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,provider text not null check(provider in ('openrouter','groq','google','openai')),label text not null,secret_ciphertext text not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz);
create index if not exists provider_credentials_user_idx on public.provider_credentials(user_id,provider);
create table if not exists public.request_logs(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,api_key_id uuid references public.api_keys(id) on delete set null,provider text not null,endpoint text not null,status_code integer not null,latency_ms integer not null,created_at timestamptz not null default now(),error_code text);
create index if not exists request_logs_user_created_idx on public.request_logs(user_id,created_at desc);
alter table public.profiles enable row level security;
alter table public.api_keys enable row level security;
alter table public.provider_credentials enable row level security;
alter table public.request_logs enable row level security;
revoke all on public.profiles,public.api_keys,public.provider_credentials,public.request_logs from anon,authenticated;
grant select(id,email,created_at) on public.profiles to authenticated;
grant select(id,user_id,name,prefix,created_at,last_used_at,revoked_at),insert(user_id,name,prefix,key_hash),update(revoked_at) on public.api_keys to authenticated;
grant select(id,user_id,provider,label,created_at,updated_at,deleted_at),insert(user_id,provider,label,secret_ciphertext),update(secret_ciphertext,label,updated_at,deleted_at) on public.provider_credentials to authenticated;
grant select(id,user_id,api_key_id,provider,endpoint,status_code,latency_ms,created_at,error_code) on public.request_logs to authenticated;
create policy profiles_self on public.profiles for select to authenticated using(id=auth.uid());
create policy api_keys_self_select on public.api_keys for select to authenticated using(user_id=auth.uid());
create policy api_keys_self_insert on public.api_keys for insert to authenticated with check(user_id=auth.uid());
create policy api_keys_self_update on public.api_keys for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy providers_self_select on public.provider_credentials for select to authenticated using(user_id=auth.uid());
create policy providers_self_insert on public.provider_credentials for insert to authenticated with check(user_id=auth.uid());
create policy providers_self_update on public.provider_credentials for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy logs_self_select on public.request_logs for select to authenticated using(user_id=auth.uid());
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$ begin insert into public.profiles(id,email) values(new.id,new.email) on conflict(id) do update set email=excluded.email; return new; end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();
create or replace function public.gateway_health() returns boolean language sql security definer set search_path=public as $$ select to_regclass('public.api_keys') is not null and to_regclass('public.provider_credentials') is not null and to_regclass('public.request_logs') is not null $$;
grant execute on function public.gateway_health() to anon,authenticated;
create or replace function public.resolve_gateway_key(p_hash text,p_provider text)
returns table(key_id uuid,user_id uuid,secret_ciphertext text,recent_count bigint)
language sql security definer set search_path=public as $$
 select k.id,k.user_id,p.secret_ciphertext,
   (select count(*) from public.request_logs l where l.user_id=k.user_id and l.created_at>now()-interval '1 minute')
 from public.api_keys k join public.provider_credentials p on p.user_id=k.user_id
 where k.key_hash=p_hash and k.revoked_at is null and p.provider=p_provider and p.deleted_at is null
 order by p.created_at desc limit 1
$$;
revoke all on function public.resolve_gateway_key(text,text) from public;
grant execute on function public.resolve_gateway_key(text,text) to anon,authenticated;
create or replace function public.record_gateway_request(p_key_id uuid,p_user_id uuid,p_provider text,p_endpoint text,p_status integer,p_latency integer,p_error text)
returns boolean language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from public.api_keys where id=p_key_id and user_id=p_user_id and revoked_at is null) then return false; end if;
 insert into public.request_logs(user_id,api_key_id,provider,endpoint,status_code,latency_ms,error_code)
 values(p_user_id,p_key_id,p_provider,left(p_endpoint,180),p_status,greatest(0,least(p_latency,120000)),left(p_error,80));
 update public.api_keys set last_used_at=now() where id=p_key_id;
 return true;
end; $$;
revoke all on function public.record_gateway_request(uuid,uuid,text,text,integer,integer,text) from public;
grant execute on function public.record_gateway_request(uuid,uuid,text,text,integer,integer,text) to anon,authenticated;

create or replace function public.get_provider_credential_for_test(p_id uuid)
returns table(provider text,secret_ciphertext text)
language sql security definer set search_path=public as $$
 select p.provider,p.secret_ciphertext from public.provider_credentials p
 where p.id=p_id and p.user_id=auth.uid() and p.deleted_at is null limit 1
$$;
revoke all on function public.get_provider_credential_for_test(uuid) from public;
grant execute on function public.get_provider_credential_for_test(uuid) to authenticated;

-- Jalankan di proyek Supabase BARU. Tidak ada perintah DROP.
begin;
create table profiles(id uuid primary key references auth.users on delete cascade, full_name text, avatar_path text,
 is_admin boolean not null default false, is_disabled boolean not null default false,
 alias_quota int not null default 3, created_at timestamptz not null default now());
create table user_settings(user_id uuid primary key references profiles on delete cascade, signature text, updated_at timestamptz default now());
create table admin_settings(id int primary key default 1 check(id=1), domain text, domain_verified boolean not null default false,
 inbound_enabled boolean not null default false, outbound_enabled boolean not null default false,
 max_attachment_bytes int not null default 10485760, send_limit_hour int not null default 20, updated_at timestamptz default now());
insert into admin_settings(id) values(1);
create table email_aliases(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles on delete cascade,
 local_part text not null unique check(local_part ~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$'),
 display_name text, deleted_at timestamptz, created_at timestamptz not null default now());
create table emails(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles on delete cascade,
 alias_id uuid references email_aliases, direction text not null check(direction in('in','out')),
 folder text not null default 'inbox' check(folder in('inbox','sent','spam','trash','archive')),
 from_address text not null, from_name text, subject text, body_text text, body_html text,
 message_id text, provider_id text, status text not null check(status in('received','sending','sent','failed')),
 is_read boolean not null default false, is_starred boolean not null default false,
 created_at timestamptz not null default now(), unique(user_id,direction,provider_id));
create table email_recipients(id uuid primary key default gen_random_uuid(), email_id uuid not null references emails on delete cascade,
 kind text not null check(kind in('to','cc','bcc')), address text not null, created_at timestamptz default now());
create table attachments(id uuid primary key default gen_random_uuid(), email_id uuid not null references emails on delete cascade,
 filename text not null, mime text, size int, storage_path text not null unique, created_at timestamptz default now());
create table drafts(id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references profiles on delete cascade,
 alias_id uuid references email_aliases, to_list text, cc_list text, bcc_list text, subject text, body text,
 created_at timestamptz default now(), updated_at timestamptz default now());
create table email_events(id uuid primary key default gen_random_uuid(), user_id uuid references profiles on delete set null,
 email_id uuid references emails on delete set null, event text not null, detail text, created_at timestamptz default now());
create index on emails(user_id,folder,created_at desc);
create index on emails(user_id,direction,created_at);
create index on email_recipients(email_id);
create index on attachments(email_id);
create index on email_aliases(user_id);
create index on drafts(user_id);

create function is_active() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where id=auth.uid() and not is_disabled) $$;
create function is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where id=auth.uid() and is_admin and not is_disabled) $$;

create function on_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into profiles(id) values(new.id); insert into user_settings(user_id) values(new.id); return new; end $$;
create trigger kirana_new_user after insert on auth.users for each row execute function on_new_user();
insert into profiles(id) select id from auth.users;
insert into user_settings(user_id) select id from profiles;

create function check_alias() returns trigger language plpgsql security definer set search_path=public as $$
declare q int;
begin
 select alias_quota into q from profiles where id=new.user_id for update;
 if (select count(*) from email_aliases where user_id=new.user_id and deleted_at is null)>=q then raise exception 'Kuota alias penuh'; end if;
 if new.local_part in('admin','postmaster','abuse','security','root') and not is_admin() then raise exception 'Nama ini khusus admin'; end if;
 return new;
end $$;
create trigger alias_rules before insert on email_aliases for each row execute function check_alias();
-- Alias yang dihapus tetap terkunci agar tidak diambil orang lain.
create function alias_available(name text) returns boolean language sql stable security definer set search_path=public as
$$ select not exists(select 1 from email_aliases where local_part=lower(name)) $$;

do $$ declare t text; begin
 foreach t in array array['profiles','user_settings','admin_settings','email_aliases','emails','email_recipients','attachments','drafts','email_events'] loop
  execute format('alter table %I enable row level security',t);
  execute format('revoke all on %I from anon, authenticated',t);
  execute format('grant select on %I to authenticated',t);
  execute format('grant all on %I to service_role',t);
 end loop;
end $$;
grant update(full_name,avatar_path) on profiles to authenticated;
grant update(signature) on user_settings to authenticated;
grant update(domain,domain_verified,inbound_enabled,outbound_enabled,max_attachment_bytes,send_limit_hour) on admin_settings to authenticated;
grant insert(user_id,local_part,display_name), update(display_name,deleted_at) on email_aliases to authenticated;
grant update(folder,is_read,is_starred), delete on emails to authenticated;
grant insert,update,delete on drafts to authenticated;

create policy p_read on profiles for select using(id=auth.uid() or is_admin());
create policy p_upd on profiles for update using(id=auth.uid() and is_active());
create policy s_own on user_settings for all using(user_id=auth.uid() and is_active());
create policy a_read on admin_settings for select using(is_active());
create policy a_upd on admin_settings for update using(is_admin());
create policy al_own on email_aliases for all using(user_id=auth.uid() and is_active());
create policy e_own on emails for all using(user_id=auth.uid() and is_active());
create policy r_own on email_recipients for select using(exists(select 1 from emails e where e.id=email_id));
create policy at_own on attachments for select using(exists(select 1 from emails e where e.id=email_id));
create policy d_own on drafts for all using(user_id=auth.uid() and is_active())
 with check(user_id=auth.uid() and (alias_id is null or exists(select 1 from email_aliases a where a.id=alias_id)));
create policy ev_admin on email_events for select using(is_admin());

insert into storage.buckets(id,name,public) values('kirana-attachments','kirana-attachments',false);
create policy kirana_att_read on storage.objects for select to authenticated
 using(bucket_id='kirana-attachments' and (storage.foldername(name))[1]=auth.uid()::text and public.is_active());
commit;

-- Linked Gmail grants reuse the mailbox email keys already used by mail, rules and sync.
-- A primary campus row leaves the link columns null.
alter table users add column if not exists mailbox_owner text references users(email) on delete restrict;
alter table users add column if not exists mailbox_id uuid unique;
alter table users add column if not exists google_subject text unique;
alter table users add column if not exists mailbox_removing boolean not null default false;
create index if not exists users_mailbox_owner_idx on users (mailbox_owner) where mailbox_owner is not null;

create or replace function save_linked_mailbox(
  p_owner text, p_email text, p_subject text, p_refresh text, p_name text
) returns uuid
language plpgsql set search_path = ''
as $$
declare
  linked_id uuid;
begin
  perform 1 from public.users
    where email = p_owner and mailbox_owner is null and not mailbox_removing
    for update;
  if not found or p_owner = p_email then
    return null;
  end if;

  insert into public.users (email, mailbox_owner, mailbox_id, google_subject, refresh_token, name, access_revoked)
    values (p_email, p_owner, gen_random_uuid(), p_subject, p_refresh, p_name, false)
  on conflict (email) do update
    set refresh_token = excluded.refresh_token, name = excluded.name, access_revoked = false
    where users.mailbox_owner = p_owner and users.google_subject = p_subject and not users.mailbox_removing
  returning mailbox_id into linked_id;
  return linked_id;
end;
$$;
revoke execute on function save_linked_mailbox(text, text, text, text, text) from public, anon, authenticated;
grant execute on function save_linked_mailbox(text, text, text, text, text) to service_role;

-- Stop new mailbox links and sync before the selected grant is removed. Retrying removal is safe.
create or replace function begin_mailbox_removal(p_owner text, p_email text, p_mailbox uuid)
returns boolean
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.users
    where email = p_email and (
      (p_mailbox is null and email = p_owner and mailbox_owner is null)
      or (mailbox_id = p_mailbox and mailbox_owner = p_owner)
    ) for update;
  if not found or exists (select 1 from public.users where mailbox_owner = p_email) then
    return false;
  end if;
  update public.users set mailbox_removing = true where email = p_email;
  return true;
end;
$$;
revoke execute on function begin_mailbox_removal(text, text, uuid) from public, anon, authenticated;
grant execute on function begin_mailbox_removal(text, text, uuid) to service_role;

-- An installed device can subscribe to more than one mailbox of the same owner.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'push_subscriptions'::regclass and contype = 'p' and array_length(conkey, 1) = 1
  ) then
    alter table push_subscriptions drop constraint push_subscriptions_pkey;
    alter table push_subscriptions add constraint push_subscriptions_pkey primary key (endpoint, user_email);
  end if;
end $$;

create or replace function subscribe_mailbox_push(
  p_owner text, p_email text, p_endpoint text, p_p256dh text, p_auth text
) returns boolean
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.users
    where email = p_email and coalesce(mailbox_owner, email) = p_owner and not mailbox_removing
    for update;
  if not found then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_endpoint, 0));
  if exists (
    select 1 from public.push_subscriptions s join public.users u on u.email = s.user_email
    where s.endpoint = p_endpoint and coalesce(u.mailbox_owner, u.email) <> p_owner
  ) then
    return false;
  end if;
  insert into public.push_subscriptions (endpoint, user_email, p256dh, auth)
    values (p_endpoint, p_email, p_p256dh, p_auth)
  on conflict (endpoint, user_email) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  return true;
end;
$$;
revoke execute on function subscribe_mailbox_push(text, text, text, text, text) from public, anon, authenticated;
grant execute on function subscribe_mailbox_push(text, text, text, text, text) to service_role;

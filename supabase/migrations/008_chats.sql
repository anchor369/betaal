-- 008: Ask Betaal conversations shared by every screen and Betaal of a home.
-- Safe to re-run. Sized for the free tier: a home keeps its newest 50 conversations,
-- each keeps its newest 200 messages, and one message is at most 8 KB of JSON.

create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references public.homes (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 80),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chats_home on public.chats (home_id, updated_at desc);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats (id) on delete cascade,
  home_id uuid not null references public.homes (id) on delete cascade,
  role text not null check (role in ('user', 'betaal')),
  body jsonb not null default '{}'::jsonb check (octet_length(body::text) <= 8000),
  device_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_chat on public.chat_messages (chat_id, created_at);
create index if not exists chat_messages_home on public.chat_messages (home_id);

grant select, insert, update, delete on public.chats, public.chat_messages to authenticated;

alter table public.chats enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists chats_member_all on public.chats;
create policy chats_member_all on public.chats for all to authenticated
  using (public.is_member(home_id)) with check (public.is_member(home_id));

-- A message must belong to a conversation of the same home.
drop policy if exists chat_messages_member_all on public.chat_messages;
create policy chat_messages_member_all on public.chat_messages for all to authenticated
  using (public.is_member(home_id))
  with check (
    public.is_member(home_id)
    and exists (select 1 from public.chats c where c.id = chat_id and c.home_id = chat_messages.home_id)
  );

-- New message: bump the conversation and trim it to its newest 200 messages.
create or replace function public.chat_message_added()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.chats set updated_at = now() where id = new.chat_id;
  delete from public.chat_messages m
  where m.chat_id = new.chat_id
    and m.id in (
      select id from public.chat_messages
      where chat_id = new.chat_id
      order by created_at desc, id desc
      offset 200
    );
  return null;
end;
$$;
drop trigger if exists chat_message_added on public.chat_messages;
create trigger chat_message_added after insert on public.chat_messages
  for each row execute function public.chat_message_added();

-- New conversation: keep the home's newest 50.
create or replace function public.chat_added()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.chats c
  where c.home_id = new.home_id
    and c.id in (
      select id from public.chats
      where home_id = new.home_id
      order by updated_at desc, created_at desc
      offset 50
    );
  return null;
end;
$$;
drop trigger if exists chat_added on public.chats;
create trigger chat_added after insert on public.chats
  for each row execute function public.chat_added();

do $$
begin
  begin alter publication supabase_realtime add table public.chats; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.chat_messages; exception when duplicate_object then null; end;
end $$;

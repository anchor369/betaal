-- 009: 008 created the chat tables but did not grant them to the app's role, so every request
-- failed with "permission denied for table chats". RLS (is_member) still decides which rows.
-- Safe to re-run.
grant select, insert, update, delete on public.chats, public.chat_messages to authenticated;

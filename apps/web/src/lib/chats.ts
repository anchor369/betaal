import { supabase } from './supabase';

/** Ask Betaal conversations, shared by every screen and Betaal of a home (migration 008). */
export interface ChatRow {
  id: string;
  home_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMsgRow {
  id: string;
  chat_id: string;
  home_id: string;
  role: 'user' | 'betaal';
  body: Record<string, unknown>;
  device_id: string | null;
  created_at: string;
}

export const MAX_CHATS = 50;
export const MAX_MESSAGES = 200;

export async function listChats(homeId: string): Promise<ChatRow[]> {
  const { data, error } = await supabase().from('chats').select('*').eq('home_id', homeId).order('updated_at', { ascending: false }).limit(MAX_CHATS);
  if (error) throw new Error(error.message);
  return (data ?? []) as ChatRow[];
}

export async function createChat(homeId: string, id: string, title: string): Promise<void> {
  const { error } = await supabase().from('chats').insert({ id, home_id: homeId, title: title.slice(0, 80) });
  if (error) throw new Error(error.message);
}

export async function deleteChat(id: string): Promise<void> {
  const { error } = await supabase().from('chats').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function listChatMessages(chatId: string): Promise<ChatMsgRow[]> {
  const { data, error } = await supabase().from('chat_messages').select('*').eq('chat_id', chatId).order('created_at', { ascending: true }).limit(MAX_MESSAGES);
  if (error) throw new Error(error.message);
  return (data ?? []) as ChatMsgRow[];
}

export async function addChatMessage(row: Omit<ChatMsgRow, 'created_at'> & { created_at?: string }): Promise<void> {
  const { error } = await supabase().from('chat_messages').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

export async function patchChatMessage(id: string, body: Record<string, unknown>): Promise<void> {
  const { error } = await supabase().from('chat_messages').update({ body }).eq('id', id);
  if (error) throw new Error(error.message);
}

/** A short title from the first thing asked. */
export function chatTitle(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

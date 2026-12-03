import { supabase } from './supabase';

/**
 * One-off commands from a dashboard to a Betaal phone over Realtime Broadcast (`cmd:<homeId>`).
 * Used for "teach this sound on the Kitchen Betaal" from the chat. Nothing is stored; if the
 * phone is closed the command is simply missed (the chat says so).
 */
export interface TeachCommand {
  type: 'teach';
  deviceId: string;
  name: string;
}

export async function sendCommand(homeId: string, cmd: TeachCommand): Promise<void> {
  const ch = supabase().channel(`cmd:${homeId}`, { config: { broadcast: { self: false, ack: true } } });
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), 8_000);
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        window.clearTimeout(timer);
        resolve();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        window.clearTimeout(timer);
        reject(new Error(status));
      }
    });
  });
  try {
    await ch.send({ type: 'broadcast', event: cmd.type, payload: cmd });
  } finally {
    void supabase().removeChannel(ch);
  }
}

export function listenCommands(homeId: string, onTeach: (c: TeachCommand) => void): () => void {
  const ch = supabase()
    .channel(`cmd:${homeId}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'teach' }, ({ payload }) => {
      const c = payload as TeachCommand;
      if (c && c.type === 'teach' && typeof c.deviceId === 'string' && typeof c.name === 'string') onTeach({ ...c, name: c.name.slice(0, 40) });
    })
    .subscribe();
  return () => void supabase().removeChannel(ch);
}

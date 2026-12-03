import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeRule, finalizeCompiled, type Rule } from '@betaal/core';
import { useDuration, useI18n, VOICE, type Key } from '../i18n';
import { listAlertsBetween, listEventsBetween, saveRule, watchTable, type FullEventRow } from '../lib/data';
import { composerText } from '../rules/composerText';
import { Button, haptic, Icon, MiniGhost, useToast } from '../ui';
import { useHome, type HomeData } from './HomeData';
import { Shell } from './Shell';
import { describeAction, parseAction, runAction, type ChatAction } from './chatActions';
import { isOnline } from '../lib/home';
import { addChatMessage, chatTitle, createChat, deleteChat, listChatMessages, listChats, patchChatMessage, type ChatMsgRow, type ChatRow } from '../lib/chats';
import { minutesIn, periodRange, rupees, runsOf, type Period } from './stats';
import { useDictation } from './useDictation';

interface Msg {
  id: string;
  role: 'user' | 'betaal';
  text: string;
  at: number;
  kind?: 'rule' | 'answer' | 'clarify' | 'chat' | 'error' | 'action';
  rule?: Rule;
  action?: ChatAction;
  done?: boolean;
  saved?: boolean;
  options?: { id: string; name: string }[];
  /** For a clarify about an action: the candidate waiting for the tapped option. */
  pending?: Record<string, unknown>;
  field?: 'soundId' | 'deviceId';
  big?: string;
}

const MAX_CHARS = 300;
const curKey = (homeId: string | null) => `betaal.chat.cur.v2.${homeId ?? 'none'}`;
const cacheKey = (chatId: string) => `betaal.chat.msgs.v2.${chatId}`;

function readCache(chatId: string | null): Msg[] {
  if (!chatId) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(cacheKey(chatId)) ?? '[]') as Msg[];
    return Array.isArray(raw) ? raw.slice(-60) : [];
  } catch {
    return [];
  }
}
function writeCache(chatId: string, msgs: Msg[]): void {
  try {
    localStorage.setItem(cacheKey(chatId), JSON.stringify(msgs.slice(-60)));
  } catch {
    /* storage full: the server copy is the real one */
  }
}

function toMsg(r: ChatMsgRow): Msg {
  const b = r.body as Partial<Msg>;
  return { ...b, id: r.id, role: r.role, text: typeof b.text === 'string' ? b.text : '', at: Date.parse(r.created_at) };
}
function bodyOf(m: Msg): Record<string, unknown> {
  const { id: _i, role: _r, at: _a, ...body } = m;
  return body as Record<string, unknown>;
}

/**
 * The home's conversations, live on every screen and Betaal (migration 008). Falls back to
 * this device only (localStorage) if the tables are missing or the network is down.
 */
function useChats(homeId: string | null, deviceId: string | null) {
  const [chats, setChats] = useState<ChatRow[]>([]);
  const [chatId, setChatIdState] = useState<string | null>(() => (homeId ? localStorage.getItem(curKey(homeId)) : null));
  const [msgs, setMsgs] = useState<Msg[]>(() => readCache(chatId));
  const [cloud, setCloudState] = useState(true);
  const [cloudErr, setCloudErr] = useState('');
  const setCloud = useCallback((ok: boolean, err?: unknown) => {
    setCloudState(ok);
    setCloudErr(ok ? '' : err instanceof Error ? err.message : String(err ?? ''));
  }, []);
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const idRef = useRef(chatId);
  idRef.current = chatId;
  const created = useRef(new Map<string, Promise<void>>());

  const setChatId = useCallback(
    (id: string | null) => {
      idRef.current = id;
      setChatIdState(id);
      if (!homeId) return;
      if (id) localStorage.setItem(curKey(homeId), id);
      else localStorage.removeItem(curKey(homeId));
    },
    [homeId],
  );

  const reloadChats = useCallback(async () => {
    if (!homeId) return [];
    try {
      const list = await listChats(homeId);
      setChats(list);
      setCloud(true);
      return list;
    } catch (e) {
      setCloud(false, e);
      return null;
    }
  }, [homeId, setCloud]);

  const open = useCallback(
    async (id: string | null) => {
      setChatId(id);
      setMsgs(readCache(id));
      if (!id) return;
      try {
        const rows = await listChatMessages(id);
        if (idRef.current === id) setMsgs(rows.map(toMsg));
      } catch {
        /* keep the cached copy */
      }
    },
    [setChatId],
  );

  // First load: reopen this device's last conversation, else the home's newest.
  useEffect(() => {
    if (!homeId) return;
    let stop = false;
    void reloadChats().then((list) => {
      if (stop || !list) return;
      const cur = idRef.current;
      if (cur && list.some((c) => c.id === cur)) void open(cur);
      else if (cur && created.current.has(cur)) return;
      else void open(list[0]?.id ?? null);
    });
    return () => {
      stop = true;
    };
  }, [homeId, reloadChats, open]);

  // Live: messages from other screens, new or deleted conversations.
  useEffect(() => {
    if (!homeId) return;
    const offs = [
      watchTable<ChatMsgRow>(homeId, 'chat_messages', (c) => {
        const row = c.row;
        if (row && row.chat_id === idRef.current) {
          const m = toMsg(row);
          setMsgs((p) => {
            const i = p.findIndex((x) => x.id === m.id);
            if (i >= 0) return p.map((x) => (x.id === m.id ? { ...m, at: x.at } : x));
            return [...p, m].sort((a, b) => a.at - b.at);
          });
        }
        if (c.type === 'INSERT') void reloadChats();
      }),
      watchTable<ChatRow>(homeId, 'chats', () => {
        void reloadChats().then((list) => {
          const cur = idRef.current;
          if (list && cur && !list.some((x) => x.id === cur) && !created.current.has(cur)) void open(null);
        });
      }),
    ];
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      void reloadChats();
      if (idRef.current) void open(idRef.current);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      offs.forEach((o) => o());
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [homeId, reloadChats, open]);

  useEffect(() => {
    if (chatId) writeCache(chatId, msgs);
  }, [chatId, msgs]);

  /** Add a message; the first one starts a new conversation titled after it. */
  const push = useCallback(
    (m: Omit<Msg, 'id' | 'at'>) => {
      if (!homeId) return;
      const msg: Msg = { ...m, id: crypto.randomUUID(), at: Date.now() };
      let id = idRef.current;
      if (!id) {
        id = crypto.randomUUID();
        const title = chatTitle(m.text);
        const p = createChat(homeId, id, title).then(() => void reloadChats());
        created.current.set(id, p);
        setChats((c) => [{ id: id!, home_id: homeId, title, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }, ...c]);
        setChatId(id);
      }
      setMsgs((p) => [...p, msg]);
      const chat = id;
      void (created.current.get(chat) ?? Promise.resolve())
        .then(() => addChatMessage({ id: msg.id, chat_id: chat, home_id: homeId, role: msg.role, body: bodyOf(msg), device_id: deviceId, created_at: new Date(msg.at).toISOString() }))
        .then(() => setCloud(true))
        .catch((e) => setCloud(false, e));
    },
    [homeId, deviceId, reloadChats, setChatId, setCloud],
  );

  /** Change a message everywhere (rule saved, action done or cancelled). */
  const patch = useCallback((id: string, change: Partial<Msg>) => {
    const cur = msgsRef.current.find((x) => x.id === id);
    if (!cur) return;
    const next = { ...cur, ...change };
    setMsgs((p) => p.map((x) => (x.id === id ? next : x)));
    void patchChatMessage(id, bodyOf(next)).catch((e) => setCloud(false, e));
  }, [setCloud]);

  const remove = useCallback(
    async (id: string) => {
      setChats((c) => c.filter((x) => x.id !== id));
      localStorage.removeItem(cacheKey(id));
      if (idRef.current === id) void open(null);
      try {
        await deleteChat(id);
      } catch {
        void reloadChats();
      }
    },
    [open, reloadChats],
  );

  return { chats, chatId, msgs, cloud, cloudErr, open, push, patch, remove };
}

type T = (k: Key, v?: Record<string, string | number>) => string;

/**
 * Answers to questions, counted from the home's own history. Gemini only says WHAT was asked
 * (topic, item, period); every number here comes from events and alerts.
 */
async function answer(h: HomeData, t: T, dur: (ms: number) => string, topic: string, itemId: string | undefined, period: Period): Promise<{ text: string; big?: string }> {
  const homeId = h.homeId!;
  const now = Date.now();
  const { from, to } = periodRange(period, now);
  const when = t(`per_${period}` as Key);
  const sound = h.sounds.find((s) => s.id === itemId);
  const machine = h.machines.find((m) => m.id === itemId);
  const tariff = h.home?.tariff_per_kwh ?? 7;
  if (topic === 'betaals') {
    const list = h.sensors.map((d) => {
      const on = isOnline(d.last_seen, now);
      return `${d.name} (${on ? t('ansListening') : t('ansAsleep')})`;
    });
    const online = h.sensors.filter((d) => isOnline(d.last_seen, now)).length;
    const brain = h.devices.find((d) => d.id === h.home?.brain_device)?.name;
    if (list.length === 0) return { text: t('noBetaalsYet') };
    return { text: `${t('ansBetaals', { n: list.length, online, list: list.join(', ') })}${brain ? ` ${t('ansBrain', { name: brain })}` : ''}`, big: `${online}/${list.length}` };
  }

  const events: FullEventRow[] = period === 'today' ? h.today : await listEventsBetween(homeId, from, to);

  if (topic === 'last_heard') {
    const pool = sound ? await listEventsBetween(homeId, now - 30 * 86_400_000, now + 60_000) : events;
    const last = [...pool].reverse().find((e) => e.type === 'sound' && (!sound || e.ref_id === sound.id));
    if (!last) return { text: t('ansNeverHeard', { name: sound?.name ?? t('anything') }) };
    const d = new Date(last.ts);
    const where = h.devices.find((x) => x.id === last.device_id)?.name ?? '';
    return { text: t('ansLastHeard', { name: h.names[last.ref_id] ?? '?', time: d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }), where }), big: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
  }

  if (topic === 'times_heard') {
    const heard = events.filter((e) => e.type === 'sound' && (!sound || e.ref_id === sound.id));
    if (sound) return { text: t('ansTimesHeard', { name: sound.name, n: heard.length, when }), big: `${heard.length}×` };
    const by = new Map<string, number>();
    for (const e of heard) by.set(e.ref_id, (by.get(e.ref_id) ?? 0) + 1);
    const list = [...by].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, n]) => `${h.names[id] ?? '?'} ${n}×`).join(', ');
    return { text: heard.length ? t('ansAllHeard', { n: heard.length, when, list }) : t('ansNothingHeard', { when }), big: `${heard.length}` };
  }

  const runs = runsOf(events, now);
  if (topic === 'run_time') {
    if (machine) {
      const min = minutesIn(runs, from, to, machine.id);
      return { text: t('ansRunTime', { name: machine.name, d: dur(min * 60_000), when }), big: dur(min * 60_000) };
    }
    const parts = h.machines.map((m) => `${m.name} ${dur(minutesIn(runs, from, to, m.id) * 60_000)}`);
    return { text: parts.length ? t('ansRunAll', { when, list: parts.join(', ') }) : t('ansNoMachines') };
  }

  if (topic === 'cost') {
    const list = machine ? [machine] : h.machines;
    if (list.length === 0) return { text: t('ansNoMachines') };
    const missing = list.filter((m) => !m.rated_watts).map((m) => m.name);
    const total = list.reduce((s, m) => s + rupees(minutesIn(runs, from, to, m.id), m.rated_watts, tariff), 0);
    const text = machine ? t('ansCostOne', { name: machine.name, r: total.toFixed(0), when }) : t('ansCostAll', { r: total.toFixed(0), when });
    return { text: missing.length ? `${text} ${t('ansCostMissing', { list: missing.join(', ') })}` : text, big: `₹${total.toFixed(0)}` };
  }

  if (topic === 'alerts') {
    const alerts = await listAlertsBetween(homeId, from, to);
    return { text: t('ansAlerts', { n: alerts.length, when }), big: `${alerts.length}` };
  }

  // summary
  const heard = events.filter((e) => e.type === 'sound').length;
  const runMin = minutesIn(runs, from, to);
  const cost = h.machines.reduce((s, m) => s + rupees(minutesIn(runs, from, to, m.id), m.rated_watts, tariff), 0);
  const alerts = await listAlertsBetween(homeId, from, to);
  return { text: t('ansSummary', { when, heard, run: dur(runMin * 60_000), r: cost.toFixed(0), alerts: alerts.length }) };
}

/**
 * The chat itself: messages + composer in a column that fills its parent.
 * Used by the Ask page, the floating chat bubble and the Betaal phone's Ask tab. Conversations
 * are shared by the whole home and stay live everywhere.
 */
export function ChatPanel({ compact = false }: { compact?: boolean }) {
  const { t, lang } = useI18n();
  const dur = useDuration();
  const { toast } = useToast();
  const h = useHome();
  const cs = composerText[lang];
  const { chats, chatId, msgs, cloud, cloudErr, open, push, patch, remove } = useChats(h.homeId, h.myDeviceId);
  const [showList, setShowList] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dict = useDictation(VOICE[lang], (s) => setText(s.slice(0, MAX_CHARS)));

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [msgs]);

  const items = useMemo(
    () => ({ sounds: h.sounds.slice(0, 20).map((s) => ({ id: s.id, name: s.name })), machines: h.machines.slice(0, 20).map((m) => ({ id: m.id, name: m.name })) }),
    [h.sounds, h.machines],
  );

  const suggestions = useMemo(() => {
    const s = h.sounds[0]?.name;
    const m = h.machines[0]?.name;
    const out: string[] = [];
    if (s) out.push(t('sugHowMany', { name: s }));
    if (s) out.push(cs.exampleSound.replace('{sound}', s));
    if (m) out.push(t('sugCost', { name: m }));
    if (m) out.push(cs.exampleDone.replace('{machine}', m));
    out.push(t('sugSummary'));
    out.push(t('sugSmoke'));
    out.push(t('sugQuiet'));
    if (s) out.push(t('sugVibe', { name: s }));
    out.push(t('sugBetaals'));
    return out.slice(0, 7);
  }, [h.sounds, h.machines, t, cs]);

  /** Turn a checked candidate into a confirm card, or ask for the one missing thing. */
  const showAction = (c: Record<string, unknown>) => {
    const said = typeof c.said === 'string' ? c.said : '';
    const a = parseAction(c, h, t, said);
    if ('ask' in a) push({ role: 'betaal', kind: 'clarify', text: a.ask, options: a.options, pending: a.field ? c : undefined, field: a.field });
    else push({ role: 'betaal', kind: 'action', action: a, text: describeAction(a, h, t, lang) });
  };

  /** A tapped choice: finish the waiting action here (no second trip to Gemini), else ask Gemini. */
  const pickOption = (m: Msg, o: { id: string; name: string }) => {
    if (busy) return;
    if (m.pending && m.field) {
      haptic();
      patch(m.id, { pending: undefined, field: undefined, options: [] });
      push({ role: 'user', text: o.name });
      showAction({ ...m.pending, [m.field]: o.id });
      return;
    }
    void send(o.name);
  };

  const send = async (raw: string) => {
    const said = raw.trim().slice(0, MAX_CHARS);
    if (!said || busy || !h.homeId) return;
    haptic();
    setText('');
    const history = msgs.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text.slice(0, MAX_CHARS) }));
    push({ role: 'user', text: said });
    setBusy(true);
    try {
      const ctl = new AbortController();
      const timer = window.setTimeout(() => ctl.abort(), 26_000);
      let body: Record<string, unknown> = {};
      let ok = false;
      try {
        const res = await fetch('/api/compile-rule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'chat', text: said, lang, history, ...items, betaals: h.sensors.slice(0, 20).map((d) => ({ id: d.id, name: d.name })) }),
          signal: ctl.signal,
        });
        body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        ok = res.ok && body.ok === true;
      } finally {
        window.clearTimeout(timer);
      }
      if (!ok) throw new Error(typeof body.error === 'string' ? body.error : 'error');
      const c = (body.candidate ?? {}) as Record<string, unknown>;
      const intent = typeof c.intent === 'string' ? c.intent : typeof c.kind === 'string' ? 'rule' : typeof c.clarify === 'string' ? 'clarify' : 'chat';

      if (intent === 'rule') {
        const { clarify: _c, ...cand } = c;
        const r = finalizeCompiled(cand, items, crypto.randomUUID(), lang);
        if (r.ok) push({ role: 'betaal', kind: 'rule', rule: r.rule, text: describeRule(r.rule, h.names, lang) });
        else push({ role: 'betaal', kind: 'clarify', text: r.question, options: [...items.sounds, ...items.machines].slice(0, 4) });
      } else if (intent === 'action') {
        showAction({ ...c, said });
      } else if (intent === 'question') {
        const topic = typeof c.topic === 'string' ? c.topic : 'summary';
        const item = typeof c.itemId === 'string' && h.names[c.itemId] ? c.itemId : undefined;
        const period = (['today', 'yesterday', 'week', 'month'] as const).find((p) => p === c.period) ?? 'today';
        const a = await answer(h, t, dur, topic, item, period);
        push({ role: 'betaal', kind: 'answer', text: a.text, big: a.big });
      } else if (intent === 'clarify') {
        const ids = Array.isArray(c.options) ? (c.options as unknown[]).filter((x): x is string => typeof x === 'string' && !!h.names[x]) : [];
        push({ role: 'betaal', kind: 'clarify', text: String(c.clarify ?? t('chatRephrase')), options: ids.slice(0, 4).map((id) => ({ id, name: h.names[id]! })) });
      } else {
        push({ role: 'betaal', kind: 'chat', text: typeof c.reply === 'string' && c.reply.trim() ? c.reply.trim().slice(0, 400) : t('chatRephrase') });
      }
    } catch (e) {
      const code = (e as Error).name === 'AbortError' ? 'timeout' : (e as Error).message;
      push({ role: 'betaal', kind: 'error', text: code === 'rate_limited' ? t('chatSlowDown') : code === 'timeout' ? cs.errTimeout : code === 'server_not_configured' ? cs.errServer : code === 'Failed to fetch' ? cs.errNetwork : cs.errTryAgain });
    }
    setBusy(false);
    inputRef.current?.focus();
  };

  const doAction = async (m: Msg) => {
    if (!m.action) return;
    try {
      const said = await runAction(m.action, h, t, lang);
      patch(m.id, { done: true });
      push({ role: 'betaal', kind: 'chat', text: said });
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
  };

  const saveMsgRule = async (m: Msg) => {
    if (!m.rule || !h.homeId) return;
    try {
      await saveRule(h.homeId, { ...m.rule, name: describeRule(m.rule, h.names, 'en') });
      patch(m.id, { saved: true });
      toast(t('ruleSavedToast'));
      void h.reload('rules');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-wall px-1 pb-2">
        <button
          type="button"
          onClick={() => {
            haptic();
            setShowList((v) => !v);
            setConfirmDel(null);
          }}
          aria-expanded={showList}
          className="press flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl px-3 text-left text-lg font-bold hover:bg-card"
        >
          <Icon name="history" size={22} />
          <span className="truncate">{showList ? t('chatList') : (chats.find((c) => c.id === chatId)?.title || t('chatNew'))}</span>
          <span className={`shrink-0 transition-transform ${showList ? 'rotate-90' : ''}`}>
            <Icon name="chevron" size={18} />
          </span>
        </button>
        <Button
          size="sm"
          variant="moon"
          className="shrink-0 whitespace-nowrap"
          icon={<Icon name="plus" size={18} />}
          onClick={() => {
            void open(null);
            setShowList(false);
            inputRef.current?.focus();
          }}
        >
          {t('chatNew')}
        </Button>
      </div>
      {!cloud && (
        <p className="shrink-0 px-2 pt-2 text-sm text-haze">
          {/chats|chat_messages|PGRST20|does not exist|schema cache/i.test(cloudErr) ? t('chatNeedMigration') : t('chatLocalOnly')}
          {cloudErr && <span className="block break-words opacity-70">({cloudErr.slice(0, 120)})</span>}
        </p>
      )}
      {showList ? (
        <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 py-3">
          {chats.length === 0 && <p className="py-6 text-center text-lg text-haze">{t('chatNoChats')}</p>}
          <ul className="flex flex-col gap-2">
            {chats.map((c) => (
              <li key={c.id} className={`flex items-center gap-2 rounded-2xl bg-card p-2 ${c.id === chatId ? 'ring-2 ring-lamp' : ''}`}>
                <button
                  type="button"
                  onClick={() => {
                    void open(c.id);
                    setShowList(false);
                  }}
                  className="press flex min-h-12 min-w-0 flex-1 flex-col items-start rounded-xl px-2 text-left"
                >
                  <span className="w-full truncate text-lg font-bold">{c.title || t('chatNew')}</span>
                  {(() => {
                    const ms = Date.parse(c.updated_at || c.created_at);
                    return Number.isFinite(ms) ? <span className="text-sm text-haze">{new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span> : null;
                  })()}
                </button>
                {confirmDel === c.id ? (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setConfirmDel(null);
                      void remove(c.id);
                    }}
                  >
                    {t('chatDeleteYes')}
                  </Button>
                ) : (
                  <button type="button" onClick={() => setConfirmDel(c.id)} aria-label={t('chatDelete', { name: c.title })} className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-haze hover:text-coral">
                    <Icon name="trash" size={22} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-4 pt-3">
        {msgs.length === 0 && (
          <div className="fade-in flex flex-col items-center gap-3 py-6 text-center">
            <span className="ghost-bob">
              <MiniGhost size={compact ? 64 : 88} />
            </span>
            <p className="text-2xl font-bold">{t('chatHello')}</p>
            <p className="max-w-md text-lg text-haze">{t('chatHelloHint')}</p>
          </div>
        )}
        <ol className="flex flex-col gap-3" aria-live="polite">
          {msgs.map((m) => (
            <li key={m.id} className={`pop-in flex items-end gap-2 ${m.role === 'user' ? 'justify-end' : ''}`}>
              {m.role === 'betaal' && (
                <span className="mb-1 shrink-0">
                  <MiniGhost size={34} />
                </span>
              )}
              <div className={`max-w-[85%] rounded-3xl px-4 py-3 text-lg leading-snug ${m.role === 'user' ? 'rounded-br-md bg-lamp text-sky' : m.kind === 'error' ? 'rounded-bl-md border-2 border-coral bg-card' : 'rounded-bl-md bg-card'}`}>
                {m.big && <p className="text-4xl font-extrabold text-lamp">{m.big}</p>}
                {m.kind === 'rule' && <p className="text-sm font-bold uppercase tracking-wider text-mint">{cs.confirmTitle}</p>}
                <p className="whitespace-pre-line">{m.text}</p>
                {m.kind === 'rule' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {m.saved ? (
                      <span className="flex items-center gap-1 font-bold text-mint">
                        <Icon name="check" size={20} /> {t('ruleSavedShort')}
                      </span>
                    ) : (
                      <>
                        <Button size="sm" onClick={() => void saveMsgRule(m)}>
                          {t('saveRule')}
                        </Button>
                        <Button size="sm" variant="quiet" onClick={() => void send(t('chatNotRight'))}>
                          {t('notQuite')}
                        </Button>
                      </>
                    )}
                  </div>
                )}
                {m.kind === 'action' && m.action && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {m.done ? (
                      <span className="flex items-center gap-1 font-bold text-mint">
                        <Icon name="check" size={20} /> {t('actDone')}
                      </span>
                    ) : (
                      <>
                        <Button size="sm" onClick={() => void doAction(m)}>
                          {t('actDoIt')}
                        </Button>
                        <Button size="sm" variant="quiet" onClick={() => patch(m.id, { done: true, text: `${m.text} (${t('cancel')})` })}>
                          {t('cancel')}
                        </Button>
                      </>
                    )}
                  </div>
                )}
                {m.kind === 'clarify' && m.options && m.options.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {m.options.map((o) => (
                      <Button key={o.id} size="sm" variant="moon" disabled={busy} onClick={() => pickOption(m, o)}>
                        {o.name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
          {busy && (
            <li className="flex items-end gap-2" aria-label={t('thinking')}>
              <MiniGhost size={34} />
              <span className="flex gap-1 rounded-3xl rounded-bl-md bg-card px-5 py-4">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-2.5 w-2.5 animate-bounce rounded-full bg-haze" style={{ animationDelay: `${i * 150}ms` }} />
                ))}
              </span>
            </li>
          )}
        </ol>
        <div ref={endRef} />
      </div>
      )}

      <div className="shrink-0 border-t border-wall bg-deep/95 px-2 py-3">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {!busy && (
            <div className="thin-scroll -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => void send(s)} className="press shrink-0 rounded-full border-2 border-wall bg-card px-4 py-2 text-base font-semibold hover:border-lamp">
                  {s}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <button
              type="button"
              onClick={() => (dict.supported ? dict.toggle() : toast(cs.micUnsupported, { tone: 'info' }))}
              aria-pressed={dict.listening}
              aria-label={dict.listening ? cs.micListening : cs.micStart}
              className={`press flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${dict.listening ? 'ring-out bg-coral text-sky' : 'bg-card text-moon'}`}
            >
              <Icon name="mic" size={26} />
            </button>
            <textarea
              ref={inputRef}
              rows={1}
              value={text}
              maxLength={MAX_CHARS}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(text);
                }
              }}
              aria-label={t('chatPlaceholder')}
              placeholder={dict.listening ? cs.micListening : t('chatPlaceholder')}
              className="focus-ring max-h-32 min-h-14 flex-1 resize-none rounded-2xl border-2 border-wall bg-sky px-4 py-3 text-lg text-moon placeholder:text-haze/70"
            />
            <Button type="submit" size="lg" loading={busy} disabled={!text.trim()} className="h-14 shrink-0">
              {t('send')}
            </Button>
          </form>
          {dict.error && dict.error !== 'unsupported' && <p className="text-sm text-coral">{dict.error === 'denied' ? cs.micDenied : dict.error === 'nothing' ? cs.micNothing : cs.micError}</p>}
        </div>
      </div>
    </div>
  );
}

export default function ChatPage() {
  const { t } = useI18n();
  return (
    <Shell title={t('navChat')}>
      <div className="h-[calc(100dvh-250px)] min-h-[420px] lg:h-[calc(100dvh-150px)]">
        <ChatPanel />
      </div>
    </Shell>
  );
}

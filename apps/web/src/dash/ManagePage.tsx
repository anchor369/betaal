import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { describeRule, type Rule } from '@betaal/core';
import { useAgo, useI18n } from '../i18n';
import { itemIdOf } from '../lib/alertText';
import { deleteMachine, deleteRule, deleteSound, sendFeedback, setRuleEnabled, updateMachine, updateSound, type MachineRow, type SoundRow } from '../lib/data';
import { isOnline } from '../lib/home';
import { RuleComposer } from '../rules/RuleComposer';
import { Button, Empty, Field, Icon, inputClass, Segmented, Sheet, Switch, useToast } from '../ui';
import { useHome } from './HomeData';
import { PairSheet } from './PairSheet';
import { RuleFormSheet } from './RuleForm';
import { ReadySoundsList } from './ReadySounds';
import { GuardianTab } from './Guardian';
import { isVibe, previewVibe, VIBES, type VibeKey } from '../lib/readySounds';
import { Shell } from './Shell';

type Tab = 'sounds' | 'machines' | 'rules' | 'guardian' | 'betaals';
const UNDO_MS = 6_000;

/** Manage everything Betaal knows, from any screen: sounds, machines, rules and Betaal phones. */
export default function ManagePage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = (['sounds', 'machines', 'rules', 'guardian', 'betaals'] as const).find((x) => x === params.get('tab')) ?? 'sounds';
  return (
    <Shell title={t('navManage')}>
      <div className="flex flex-col gap-5 pb-8">
        <div className="thin-scroll -mx-1 overflow-x-auto px-1">
          <Segmented<Tab>
            scroll
            label={t('navManage')}
            value={tab}
            onChange={(v) => setParams({ tab: v }, { replace: true })}
            options={[
              { value: 'sounds', label: t('tabSounds') },
              { value: 'machines', label: t('tabMachines') },
              { value: 'rules', label: t('tabRules') },
              { value: 'guardian', label: t('tabGuardian') },
              { value: 'betaals', label: t('tabBetaals') },
            ]}
          />
        </div>
        {tab === 'sounds' && <SoundsTab />}
        {tab === 'machines' && <MachinesTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'guardian' && <GuardianTab />}
        {tab === 'betaals' && <BetaalsTab />}
      </div>
    </Shell>
  );
}

/** Delete after a few seconds unless "Undo" is tapped. */
function useUndoableDelete() {
  const { toast } = useToast();
  const { t } = useI18n();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const timers = useRef(new Map<string, number>());
  const remove = (id: string, name: string, run: () => Promise<void>, after: () => void) => {
    setHidden((s) => new Set(s).add(id));
    const timer = window.setTimeout(() => {
      timers.current.delete(id);
      run()
        .then(after)
        .catch((e: Error) => {
          setHidden((s) => {
            const n = new Set(s);
            n.delete(id);
            return n;
          });
          toast(t('saveFailed', { msg: e.message }), { tone: 'error' });
        });
    }, UNDO_MS);
    timers.current.set(id, timer);
    toast(t('deletedToast', { name }), {
      ms: UNDO_MS,
      undo: () => {
        window.clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        setHidden((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      },
    });
  };
  return { hidden, remove };
}

function nextMorning(now: number): number {
  const d = new Date(now);
  if (d.getHours() >= 7) d.setDate(d.getDate() + 1);
  d.setHours(7, 0, 0, 0);
  return d.getTime();
}

export function SoundsTab() {
  const { t } = useI18n();
  const ago = useAgo();
  const { toast } = useToast();
  const h = useHome();
  const { hidden, remove } = useUndoableDelete();
  const [edit, setEdit] = useState<SoundRow | null>(null);

  const stats = useMemo(() => {
    const m = new Map<string, { today: number; last: number | null; wrong: number }>();
    for (const s of h.sounds) m.set(s.id, { today: 0, last: null, wrong: 0 });
    for (const e of h.today) {
      const x = m.get(e.ref_id);
      if (x && e.type === 'sound') {
        x.today += 1;
        x.last = Date.parse(e.ts);
      }
    }
    for (const f of h.feedback) {
      const x = f.sound_id ? m.get(f.sound_id) : undefined;
      if (x && f.kind === 'wrong') x.wrong += 1;
    }
    return m;
  }, [h.sounds, h.today, h.feedback]);

  const list = h.sounds.filter((s) => !hidden.has(s.id) && !s.builtin);
  const ready = h.sounds.filter((s) => !hidden.has(s.id) && s.builtin);

  return (
    <div className="flex flex-col gap-6">
      <ReadySoundsList />
      <div className="flex flex-col gap-3">
      <h2 className="text-xl font-bold">{t('yourSoundsTitle')}</h2>
      <p className="text-base text-haze">{t('sharedSoundsHint')}</p>
      {list.length === 0 && (
        <Empty title={t('noSoundsTitle')}>
          <p className="text-lg">{t('teachHowTo')}</p>
        </Empty>
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {[...list, ...ready].map((s) => {
          const st = stats.get(s.id);
          const snoozed = s.snoozed_until && Date.parse(s.snoozed_until) > h.now;
          const taughtOn = h.devices.find((d) => d.id === s.device_id)?.name;
          const where = !s.listen_on || s.listen_on.length === 0 ? t('allBetaals') : s.listen_on.map((id) => h.devices.find((d) => d.id === id)?.name ?? '?').join(', ');
          return (
            <li key={s.id} className={`flex flex-col gap-2 rounded-3xl bg-card p-4 ${snoozed ? 'opacity-70' : ''}`}>
              <div className="flex items-start gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-room text-mint">
                  <Icon name="bell" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xl font-bold">{s.name}</p>
                  <p className="text-sm text-haze">
                    {taughtOn ? t('taughtOn', { name: taughtOn }) : ''} {s.samples ? `· ${t('nSamples', { n: s.samples })}` : ''}
                  </p>
                </div>
                <Button size="sm" variant="secondary" icon={<Icon name="sliders" size={20} />} onClick={() => setEdit(s)}>
                  {t('edit')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-full bg-room px-3 py-1">{t('listensOn', { where })}</span>
                <span className="rounded-full bg-room px-3 py-1">{st?.today ? t('heardTodayN', { n: st.today, ago: ago(st.last!, h.now) }) : t('notHeardToday')}</span>
                {snoozed && <span className="rounded-full bg-lamp px-3 py-1 font-bold text-sky">{t('snoozedUntil', { time: new Date(s.snoozed_until!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}</span>}
                {st && st.wrong > 0 && <span className="rounded-full bg-coral/25 px-3 py-1">{t('wrongReports', { n: st.wrong })}</span>}
              </div>
            </li>
          );
        })}
      </ul>
      </div>
      {edit && (
        <SoundSheet
          sound={edit}
          onClose={() => setEdit(null)}
          onDelete={() => {
            const s = edit;
            setEdit(null);
            remove(s.id, s.name, () => deleteSound(s.id), () => void h.reload('items'));
          }}
          onSaved={() => {
            toast(t('savedToast'));
            void h.reload('items');
          }}
        />
      )}
    </div>
  );
}

function SoundSheet({ sound, onClose, onDelete, onSaved }: { sound: SoundRow; onClose: () => void; onDelete: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const [name, setName] = useState(sound.name);
  const [threshold, setThreshold] = useState(sound.threshold);
  const [listen, setListen] = useState<string[] | null>(sound.listen_on && sound.listen_on.length ? sound.listen_on : null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (what: string, patch: Parameters<typeof updateSound>[1], close = false) => {
    setBusy(what);
    try {
      await updateSound(sound.id, patch);
      onSaved();
      if (close) onClose();
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setBusy(null);
  };

  const toggleDevice = (id: string) => {
    const all = h.sensors.map((d) => d.id);
    const current = listen ?? all;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    if (next.length === 0) return toast(t('needOneBetaal'), { tone: 'info' });
    setListen(next.length === all.length ? null : next);
  };

  return (
    <Sheet open onClose={onClose} title={sound.name}>
      <div className="flex flex-col gap-6">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== sound.name) void run('name', { name: name.trim().slice(0, 40) });
          }}
        >
          <Field label={t('rename')}>
            <div className="flex gap-2">
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} />
              <Button type="submit" loading={busy === 'name'} disabled={!name.trim() || name.trim() === sound.name}>
                {t('save')}
              </Button>
            </div>
          </Field>
        </form>

        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">{t('sensitivity')}</p>
          <input
            type="range"
            min={sound.builtin ? 0.15 : 0.55}
            max={sound.builtin ? 0.85 : 0.95}
            step={0.01}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            onPointerUp={() => threshold !== sound.threshold && void run('th', { threshold })}
            onKeyUp={() => threshold !== sound.threshold && void run('th', { threshold })}
            aria-label={t('sensitivity')}
            aria-valuetext={`${Math.round(threshold * 100)}%`}
            className="h-10 w-full accent-[#FFC857]"
          />
          <div className="flex justify-between text-sm text-haze">
            <span>{t('moreEager')}</span>
            <span className="font-bold text-moon">{Math.round(threshold * 100)}%</span>
            <span>{t('morePicky')}</span>
          </div>
          <p className="text-sm text-haze">{t('sensitivityHint')}</p>
        </div>

        {h.sensors.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-lg font-semibold">{t('whichBetaalsListen')}</p>
            <div className="flex flex-wrap gap-2">
              {h.sensors.map((d) => {
                const on = !listen || listen.includes(d.id);
                return (
                  <button key={d.id} type="button" aria-pressed={on} onClick={() => toggleDevice(d.id)} className={`press flex h-12 items-center gap-2 rounded-2xl px-4 text-base font-bold ${on ? 'bg-mint text-sky' : 'border-2 border-wall text-haze'}`}>
                    {on && <Icon name="check" size={18} />} {d.name}
                  </button>
                );
              })}
            </div>
            <Button size="sm" variant="secondary" className="self-start" loading={busy === 'listen'} disabled={JSON.stringify(listen) === JSON.stringify(sound.listen_on && sound.listen_on.length ? sound.listen_on : null)} onClick={() => void run('listen', { listen_on: listen })}>
              {t('save')}
            </Button>
            <p className="text-sm text-haze">{t('sharedSoundsHint')}</p>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">{t('vibeTitle')}</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(VIBES) as VibeKey[]).map((v) => {
              const on = (isVibe(sound.vibe) ? sound.vibe : null) === v;
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    previewVibe(v);
                    void run('vibe', { vibe: v });
                  }}
                  className={`press flex h-11 items-center gap-2 rounded-2xl px-3 text-base font-bold ${on ? 'bg-mint text-sky' : 'border-2 border-wall text-moon'}`}
                >
                  {on && <Icon name="check" size={18} />} {VIBES[v].name[lang]}
                </button>
              );
            })}
            {sound.vibe && (
              <button type="button" onClick={() => void run('vibe', { vibe: null })} className="press h-11 rounded-2xl px-3 text-base font-semibold text-haze underline">
                {t('vibeDefault')}
              </button>
            )}
          </div>
          <p className="text-sm text-haze">{t('vibeHint')}</p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">{t('snooze')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<Icon name="snooze" size={18} />} loading={busy === 's1'} onClick={() => void run('s1', { snoozed_until: new Date(Date.now() + 3_600_000).toISOString() }, true)}>
              {t('snooze1h')}
            </Button>
            <Button size="sm" variant="secondary" icon={<Icon name="moon" size={18} />} loading={busy === 's2'} onClick={() => void run('s2', { snoozed_until: new Date(nextMorning(Date.now())).toISOString() }, true)}>
              {t('snoozeMorning')}
            </Button>
            {sound.snoozed_until && Date.parse(sound.snoozed_until) > Date.now() && (
              <Button size="sm" variant="moon" loading={busy === 's0'} onClick={() => void run('s0', { snoozed_until: null }, true)}>
                {t('snoozeOff')}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-2xl bg-room p-4">
          <p className="font-semibold">{t('teachMoreTitle')}</p>
          <p className="text-sm text-haze">{t('teachMoreHint')}</p>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            loading={busy === 'missed'}
            onClick={async () => {
              if (!h.homeId) return;
              setBusy('missed');
              try {
                await sendFeedback({ id: crypto.randomUUID(), home_id: h.homeId, kind: 'missed', alert_id: null, event_id: null, sound_id: sound.id, device_id: null });
                toast(t('missedNoted', { name: sound.name }));
              } catch (e) {
                toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
              }
              setBusy(null);
            }}
          >
            {t('fbMissed')}
          </Button>
        </div>

        <Button variant="danger" icon={<Icon name="trash" size={20} />} onClick={onDelete}>
          {t('deleteSound')}
        </Button>
      </div>
    </Sheet>
  );
}

function MachinesTab() {
  const { t } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const { hidden, remove } = useUndoableDelete();
  const [edit, setEdit] = useState<MachineRow | null>(null);
  const [name, setName] = useState('');
  const [watts, setWatts] = useState('');
  const [busy, setBusy] = useState(false);
  const list = h.machines.filter((m) => !hidden.has(m.id));
  if (list.length === 0)
    return (
      <Empty title={t('noMachinesTitle')}>
        <p className="text-lg">{t('machineHowTo')}</p>
      </Empty>
    );
  return (
    <>
      <ul className="grid gap-3 md:grid-cols-2">
        {list.map((m) => (
          <li key={m.id} className="flex items-center gap-3 rounded-3xl bg-card p-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-room text-lamp">
              <Icon name="machine" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xl font-bold">{m.name}</span>
              <span className="block text-sm text-haze">
                {h.devices.some((d) => d.id === m.device_id) ? t('onPhone', { name: h.devices.find((d) => d.id === m.device_id)!.name }) : t('machineNoBetaal')} · {m.rated_watts ? `${m.rated_watts} W` : t('wattsUnknown')}
              </span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              icon={<Icon name="edit" size={18} />}
              onClick={() => {
                setEdit(m);
                setName(m.name);
                setWatts(String(m.rated_watts ?? ''));
              }}
            >
              {t('edit')}
            </Button>
          </li>
        ))}
      </ul>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? ''}>
        {edit && (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await updateMachine(edit.id, { name: name.trim().slice(0, 40) || edit.name, rated_watts: Number(watts) > 0 ? Math.round(Number(watts)) : null });
                toast(t('savedToast'));
                setEdit(null);
                void h.reload('items');
              } catch (err) {
                toast(t('saveFailed', { msg: (err as Error).message }), { tone: 'error' });
              }
              setBusy(false);
            }}
          >
            <Field label={t('rename')}>
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t('wattsLabel')} hint={t('wattsHint')}>
              <input type="number" inputMode="numeric" min={1} max={10000} value={watts} onChange={(e) => setWatts(e.target.value)} className={inputClass} />
            </Field>
            <Button type="submit" size="lg" loading={busy}>
              {t('save')}
            </Button>
            <Button
              variant="danger"
              icon={<Icon name="trash" size={20} />}
              onClick={() => {
                const m = edit;
                setEdit(null);
                remove(m.id, m.name, () => deleteMachine(m.id), () => void h.reload('items'));
              }}
            >
              {t('deleteMachine')}
            </Button>
          </form>
        )}
      </Sheet>
    </>
  );
}

function RulesTab() {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const { hidden, remove } = useUndoableDelete();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const list = h.rules.filter((r) => !hidden.has(r.rule.id));

  const toggle = async (r: Rule) => {
    setPending((p) => ({ ...p, [r.id]: !r.enabled }));
    try {
      await setRuleEnabled(r.id, !r.enabled);
      await h.reload('rules');
      toast(!r.enabled ? t('ruleOnToast') : t('ruleOffToast'));
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setPending((p) => {
      const n = { ...p };
      delete n[r.id];
      return n;
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {h.homeId && (h.sounds.length > 0 || h.machines.length > 0) && (
        <div className="rounded-3xl bg-card p-4">
          <RuleComposer homeId={h.homeId} sounds={h.sounds} machines={h.machines} names={h.names} onSaved={() => void h.reload('rules')} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button icon={<Icon name="plus" />} onClick={() => setFormOpen(true)}>
          {t('addRuleByHand')}
        </Button>
        <Link to="/chat" className="press inline-flex h-12 items-center gap-2 rounded-2xl bg-card px-4 font-bold">
          <Icon name="chat" /> {t('askBetaal')}
        </Link>
      </div>
      {list.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-lg text-haze">{t('rulesEmpty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map(({ rule }) => {
            const enabled = pending[rule.id] ?? rule.enabled;
            const text = describeRule(rule, h.names, lang);
            return (
              <li key={rule.id} className="flex flex-col gap-1 rounded-2xl bg-card px-4 pb-2 pt-3">
                <div className="flex items-start gap-3">
                  <span className={`mt-2 h-3 w-3 shrink-0 rounded-full ${rule.severity === 'critical' ? 'bg-coral' : rule.severity === 'warning' ? 'bg-lamp' : 'bg-mint'}`} aria-hidden="true" />
                  <span className={`min-w-0 flex-1 text-lg font-semibold leading-snug ${enabled ? '' : 'text-haze line-through'}`}>
                    {text}
                    {!h.names[itemIdOf(rule)] && <span className="ml-2 text-sm text-lamp">⚠ {t('itemGone')}</span>}
                  </span>
                </div>
                <div className="flex items-center gap-1 pl-6">
                  <div className="flex-1">
                    <Switch checked={enabled} onChange={() => void toggle(rule)} label={enabled ? t('ruleOn') : t('ruleOff')} />
                  </div>
                  <Button size="sm" variant="quiet" aria-label={`${t('edit')}: ${text}`} onClick={() => setEditing(rule)}>
                    <Icon name="edit" size={20} />
                  </Button>
                  <Button size="sm" variant="quiet" aria-label={`${t('delete')}: ${text}`} onClick={() => remove(rule.id, text, () => deleteRule(rule.id), () => void h.reload('rules'))}>
                    <Icon name="trash" size={20} />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {formOpen && <RuleFormSheet open onClose={() => setFormOpen(false)} />}
      {editing && <RuleFormSheet open initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function BetaalsTab() {
  const { t } = useI18n();
  const ago = useAgo();
  const h = useHome();
  const [pair, setPair] = useState(false);
  const others = h.devices.filter((d) => d.kind !== 'sensor');
  return (
    <div className="flex flex-col gap-5">
      <Button className="self-start" icon={<Icon name="plus" />} onClick={() => setPair(true)}>
        {t('addBetaal')}
      </Button>
      <ul className="grid gap-3 md:grid-cols-2">
        {h.sensors.map((d) => {
          const on = isOnline(d.last_seen, h.now);
          return (
            <li key={d.id}>
              <Link to={`/device/${d.id}`} className="press flex items-center gap-3 rounded-3xl bg-card p-4 hover:bg-room">
                <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${on ? 'bg-mint text-sky' : 'bg-room text-haze'}`}>
                  <Icon name="phone" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xl font-bold">{d.name}</span>
                  <span className={`block text-sm ${on ? 'text-mint' : 'text-haze'}`}>{on ? `● ${t('listeningNow')}` : t('lastSeen', { ago: ago(Date.parse(d.last_seen), h.now) })}</span>
                </span>
                <Icon name="chevron" />
              </Link>
            </li>
          );
        })}
      </ul>
      {others.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xl font-bold text-haze">{t('screensTitle')}</h2>
          <ul className="grid gap-2 md:grid-cols-2">
            {others.map((d) => (
              <li key={d.id}>
                <Link to={`/device/${d.id}`} className="press flex items-center gap-3 rounded-2xl bg-card px-4 py-3 hover:bg-room">
                  <Icon name="laptop" className="text-haze" />
                  <span className="flex-1 text-lg font-semibold">
                    {d.name} {d.id === h.myDeviceId && <span className="text-sm text-mint">· {t('thisScreen')}</span>}
                  </span>
                  <Icon name="chevron" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <PairSheet open={pair} onClose={() => setPair(false)} />
    </div>
  );
}

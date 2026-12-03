import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { listEventsBetween, updateHome, type FullEventRow } from '../lib/data';
import { DEFAULT_ESCALATION, countedHearings, firstTimesPerDay, fmtMinutes, routineState, suggestDeadline, windowStart, type Escalation, type Routine, type RoutineState } from '../lib/guardian';
import { Button, Field, Icon, inputClass, Segmented, Sheet, Switch, useToast } from '../ui';
import { useHome } from './HomeData';
import { randomTopic, sendNtfy } from '../alerts/ntfy';

const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const fromTime = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return Math.min(1439, Math.max(0, (h ?? 0) * 60 + (m ?? 0)));
};
const WEEK = [0, 1, 2, 3, 4, 5, 6];

function useRoutines() {
  const h = useHome();
  const { toast } = useToast();
  const { t } = useI18n();
  const routines = h.home?.prefs?.routines ?? [];
  const save = async (next: Routine[], okMsg?: string) => {
    if (!h.homeId) return false;
    try {
      await updateHome(h.homeId, { prefs: { ...(h.home?.prefs ?? {}), routines: next } });
      if (okMsg) toast(okMsg);
      await h.reload('home');
      return true;
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
      return false;
    }
  };
  return { routines, save };
}

/** Where each routine stands today, from today's (fused) events. */
export function useRoutineStates(): { r: Routine; state: RoutineState; at: number | null }[] {
  const h = useHome();
  const routines = h.home?.prefs?.routines ?? [];
  const d = new Date(h.now);
  const nowMin = d.getHours() * 60 + d.getMinutes();
  return routines.map((r) => {
    const heard = h.today
      .filter((e) => e.type === 'sound' && r.soundIds.includes(e.ref_id))
      .map((e) => {
        const x = new Date(e.ts);
        return x.getHours() * 60 + x.getMinutes();
      });
    const counted = countedHearings(r, heard, nowMin);
    return { r, state: routineState(r, heard, nowMin, d.getDay()), at: counted.length ? Math.min(...counted) : null };
  });
}

const STATE_STYLE: Record<RoutineState, string> = { done: 'bg-mint text-sky', waiting: 'bg-room text-moon', missed: 'bg-coral text-sky', off: 'bg-card text-haze', not_today: 'bg-card text-haze' };

/** Home page: today's routines at a glance. */
export function RoutinesToday() {
  const { t } = useI18n();
  const states = useRoutineStates().filter((x) => x.state !== 'off');
  if (states.length === 0) return null;
  return (
    <section aria-label={t('guardianTitle')} className="flex flex-col gap-2">
      <h2 className="text-xl font-bold text-haze">🛡️ {t('guardianTitle')}</h2>
      <ul className="flex flex-col gap-2">
        {states.map(({ r, state, at }) => (
          <li key={r.id} className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
            <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-extrabold ${STATE_STYLE[state]}`}>{t(`rs_${state}`)}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold">{r.label}</span>
              <span className="block text-sm text-haze">
                {state === 'done' && at !== null ? t('rsDoneAt', { time: fmtMinutes(at) }) : t('rsBy', { time: fmtMinutes(r.by) })}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Manage → Guardian: routines that should happen, and suggestions from history. */
export function GuardianTab() {
  const { t } = useI18n();
  const h = useHome();
  const { routines, save } = useRoutines();
  const states = useRoutineStates();
  const [edit, setEdit] = useState<Routine | null>(null);
  const [history, setHistory] = useState<FullEventRow[] | null>(null);

  useEffect(() => {
    if (!h.homeId) return;
    const now = Date.now();
    listEventsBetween(h.homeId, now - 21 * 86_400_000, now)
      .then((rows) => setHistory(rows.filter((e) => e.type === 'sound')))
      .catch(() => setHistory([]));
  }, [h.homeId]);

  const suggestions = useMemo(() => {
    if (!history) return [];
    const tz = -new Date().getTimezoneOffset();
    const covered = new Set(routines.flatMap((r) => r.soundIds));
    return h.sounds
      .filter((s) => !covered.has(s.id))
      .map((s) => {
        const times = firstTimesPerDay(history.filter((e) => e.ref_id === s.id).map((e) => Date.parse(e.ts)), tz);
        return { s, days: times.length, by: suggestDeadline(times) };
      })
      .filter((x): x is { s: (typeof h.sounds)[number]; days: number; by: number } => x.by !== null)
      .slice(0, 4);
  }, [history, routines, h.sounds]);

  const blank = (): Routine => ({ id: crypto.randomUUID(), label: '', soundIds: h.sounds[0] ? [h.sounds[0].id] : [], by: 9 * 60, days: [], on: true });

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-3xl bg-card p-5">
        <p className="text-2xl font-extrabold">🛡️ {t('guardianTitle')}</p>
        <p className="mt-1 text-lg text-haze">{t('guardianIntro')}</p>
      </div>

      {routines.length > 0 && (
        <ul className="flex flex-col gap-2">
          {states.map(({ r, state, at }) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card px-4 py-3">
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-extrabold ${STATE_STYLE[state]}`}>{t(`rs_${state}`)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-bold">{r.label}</span>
                <span className="block text-sm text-haze">
                  {r.soundIds.map((id) => h.names[id] ?? '?').join(' / ')} · {t('rsWindow', { from: fmtMinutes(windowStart(r)), by: fmtMinutes(r.by) })}
                  {state === 'done' && at !== null && ` · ${t('rsDoneAt', { time: fmtMinutes(at) })}`}
                </span>
              </span>
              <Button size="sm" variant="secondary" disabled={!h.isOwner} icon={<Icon name="edit" size={18} />} onClick={() => setEdit(r)}>
                {t('edit')}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Button className="self-start" icon={<Icon name="plus" />} disabled={!h.isOwner || h.sounds.length === 0} onClick={() => setEdit(blank())}>
        {t('addRoutine')}
      </Button>
      {!h.isOwner && <p className="text-sm text-haze">{t('ownerOnlySettings')}</p>}
      {h.sounds.length === 0 && <p className="text-haze">{t('routineNeedSound')}</p>}

      {suggestions.length > 0 && h.isOwner && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xl font-bold text-haze">✨ {t('routineSuggestTitle')}</h2>
          {suggestions.map(({ s, days, by }) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-dashed border-wall px-4 py-3">
              <span className="min-w-0 flex-1 text-lg">{t('routineSuggest', { name: s.name, days, time: fmtMinutes(by) })}</span>
              <Button size="sm" onClick={() => setEdit({ id: crypto.randomUUID(), label: t('routineDefaultLabel', { name: s.name }), soundIds: [s.id], by, days: [], on: true })}>
                {t('routineUse')}
              </Button>
            </div>
          ))}
        </div>
      )}

      <FamilyPushCard />
      <EscalationCard />

      {edit && (
        <RoutineSheet
          routine={edit}
          isNew={!routines.some((r) => r.id === edit.id)}
          onClose={() => setEdit(null)}
          onSave={async (r) => {
            const next = routines.some((x) => x.id === r.id) ? routines.map((x) => (x.id === r.id ? r : x)) : [...routines, r];
            if (await save(next, t('routineSaved'))) setEdit(null);
          }}
          onDelete={async () => {
            if (await save(routines.filter((x) => x.id !== edit.id), t('deletedToast', { name: edit.label }))) setEdit(null);
          }}
        />
      )}
    </div>
  );
}

function RoutineSheet({ routine, isNew, onClose, onSave, onDelete }: { routine: Routine; isNew: boolean; onClose: () => void; onSave: (r: Routine) => void; onDelete: () => void }) {
  const { t, lang } = useI18n();
  const h = useHome();
  const [r, setR] = useState(routine);
  const [busy, setBusy] = useState(false);
  const toggleSound = (id: string) => setR((x) => ({ ...x, soundIds: x.soundIds.includes(id) ? x.soundIds.filter((y) => y !== id) : [...x.soundIds, id] }));
  const toggleDay = (d: number) =>
    setR((x) => {
      const days = x.days.length === 0 ? WEEK.filter((y) => y !== d) : x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d].sort();
      return { ...x, days: days.length === 7 ? [] : days };
    });
  const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(lang === 'en' ? 'en-IN' : lang === 'hi' ? 'hi-IN' : 'kn-IN', { weekday: 'short' });
  const valid = r.label.trim().length > 0 && r.soundIds.length > 0;
  return (
    <Sheet open onClose={onClose} title={isNew ? t('addRoutine') : r.label}>
      <form
        className="flex flex-col gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setBusy(true);
          await onSave({ ...r, label: r.label.trim().slice(0, 60) });
          setBusy(false);
        }}
      >
        <Field label={t('routineLabel')} hint={t('routineLabelHint')}>
          <input value={r.label} maxLength={60} onChange={(e) => setR({ ...r, label: e.target.value })} className={inputClass} placeholder={t('routineLabelPh')} />
        </Field>
        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">{t('routineSounds')}</p>
          <div className="flex flex-wrap gap-2">
            {h.sounds.map((s) => {
              const on = r.soundIds.includes(s.id);
              return (
                <button key={s.id} type="button" aria-pressed={on} onClick={() => toggleSound(s.id)} className={`press flex h-11 items-center gap-2 rounded-2xl px-3 text-base font-bold ${on ? 'bg-mint text-sky' : 'border-2 border-wall'}`}>
                  {on && <Icon name="check" size={18} />} {s.name}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          <Field label={t('routineFrom')} hint={t('routineFromHint')}>
            <input type="time" value={toTime(windowStart(r))} onChange={(e) => setR({ ...r, from: fromTime(e.target.value) })} className={`${inputClass} w-40`} />
          </Field>
          <Field label={t('routineBy')} hint={t('routineByHint')}>
            <input type="time" value={toTime(r.by)} onChange={(e) => setR({ ...r, by: fromTime(e.target.value) })} className={`${inputClass} w-40`} />
          </Field>
        </div>
        {typeof r.from === 'number' && r.from >= r.by && <p className="text-base text-coral">{t('routineFromAfter')}</p>}
        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold">{t('routineDays')}</p>
          <div className="flex flex-wrap gap-1.5">
            {WEEK.map((d) => {
              const on = r.days.length === 0 || r.days.includes(d);
              return (
                <button key={d} type="button" aria-pressed={on} onClick={() => toggleDay(d)} className={`press h-11 w-14 rounded-xl text-sm font-bold ${on ? 'bg-lamp text-sky' : 'border-2 border-wall text-haze'}`}>
                  {dayName(d)}
                </button>
              );
            })}
          </div>
        </div>
        <Switch checked={r.on} onChange={(on) => setR({ ...r, on })} label={t('routineOn')} />
        <Button type="submit" size="lg" loading={busy} disabled={!valid}>
          {t('save')}
        </Button>
        {!isNew && (
          <Button variant="danger" icon={<Icon name="trash" size={20} />} onClick={onDelete}>
            {t('delete')}
          </Button>
        )}
      </form>
    </Sheet>
  );
}

/** "If nobody responds": push unacknowledged alerts to the family's phones. */
export function EscalationCard() {
  const { t } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const esc: Escalation = h.home?.prefs?.escalate ?? DEFAULT_ESCALATION;
  const topic = h.home?.ntfy_topic;
  const save = async (next: Escalation) => {
    if (!h.homeId) return;
    try {
      await updateHome(h.homeId, { prefs: { ...(h.home?.prefs ?? {}), escalate: next } });
      toast(t('savedToast'));
      void h.reload('home');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
  };
  return (
    <fieldset disabled={!h.isOwner} className="flex flex-col gap-3 rounded-3xl bg-card p-5 disabled:opacity-60">
      <p className="text-xl font-extrabold">📣 {t('escTitle')}</p>
      <p className="text-base text-haze">{t('escIntro')}</p>
      <Switch checked={esc.on} onChange={(on) => void save({ ...esc, on })} label={t('escOn')} />
      {esc.on && (
        <Segmented<string>
          label={t('escAfter')}
          value={String(esc.afterMin)}
          onChange={(v) => void save({ ...esc, afterMin: Number(v) })}
          options={[2, 5, 10, 15].map((m) => ({ value: String(m), label: t('escMin', { n: m }) }))}
        />
      )}
      {esc.on && !topic && <p className="rounded-xl bg-lamp/20 p-3 text-base">{t('escNeedTopic')}</p>}
    </fieldset>
  );
}

/**
 * Where "the family's phones" are: one ntfy topic for the home. Routine and escalation pushes go
 * nowhere without it, so this card makes the setup one tap and lets you test it.
 */
export function FamilyPushCard() {
  const { t } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const topic = h.home?.ntfy_topic ?? '';
  const [busy, setBusy] = useState<'create' | 'test' | null>(null);
  const create = async () => {
    if (!h.homeId) return;
    setBusy('create');
    try {
      await updateHome(h.homeId, { ntfy_topic: randomTopic() });
      await h.reload('home');
      toast(t('savedToast'));
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setBusy(null);
  };
  const test = async () => {
    setBusy('test');
    const ok = await sendNtfy(topic, 'warning', t('pushTestMsg'));
    toast(ok ? t('pushTestSent') : t('pushTestFailed'), { tone: ok ? 'info' : 'error' });
    setBusy(null);
  };
  return (
    <section className={`flex flex-col gap-3 rounded-3xl p-5 ${topic ? 'bg-card' : 'border-2 border-lamp bg-lamp/10'}`}>
      <p className="text-xl font-extrabold">📱 {t('pushTitle')}</p>
      {topic ? (
        <>
          <p className="text-base text-haze">{t('pushHow')}</p>
          <p className="select-all break-all rounded-2xl bg-sky px-4 py-3 font-mono text-lg font-bold text-lamp">{topic}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={busy === 'test'} onClick={() => void test()}>
              {t('pushTest')}
            </Button>
            <a href={`https://ntfy.sh/${encodeURIComponent(topic)}`} target="_blank" rel="noreferrer" className="press flex h-11 items-center rounded-2xl border-2 border-wall px-4 font-bold">
              {t('pushOpenWeb')} ↗
            </a>
          </div>
        </>
      ) : (
        <>
          <p className="text-base">{t('pushNone')}</p>
          <Button className="self-start" loading={busy === 'create'} disabled={!h.isOwner} onClick={() => void create()}>
            {t('pushCreate')}
          </Button>
        </>
      )}
    </section>
  );
}

import { useMemo, useState } from 'react';
import { describeRule, RuleSchema, type Rule, type RuleKind, type Severity } from '@betaal/core';
import { useI18n, type Key } from '../i18n';
import { itemIdOf } from '../lib/alertText';
import { RuleComposer } from '../rules/RuleComposer';
import { deleteRule, saveRule, setRuleEnabled, type MachineRow, type SoundRow, type StoredRule } from '../lib/data';

const KINDS: RuleKind[] = ['sound_count', 'sound_heard', 'cycle_done', 'running_too_long', 'stopped_early'];
const isSoundKind = (k: RuleKind) => k === 'sound_heard' || k === 'sound_count';

/** Default urgency per kind: a finished wash is good news; an early stop needs a look. */
const DEFAULT_SEV: Record<RuleKind, Severity> = {
  sound_heard: 'info',
  sound_count: 'warning',
  running_too_long: 'critical', // same default as the spoken composer (finalizeCompiled)
  stopped_early: 'critical',
  cycle_done: 'info',
};

export function RulesSection({
  homeId,
  rules,
  sounds,
  machines,
  names,
  onChanged,
}: {
  homeId: string;
  rules: StoredRule[];
  sounds: SoundRow[];
  machines: MachineRow[];
  names: Record<string, string>;
  onChanged: () => void;
}) {
  const { t, lang } = useI18n();
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5" aria-labelledby="rules-h">
      <h2 id="rules-h" className="text-xl font-bold">
        {t('rulesTitle')}
      </h2>
      <RuleComposer homeId={homeId} sounds={sounds} machines={machines} names={names} onSaved={onChanged} />
      {rules.length === 0 && <p className="text-ash">{t('rulesEmpty')}</p>}
      <ul className="flex flex-col gap-2">
        {rules.map(({ rule }) => (
          <li key={rule.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-night px-4 py-3">
            <span className={`flex-1 text-lg ${rule.enabled ? '' : 'text-ash line-through'}`}>
              {describeRule(rule, names, lang)}
              {!names[itemIdOf(rule)] && <span className="ml-2 text-sm text-diya">⚠</span>}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={rule.enabled}
              aria-label={describeRule(rule, names, lang)}
              onClick={() => void run(() => setRuleEnabled(rule.id, !rule.enabled))}
              className={`h-11 min-w-16 rounded-full px-3 font-bold ${rule.enabled ? 'bg-jade text-night' : 'border border-ash text-ash'}`}
            >
              {rule.enabled ? t('ruleOn') : t('ruleOff')}
            </button>
            <button type="button" onClick={() => void run(() => deleteRule(rule.id))} className="h-11 px-2 text-ash underline">
              {t('delete')}
            </button>
          </li>
        ))}
      </ul>
      <AddRuleForm homeId={homeId} sounds={sounds} machines={machines} names={names} onSaved={onChanged} />
      {error && (
        <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
          {error}
        </p>
      )}
    </section>
  );
}

function AddRuleForm({
  homeId,
  sounds,
  machines,
  names,
  onSaved,
}: {
  homeId: string;
  sounds: SoundRow[];
  machines: MachineRow[];
  names: Record<string, string>;
  onSaved: () => void;
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<RuleKind>('sound_count');
  const [itemId, setItemId] = useState('');
  const [count, setCount] = useState(3);
  const [minutes, setMinutes] = useState(15);
  const [severity, setSeverity] = useState<Severity>('warning');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const items = isSoundKind(kind) ? sounds : machines;
  const chosen = items.some((i) => i.id === itemId) ? itemId : (items[0]?.id ?? '');

  const draft = useMemo((): Rule | null => {
    if (!chosen) return null;
    const base = { id: 'draft', name: 'draft', enabled: true, severity };
    const body =
      kind === 'sound_heard'
        ? { ...base, kind, soundId: chosen }
        : kind === 'sound_count'
          ? { ...base, kind, soundId: chosen, count }
          : kind === 'running_too_long'
            ? { ...base, kind, machineId: chosen, maxMinutes: minutes }
            : kind === 'stopped_early'
              ? { ...base, kind, machineId: chosen, expectedMinutes: minutes }
              : { ...base, kind, machineId: chosen };
    const r = RuleSchema.safeParse(body);
    return r.success ? r.data : null;
  }, [chosen, kind, count, minutes, severity]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError('');
    try {
      const id = crypto.randomUUID();
      await saveRule(homeId, { ...draft, id, name: describeRule(draft, names, 'en') });
      setOpen(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="h-12 self-start rounded-xl bg-ghost px-5 font-bold text-night">
        + {t('addRule')}
      </button>
    );
  }

  if (sounds.length + machines.length === 0) {
    return (
      <div className="flex flex-col gap-2 rounded-xl bg-night p-4">
        <p className="text-ash">{t('needItem')}</p>
        <button type="button" onClick={() => setOpen(false)} className="h-11 self-start rounded-lg border border-ash px-4">
          {t('close')}
        </button>
      </div>
    );
  }

  const field = 'h-12 rounded-xl bg-dusk px-3 text-mist';
  return (
    <form
      className="flex flex-col gap-3 rounded-xl bg-night p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('ruleKind')}</span>
        <select
          value={kind}
          onChange={(e) => {
            const k = e.target.value as RuleKind;
            setKind(k);
            setSeverity(DEFAULT_SEV[k]);
            if (k === 'stopped_early') setMinutes(70);
            if (k === 'running_too_long') setMinutes(15);
          }}
          className={field}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kind_${k}` as Key)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('pickItem')}</span>
        {items.length === 0 ? (
          <span className="text-diya">{t('needItem')}</span>
        ) : (
          <select value={chosen} onChange={(e) => setItemId(e.target.value)} className={field}>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        )}
      </label>
      {kind === 'sound_count' && (
        <label className="flex flex-col gap-1">
          <span className="text-ash">{t('times')}</span>
          <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} className={field} />
        </label>
      )}
      {(kind === 'running_too_long' || kind === 'stopped_early') && (
        <label className="flex flex-col gap-1">
          <span className="text-ash">{kind === 'running_too_long' ? t('maxMinutes') : t('expectedMinutes')}</span>
          <input type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={field} />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('severity')}</span>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)} className={field}>
          <option value="info">{t('sev_opt_info')}</option>
          <option value="warning">{t('sev_opt_warning')}</option>
          <option value="critical">{t('sev_opt_critical')}</option>
        </select>
      </label>
      {draft && <p className="rounded-lg bg-dusk p-3 text-lg">{t('preview', { text: describeRule(draft, names, lang) })}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={!draft || saving} className="h-12 rounded-xl bg-ghost px-5 font-bold text-night disabled:opacity-40">
          {t('saveRule')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="h-12 rounded-xl border border-ash px-4">
          {t('cancel')}
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
          {error}
        </p>
      )}
    </form>
  );
}

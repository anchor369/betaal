import { useMemo, useState } from 'react';
import { describeRule, RuleSchema, type Rule, type RuleKind, type Severity } from '@betaal/core';
import { useI18n, type Key } from '../i18n';
import { saveRule } from '../lib/data';
import { Button, Field, inputClass, Segmented, Sheet, useToast } from '../ui';
import { useHome } from './HomeData';

const KINDS: RuleKind[] = ['sound_count', 'sound_heard', 'cycle_done', 'running_too_long', 'stopped_early'];
const isSoundKind = (k: RuleKind) => k === 'sound_heard' || k === 'sound_count';
const DEFAULT_SEV: Record<RuleKind, Severity> = { sound_heard: 'info', sound_count: 'warning', running_too_long: 'critical', stopped_early: 'critical', cycle_done: 'info' };

/** Make a rule by tapping (no AI): kind, item, number, urgency, with a live sentence preview. */
export function RuleFormSheet({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: Rule | null }) {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const [kind, setKind] = useState<RuleKind>(initial?.kind ?? 'sound_count');
  const [itemId, setItemId] = useState(initial ? ('soundId' in initial ? initial.soundId : initial.machineId) : '');
  const [count, setCount] = useState(initial?.kind === 'sound_count' ? initial.count : 3);
  const [minutes, setMinutes] = useState(initial?.kind === 'running_too_long' ? initial.maxMinutes : initial?.kind === 'stopped_early' ? initial.expectedMinutes : 15);
  const [severity, setSeverity] = useState<Severity>(initial?.severity ?? 'warning');
  const [saving, setSaving] = useState(false);

  const items = isSoundKind(kind) ? h.sounds : h.machines;
  const chosen = items.some((i) => i.id === itemId) ? itemId : (items[0]?.id ?? '');

  const draft = useMemo((): Rule | null => {
    if (!chosen) return null;
    const base = { id: initial?.id ?? 'draft', name: 'draft', enabled: initial?.enabled ?? true, severity };
    const body =
      kind === 'sound_heard'
        ? { ...base, kind, soundId: chosen }
        : kind === 'sound_count'
          ? { ...base, kind, soundId: chosen, count, ...(initial?.kind === 'sound_count' ? { resetAfterMinutes: initial.resetAfterMinutes } : {}) }
          : kind === 'running_too_long'
            ? { ...base, kind, machineId: chosen, maxMinutes: minutes }
            : kind === 'stopped_early'
              ? { ...base, kind, machineId: chosen, expectedMinutes: minutes }
              : { ...base, kind, machineId: chosen };
    const r = RuleSchema.safeParse(body);
    return r.success ? r.data : null;
  }, [chosen, kind, count, minutes, severity, initial]);

  const save = async () => {
    if (!draft || !h.homeId) return;
    setSaving(true);
    try {
      const id = initial?.id ?? crypto.randomUUID();
      await saveRule(h.homeId, { ...draft, id, name: describeRule(draft, h.names, 'en') });
      toast(t('ruleSavedToast'));
      void h.reload('rules');
      onClose();
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setSaving(false);
  };

  return (
    <Sheet open={open} onClose={onClose} title={initial ? t('editRule') : t('addRuleByHand')}>
      {h.sounds.length + h.machines.length === 0 ? (
        <p className="text-lg text-haze">{t('needItem')}</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label={t('ruleKind')}>
            <select
              value={kind}
              onChange={(e) => {
                const k = e.target.value as RuleKind;
                setKind(k);
                setSeverity(DEFAULT_SEV[k]);
                if (k === 'stopped_early') setMinutes(70);
                if (k === 'running_too_long') setMinutes(15);
              }}
              className={inputClass}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind_${k}` as Key)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('pickItem')}>
            {items.length === 0 ? (
              <p className="text-lamp">{t('needItem')}</p>
            ) : (
              <select value={chosen} onChange={(e) => setItemId(e.target.value)} className={inputClass}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {kind === 'sound_count' && (
            <Field label={t('times')}>
              <div className="flex items-center gap-3">
                <Button variant="secondary" aria-label="−" onClick={() => setCount((c) => Math.max(1, c - 1))}>
                  −
                </Button>
                <span className="w-12 text-center text-3xl font-extrabold">{count}</span>
                <Button variant="secondary" aria-label="+" onClick={() => setCount((c) => Math.min(20, c + 1))}>
                  +
                </Button>
              </div>
            </Field>
          )}
          {(kind === 'running_too_long' || kind === 'stopped_early') && (
            <Field label={kind === 'running_too_long' ? t('maxMinutes') : t('expectedMinutes')}>
              <input type="number" inputMode="numeric" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={inputClass} />
            </Field>
          )}
          <div className="flex flex-col gap-2">
            <span className="text-lg font-semibold">{t('severity')}</span>
            <Segmented<Severity>
              label={t('severity')}
              value={severity}
              onChange={setSeverity}
              options={[
                { value: 'info', label: t('sev_opt_info') },
                { value: 'warning', label: t('sev_opt_warning') },
                { value: 'critical', label: t('sev_opt_critical') },
              ]}
            />
          </div>
          {draft && <p className="rounded-2xl bg-room p-4 text-lg font-semibold">“{describeRule(draft, h.names, lang)}”</p>}
          <Button type="submit" size="lg" loading={saving} disabled={!draft}>
            {t('saveRule')}
          </Button>
        </form>
      )}
    </Sheet>
  );
}

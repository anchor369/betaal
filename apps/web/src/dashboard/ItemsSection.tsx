import { useState } from 'react';
import { useAgo, useDuration, useI18n, type Key } from '../i18n';
import { updateMachine, type FullEventRow, type MachineRow, type SoundRow } from '../lib/data';
import { isOnline, type DeviceRow } from '../lib/home';
import { costOf, machineUsage, WATT_PRESETS } from './usage';

const HEARD_FRESH_MS = 5 * 60_000;

export function ItemsSection({
  sounds,
  machines,
  devices,
  today,
  monthMachine,
  tariff,
  now,
  tz,
  onChanged,
}: {
  sounds: SoundRow[];
  machines: MachineRow[];
  devices: DeviceRow[];
  today: FullEventRow[];
  monthMachine: FullEventRow[];
  tariff: number;
  now: number;
  tz: number;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const ago = useAgo();
  const dur = useDuration();
  const deviceOf = (id: string | null) => devices.find((d) => d.id === id);

  const offlineNote = (deviceId: string | null) => {
    const d = deviceOf(deviceId);
    if (!d) return null;
    return isOnline(d.last_seen, now) ? null : (
      <p className="mt-2 rounded-lg bg-diya/15 p-2 text-sm font-bold text-diya">⚠ {t('deviceIsOffline', { name: d.name })}</p>
    );
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="items-h">
      <h2 id="items-h" className="text-xl font-bold">
        {t('itemsTitle')}
      </h2>
      {sounds.length + machines.length === 0 && <p className="rounded-2xl bg-dusk p-5 text-ash">{t('itemsEmpty')}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {sounds.map((s) => {
          const mine = today.filter((e) => e.type === 'sound' && e.ref_id === s.id);
          const last = mine.length ? Date.parse(mine[mine.length - 1]!.ts) : null;
          const fresh = last !== null && now - last < HEARD_FRESH_MS;
          return (
            <article key={s.id} className="rounded-2xl bg-dusk p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-xl font-bold">🔔 {s.name}</h3>
                  <p className="text-sm text-ash">{t('onDevice', { name: deviceOf(s.device_id)?.name ?? '—' })}</p>
                </div>
                <span className={`whitespace-nowrap rounded-full px-3 py-1 font-bold ${fresh ? 'bg-ghost text-night' : 'bg-night text-ash'}`}>
                  {t('heardToday', { n: mine.length })}
                </span>
              </div>
              <p className="mt-2">{last ? t('lastHeard', { ago: ago(last, now) }) : t('neverHeard')}</p>
              {offlineNote(s.device_id)}
            </article>
          );
        })}
        {machines.map((m) => (
          <MachineCard
            key={m.id}
            m={m}
            usage={machineUsage(monthMachine, m.id, now, tz)}
            deviceName={deviceOf(m.device_id)?.name ?? '—'}
            tariff={tariff}
            now={now}
            dur={dur}
            offline={offlineNote(m.device_id)}
            onChanged={onChanged}
          />
        ))}
      </div>
    </section>
  );
}

function MachineCard({
  m,
  usage,
  deviceName,
  tariff,
  now,
  dur,
  offline,
  onChanged,
}: {
  m: MachineRow;
  usage: ReturnType<typeof machineUsage>;
  deviceName: string;
  tariff: number;
  now: number;
  dur: (ms: number) => string;
  offline: React.ReactNode;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [custom, setCustom] = useState(String(m.rated_watts ?? ''));
  const run = usage.state === 'RUNNING';
  const costToday = costOf(usage.minutesToday, m.rated_watts, tariff);
  const costMonth = costOf(usage.minutesMonth, m.rated_watts, tariff);

  const setWatts = async (w: number | null) => {
    await updateMachine(m.id, { rated_watts: w });
    setEditing(false);
    onChanged();
  };

  return (
    <article className="rounded-2xl bg-dusk p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xl font-bold">⚙ {m.name}</h3>
          <p className="text-sm text-ash">{t('onDevice', { name: deviceName })}</p>
        </div>
        <span className={`whitespace-nowrap rounded-full px-3 py-1 font-bold ${run ? 'bg-diya text-night' : 'bg-night text-ash'}`}>
          {run ? `▶ ${t('running')}` : `■ ${t('idle')}`}
        </span>
      </div>
      {usage.since && <p className="mt-1 text-ash">{t('forDuration', { d: dur(now - usage.since) })}</p>}
      <p className="mt-2">{t('runsToday', { runs: usage.runsToday, min: dur(usage.minutesToday * 60_000) })}</p>
      {costToday ? (
        <p className="mt-1">
          {t('costToday', { rs: costToday.rupees.toFixed(2), kwh: costToday.kwh })} · {t('costMonth', { rs: costMonth!.rupees.toFixed(2) })}{' '}
          <span className="rounded bg-night px-1 text-xs uppercase text-ash">{t('estimate')}</span>
        </p>
      ) : null}
      {editing ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {WATT_PRESETS.map((p) => (
            <button key={p.key} type="button" onClick={() => void setWatts(p.watts)} className="h-11 rounded-lg border border-ash/40 px-3 text-sm">
              {t(p.key as Key)} · {p.watts} W
            </button>
          ))}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const w = Number(custom);
              void setWatts(Number.isFinite(w) && w > 0 ? Math.round(w) : null);
            }}
          >
            <input
              type="number"
              min={1}
              max={10000}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              aria-label={t('custom')}
              placeholder="W"
              className="h-11 w-24 rounded-lg bg-night px-2 text-mist"
            />
            <button type="submit" className="h-11 rounded-lg bg-ghost px-3 font-bold text-night">
              {t('save')}
            </button>
          </form>
        </div>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="mt-2 h-11 text-sm text-ash underline">
          {m.rated_watts ? `${t('ratedWatts')}: ${t('watts', { n: m.rated_watts })}` : t('setWatts')}
        </button>
      )}
      {offline}
    </article>
  );
}

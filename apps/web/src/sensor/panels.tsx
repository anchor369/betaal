import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { removeDevice, type HeartbeatStatus, type SensorIdentity } from '../lib/home';
import { pendingCount, queue } from '../lib/outbox';
import { thresholdsFrom } from './useDetector';

/** Teach / calibrate / diagnostics panels of a Betaal phone (shown inside sheets). */

export function TeachPanel({
  capture,
  onSave,
  existingName,
  initialName,
}: {
  capture: () => Promise<Float32Array | null>;
  onSave: (name: string, samples: Float32Array[]) => Promise<void>;
  /** Name suggested by the dashboard ("teach Doorbell on the Kitchen Betaal"). */
  initialName?: string;
  /** Adding samples to a sound the home already knows: one recording is enough. */
  existingName?: string;
}) {
  const { t } = useI18n();
  const need = existingName ? 1 : 3;
  const [name, setName] = useState(existingName ?? initialName ?? '');
  const [samples, setSamples] = useState<Float32Array[]>([]);
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const record = async () => {
    setRecording(true);
    setMsg('');
    const emb = await capture();
    setRecording(false);
    if (!emb) {
      setMsg(t('teachNoAudio'));
      return;
    }
    const next = [...samples, emb];
    setSamples(next);
    if (next.length < need) {
      setMsg(t('teachGotSample', { n: next.length }));
      return;
    }
    setSaving(true);
    try {
      await onSave(name.trim(), next);
    } catch (e) {
      setMsg(t('saveFailed', { msg: (e as Error).message }));
      setSamples([]);
    }
    setSaving(false);
  };

  return (
    <section className="flex flex-col gap-4">
      {!existingName && (
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('teachName')}</span>
        <input
          value={name}
          disabled={samples.length > 0}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('teachNamePh')}
          maxLength={40}
          className="h-12 rounded-xl border-2 border-wall bg-night px-4 text-lg text-mist placeholder:text-ash/60"
        />
      </label>
      )}
      <p className="text-lg text-ash">{existingName ? t('teachMoreIntro', { name: existingName }) : t('teachIntro')}</p>
      <div className="flex gap-2" aria-hidden="true">
        {Array.from({ length: need }, (_, i) => i).map((i) => (
          <span key={i} className={`h-3 flex-1 rounded-full ${i < samples.length ? 'bg-ghost' : 'bg-night'}`} />
        ))}
      </div>
      <button
        type="button"
        disabled={!name.trim() || recording || saving}
        onClick={() => void record()}
        className={`h-16 press rounded-2xl text-xl font-bold disabled:opacity-40 ${recording ? 'animate-pulse bg-sindoor text-night' : 'bg-ghost text-night'}`}
      >
        {recording ? t('teachRecording') : saving ? '…' : existingName ? t('teachRecordOne') : t('teachRecord', { n: Math.min(3, samples.length + 1) })}
      </button>
      {msg && (
        <p role="status" className="font-bold">
          {msg}
        </p>
      )}
    </section>
  );
}

export function CalibratePanel({
  motion,
  rms,
  startMotion,
  measure,
  onSave,
}: {
  motion: 'off' | 'on' | 'denied' | 'unsupported';
  rms: number | null;
  startMotion: () => Promise<void>;
  measure: (ms?: number) => Promise<number | null>;
  onSave: (name: string, th: { on: number; off: number }) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [idle, setIdle] = useState<number | null>(null);
  const [busy, setBusy] = useState<'idle' | 'run' | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (motion === 'off') void startMotion();
  }, [motion, startMotion]);

  const go = async (which: 'idle' | 'run') => {
    setBusy(which);
    setMsg('');
    const v = await measure(10_000);
    setBusy(null);
    if (v === null) return;
    if (which === 'idle') {
      setIdle(v);
      return;
    }
    const th = idle === null ? null : thresholdsFrom(idle, v);
    if (!th) {
      setMsg(t('calibTooClose'));
      setIdle(null);
      return;
    }
    try {
      await onSave(name.trim(), th);
    } catch (e) {
      setMsg(t('saveFailed', { msg: (e as Error).message }));
    }
  };

  return (
    <section className="flex flex-col gap-4">
      {motion === 'denied' && <p className="rounded-xl bg-sindoor/20 p-3">{t('motionDenied')}</p>}
      {motion === 'unsupported' && <p className="rounded-xl bg-sindoor/20 p-3">{t('motionUnsupported')}</p>}
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('calibName')}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('calibNamePh')}
          maxLength={40}
          className="h-12 rounded-xl border-2 border-wall bg-night px-4 text-lg text-mist placeholder:text-ash/60"
        />
      </label>
      <p className="text-ash">{t('calibIntro')}</p>
      {rms !== null && <p className="font-mono text-sm text-ash">{t('vibration', { v: rms.toFixed(3) })}</p>}
      <button
        type="button"
        disabled={!name.trim() || busy !== null || motion !== 'on'}
        onClick={() => void go('idle')}
        className={`press h-16 rounded-2xl px-3 text-lg font-bold disabled:opacity-40 ${idle !== null ? 'bg-jade text-night' : 'bg-ghost text-night'}`}
      >
        {busy === 'idle' ? t('calibMeasuring') : `${idle !== null ? '✓ ' : ''}${t('calibIdleBtn')}`}
      </button>
      <button
        type="button"
        disabled={idle === null || busy !== null}
        onClick={() => void go('run')}
        className="press h-16 rounded-2xl bg-ghost px-3 text-lg font-bold text-night disabled:opacity-40"
      >
        {busy === 'run' ? t('calibMeasuring') : t('calibRunBtn')}
      </button>
      {msg && (
        <p role="alert" className="font-bold text-diya">
          {msg}
        </p>
      )}
    </section>
  );
}

export function Diagnostics({
  identity,
  beat,
  pending,
  onReset,
}: {
  identity: SensorIdentity;
  beat: HeartbeatStatus | null;
  pending: number;
  onReset: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const sendTest = async () => {
    await queue('events', {
      id: crypto.randomUUID(),
      home_id: identity.homeId,
      device_id: identity.deviceId,
      type: 'test',
      ref_id: identity.deviceId,
      ts: new Date().toISOString(),
    });
    setSending(true);
    let left = await pendingCount();
    for (let i = 0; i < 20 && left > 0; i++) {
      await new Promise((r) => window.setTimeout(r, 250));
      left = await pendingCount();
    }
    setSending(false);
    if (left === 0) setSentAt(new Date().toLocaleTimeString());
  };

  const unpair = async () => {
    setBusy(true);
    try {
      await removeDevice(identity.deviceId);
    } catch {
      /* offline or already removed: forget locally anyway */
    }
    setBusy(false);
    await onReset();
  };

  return (
    <div className="flex flex-col gap-2 border-t border-ash/20 pt-3 text-sm">
      <button type="button" disabled={sending} onClick={() => void sendTest()} className="h-11 rounded-lg border border-ash/40 font-bold disabled:opacity-50">
        {sending ? t('sending') : t('testEvent')}
      </button>
      {sentAt && <p className="font-bold text-jade">{t('testSaved', { time: sentAt })}</p>}
      <p className="text-ash">{pending > 0 ? t('waitingSync', { n: pending }) : t('synced')}</p>
      <p className={beat && !beat.ok ? 'font-bold text-sindoor' : 'text-ash'}>
        {beat === null ? '…' : beat.ok ? t('heartbeatOk', { time: new Date(beat.at).toLocaleTimeString() }) : t('heartbeatFail', { msg: beat.message })}
      </p>
      {confirm ? (
        <div className="flex flex-col gap-2 rounded-xl bg-night p-3">
          <p className="font-bold">{t('unpairConfirm', { name: identity.name })}</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void unpair()} className="h-11 rounded-lg bg-sindoor px-4 font-bold text-night">
              {t('unpair')}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="h-11 rounded-lg border border-ash px-4">
              {t('cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirm(true)} className="h-11 text-left text-ash underline">
          {t('unpair')}
        </button>
      )}
    </div>
  );
}

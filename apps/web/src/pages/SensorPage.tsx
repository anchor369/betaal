import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  forgetSensor,
  joinHome,
  removeDevice,
  savedSensor,
  startHeartbeat,
  type HeartbeatStatus,
  type SensorIdentity,
} from '../lib/home';
import { clearOutbox, pendingCount, queue, startOutbox } from '../lib/outbox';
import { supabaseConfigured } from '../lib/supabase';
import { SetupNeeded } from './SetupNeeded';

const ERRORS: Record<string, string> = {
  invalid: "That code doesn't exist. Check it, or scan the QR again.",
  used: 'That code was already used. Tap "Add a Betaal" on the dashboard for a new one.',
  expired: 'That code expired (codes last 10 minutes). Tap "Add a Betaal" for a new one.',
  auth: 'Could not sign in. Is anonymous sign-in enabled in Supabase?',
  unknown: 'Something went wrong. Try again.',
};

/**
 * /s: pairs this phone (?pair=CODE), then becomes the sensor screen.
 * Scanning a new code on an already-paired phone reconnects the same device instead of adding a new one.
 */
export default function SensorPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState<SensorIdentity | null>(() => savedSensor());
  const [code, setCode] = useState(() => (params.get('pair') ?? '').toUpperCase());
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(0);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ count: number; at: string } | null>(null);
  const [beat, setBeat] = useState<HeartbeatStatus | null>(null);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const autoRepairDone = useRef(false);

  // Already paired and opened from a new QR: reconnect with that code (same device, same name).
  useEffect(() => {
    const pairCode = params.get('pair');
    if (!supabaseConfigured || !identity || !pairCode || autoRepairDone.current) return;
    autoRepairDone.current = true;
    setBusy(true);
    void joinHome(pairCode.trim().toUpperCase(), '').then((result) => {
      setBusy(false);
      navigate('/s', { replace: true });
      if ('error' in result) {
        setNote(`Kept the existing pairing. ${ERRORS[result.error] ?? ERRORS.unknown!}`);
        return;
      }
      setIdentity(result);
      setNote(`Reconnected as ${result.name}`);
    });
  }, [identity, params, navigate]);

  // Heartbeat + outbox while this phone is a paired sensor
  useEffect(() => {
    if (!identity) return;
    const stopBeat = startHeartbeat(identity.deviceId, setBeat);
    const stopOutbox = startOutbox();
    const id = window.setInterval(() => void pendingCount().then(setPending), 2_000);
    return () => {
      stopBeat();
      stopOutbox();
      window.clearInterval(id);
    };
  }, [identity]);

  if (!supabaseConfigured) return <SetupNeeded />;

  const pair = async () => {
    setBusy(true);
    setError('');
    const result = await joinHome(code.trim().toUpperCase(), name.trim());
    setBusy(false);
    if ('error' in result) {
      setError(ERRORS[result.error] ?? ERRORS.unknown!);
      return;
    }
    setIdentity(result);
    navigate('/s', { replace: true });
  };

  /** Forget the pairing on this phone (and drop unsent events, which would be rejected now). */
  const resetLocal = async () => {
    await clearOutbox();
    forgetSensor();
    setIdentity(null);
    setBeat(null);
    setSent(null);
    setNote('');
    setConfirmUnpair(false);
    setCode('');
  };

  const unpair = async () => {
    if (!identity) return;
    setBusy(true);
    try {
      await removeDevice(identity.deviceId);
    } catch {
      // Offline or already removed: forget locally anyway; the owner can remove it from the dashboard.
    }
    setBusy(false);
    await resetLocal();
  };

  const sendTestEvent = async () => {
    if (!identity) return;
    await queue('events', {
      id: crypto.randomUUID(),
      home_id: identity.homeId,
      device_id: identity.deviceId,
      type: 'test',
      ref_id: identity.deviceId,
      ts: new Date().toISOString(),
    });
    setSending(true);
    // Wait up to 5 s for the outbox to confirm the write, so the button shows a result.
    let left = await pendingCount();
    for (let i = 0; i < 20 && left > 0; i++) {
      await new Promise((r) => window.setTimeout(r, 250));
      left = await pendingCount();
    }
    setPending(left);
    setSending(false);
    if (left === 0) {
      setSent((prev) => ({ count: (prev?.count ?? 0) + 1, at: new Date().toLocaleTimeString() }));
    }
  };

  if (!identity) {
    return (
      <main className="min-h-screen bg-night px-5 py-8 font-body text-mist">
        <div className="mx-auto flex max-w-md flex-col gap-4">
          <h1 className="font-heading text-3xl font-bold text-ghost">Make this phone a Betaal</h1>
          <p className="text-ash">On the dashboard, tap "Add a Betaal" and scan the QR code, or type the 6-character code here.</p>
          <label className="flex flex-col gap-1">
            <span className="text-ash">Pairing code</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              className="h-14 rounded-xl bg-dusk px-4 font-mono text-3xl tracking-[0.3em] text-mist"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-ash">Name for this phone (optional)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kitchen. Blank gives Betaal 1, 2, 3…"
              maxLength={40}
              className="h-12 rounded-xl bg-dusk px-4 text-mist placeholder:text-ash/60"
            />
          </label>
          <button type="button" disabled={busy || code.trim().length !== 6} onClick={() => void pair()} className="h-14 rounded-xl bg-ghost text-xl font-bold text-night disabled:opacity-40">
            {busy ? 'Pairing…' : 'Pair this phone'}
          </button>
          {error && (
            <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
              {error}
            </p>
          )}
        </div>
      </main>
    );
  }

  const removed = beat !== null && !beat.ok && beat.lost;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-night px-5 text-center font-body text-mist">
      <p className="text-xl text-ash">{identity.name}</p>
      {removed ? (
        <>
          <p className="font-heading text-5xl font-bold text-sindoor">Removed</p>
          <p className="max-w-sm text-ash">This phone was removed from the home on the dashboard. Pair it again to use it as a Betaal.</p>
          <button type="button" onClick={() => void resetLocal()} className="h-14 rounded-xl bg-ghost px-6 text-lg font-bold text-night">
            Pair this phone again
          </button>
        </>
      ) : (
        <>
          <p className="font-heading text-6xl font-bold text-ghost">{busy ? 'Reconnecting…' : 'Paired'}</p>
          {note && (
            <p role="status" className="rounded-xl bg-dusk px-4 py-2 font-bold text-jade">
              {note}
            </p>
          )}
          <p className="max-w-sm text-ash">This phone is connected to your home and sends a heartbeat every 30 seconds. The listening screen arrives with the rule engine.</p>
          <p className="max-w-sm rounded-xl bg-dusk p-3 text-sm text-ash">
            Keep this screen open and the phone on charge. Android pauses minimised tabs, so the dashboard shows OFFLINE until you come back here.
          </p>
          <button
            type="button"
            disabled={sending}
            onClick={() => void sendTestEvent()}
            className="h-14 rounded-xl border-2 border-ghost px-6 text-lg font-bold text-ghost transition active:scale-95 disabled:opacity-50"
          >
            {sending ? 'Sending…' : 'Send a test event'}
          </button>
          <p role="status" className={pending > 0 ? 'font-bold text-diya' : sent ? 'font-bold text-jade' : 'text-ash'}>
            {pending > 0
              ? `${pending} event(s) waiting to sync. They will send when the internet is back.`
              : sent
                ? `✓ Test event saved at ${sent.at} (${sent.count} this session)`
                : 'All events synced'}
          </p>
          <p role="status" className={`text-sm ${beat && !beat.ok ? 'font-bold text-sindoor' : 'text-ash'}`}>
            {beat === null
              ? 'Heartbeat: connecting…'
              : beat.ok
                ? `Heartbeat ✓ ${new Date(beat.at).toLocaleTimeString()}`
                : `Heartbeat failed: ${beat.message}`}
          </p>
          {confirmUnpair ? (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-dusk p-4">
              <p className="font-bold">Unpair {identity.name}? It disappears from the dashboard.</p>
              <div className="flex gap-3">
                <button type="button" disabled={busy} onClick={() => void unpair()} className="h-11 rounded-xl bg-sindoor px-4 font-bold text-night disabled:opacity-50">
                  Unpair
                </button>
                <button type="button" onClick={() => setConfirmUnpair(false)} className="h-11 rounded-xl border border-ash px-4 text-mist">
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmUnpair(true)} className="text-sm text-ash underline">
              Unpair this phone
            </button>
          )}
        </>
      )}
      <Link to="/spike" className="text-ash underline">
        Open the test page
      </Link>
      <p className="text-xs text-ash/60">Build {__BUILD_ID__}</p>
    </main>
  );
}

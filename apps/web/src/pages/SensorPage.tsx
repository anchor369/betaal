import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { joinHome, savedSensor, startHeartbeat, type SensorIdentity } from '../lib/home';
import { pendingCount, queue, startOutbox } from '../lib/outbox';
import { supabaseConfigured } from '../lib/supabase';
import { SetupNeeded } from './SetupNeeded';

const ERRORS: Record<string, string> = {
  invalid: "That code doesn't exist. Check it, or scan the QR again.",
  used: 'That code was already used. Tap "Add a Betaal" on the dashboard for a new one.',
  expired: 'That code expired (codes last 10 minutes). Tap "Add a Betaal" for a new one.',
  auth: 'Could not sign in. Is anonymous sign-in enabled in Supabase?',
  unknown: 'Something went wrong. Try again.',
};

/** /s — pairs this phone (?pair=CODE), then becomes the sensor screen. */
export default function SensorPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState<SensorIdentity | null>(() => savedSensor());
  const [code, setCode] = useState(() => (params.get('pair') ?? '').toUpperCase());
  const [name, setName] = useState('Betaal 1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(0);

  // Heartbeat + outbox while this phone is a paired sensor
  useEffect(() => {
    if (!identity) return;
    const stopBeat = startHeartbeat(identity.deviceId);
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
    const result = await joinHome(code.trim().toUpperCase(), name.trim() || 'Betaal 1');
    setBusy(false);
    if ('error' in result) {
      setError(ERRORS[result.error] ?? ERRORS.unknown!);
      return;
    }
    setIdentity(result);
    navigate('/s', { replace: true });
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
    setPending(await pendingCount());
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
            <span className="text-ash">Name for this phone</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="h-12 rounded-xl bg-dusk px-4 text-mist" />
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

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-night px-5 text-center font-body text-mist">
      <p className="text-xl text-ash">{identity.name}</p>
      <p className="font-heading text-6xl font-bold text-ghost">Paired</p>
      <p className="max-w-sm text-ash">This phone is connected to your home and sends a heartbeat every 30 seconds. The listening screen arrives with the rule engine.</p>
      <button type="button" onClick={() => void sendTestEvent()} className="h-14 rounded-xl border-2 border-ghost px-6 text-lg font-bold text-ghost">
        Send a test event
      </button>
      <p className="text-ash">{pending === 0 ? 'All events synced' : `${pending} event(s) waiting to sync`}</p>
      <Link to="/spike" className="text-ash underline">
        Open the test page
      </Link>
    </main>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import {
  createPairCode,
  getOrCreateHome,
  isOnline,
  listDevices,
  listRecentEvents,
  pairUrl,
  watchDevices,
  watchEvents,
  type DeviceRow,
  type EventRow,
} from '../lib/home';
import { supabaseConfigured } from '../lib/supabase';
import { SetupNeeded } from './SetupNeeded';

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function describeEvent(e: EventRow): string {
  if (e.type === 'test') return 'Test event';
  return e.state ? `${e.type}: ${e.state}` : e.type;
}

/** Fallback refresh in case a realtime message is missed. */
const POLL_MS = 20_000;

interface Pairing {
  code: string;
  expiresAt: number;
  qr: string;
}

/** Dashboard home (first slice of spec 05): creates the home, pairs phones, shows which are online. */
export default function HomePage() {
  const [homeId, setHomeId] = useState<string | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [events, setEvents] = useState<EventRow[]>([]);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [justPaired, setJustPaired] = useState<string | null>(null);
  const knownIds = useRef<Set<string> | null>(null);

  const refresh = useCallback(async (h: string) => {
    try {
      setDevices(await listDevices(h));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let stop = () => {};
    let cancelled = false;
    getOrCreateHome()
      .then((h) => {
        if (cancelled) return;
        setHomeId(h);
        void refresh(h);
        listRecentEvents(h)
          .then(setEvents)
          .catch(() => {});
        const unwatchDevices = watchDevices(h, () => void refresh(h), setLive);
        const unwatchEvents = watchEvents(h, (row) => {
          setEvents((prev) => [row, ...prev.filter((e) => e.id !== row.id)].slice(0, 10));
          setFreshId(row.id);
          window.setTimeout(() => setFreshId((id) => (id === row.id ? null : id)), 3_000);
          void refresh(h); // an event also means the sensor is alive
        });
        const poll = window.setInterval(() => void refresh(h), POLL_MS);
        const onVisible = () => {
          if (document.visibilityState === 'visible') void refresh(h);
        };
        document.addEventListener('visibilitychange', onVisible);
        stop = () => {
          unwatchDevices();
          unwatchEvents();
          window.clearInterval(poll);
          document.removeEventListener('visibilitychange', onVisible);
        };
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
      stop();
    };
  }, [refresh]);

  // Close the QR panel as soon as a new phone pairs.
  useEffect(() => {
    const ids = devices.filter((d) => d.kind === 'sensor').map((d) => d.id);
    if (!pairing) {
      knownIds.current = null;
      return;
    }
    if (knownIds.current === null) {
      knownIds.current = new Set(ids);
      return;
    }
    const added = devices.find((d) => d.kind === 'sensor' && !knownIds.current!.has(d.id));
    if (added) {
      setPairing(null);
      setJustPaired(added.name);
      window.setTimeout(() => setJustPaired(null), 6_000);
    }
  }, [devices, pairing]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  const addBetaal = async () => {
    if (!homeId) return;
    setError('');
    try {
      const { code, expiresAt } = await createPairCode(homeId);
      const qr = await QRCode.toDataURL(pairUrl(code), { margin: 1, width: 320, color: { dark: '#0E0B1F', light: '#E9E6FF' } });
      knownIds.current = new Set(devices.filter((d) => d.kind === 'sensor').map((d) => d.id));
      setPairing({ code, expiresAt, qr });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!supabaseConfigured) return <SetupNeeded />;

  const secondsLeft = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0;
  const sensors = devices.filter((d) => d.kind === 'sensor');
  const nameOf = (id: string | null) => devices.find((d) => d.id === id)?.name ?? 'Unknown phone';

  return (
    <main className="min-h-screen bg-night px-5 py-8 font-body text-mist">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <header>
          <h1 className="font-heading text-4xl font-bold text-ghost">Betaal</h1>
          <p className="text-ash">Your home's friendly ghost listens so you don't have to.</p>
          <p className="mt-1 text-sm text-ash">{live ? '● Live updates on' : '○ Connecting… (refreshing every 20 s)'}</p>
        </header>

        {justPaired && (
          <p role="status" className="rounded-xl bg-jade/20 p-3 font-bold text-jade">
            ✓ {justPaired} paired
          </p>
        )}

        <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">Your Betaals</h2>
            <button type="button" onClick={() => void addBetaal()} disabled={!homeId} className="h-11 rounded-xl bg-ghost px-4 font-bold text-night disabled:opacity-40">
              Add a Betaal
            </button>
          </div>

          {sensors.length === 0 && !pairing && (
            <p className="text-ash">No phone paired yet. Tap "Add a Betaal" and scan the code with your old phone.</p>
          )}

          <ul className="flex flex-col gap-2">
            {sensors.map((d) => {
              const online = isOnline(d.last_seen, now);
              return (
                <li key={d.id} className="flex items-center justify-between rounded-xl bg-night px-4 py-3">
                  <span className="flex flex-col">
                    <span className="font-bold">{d.name}</span>
                    <span className="text-sm text-ash">Last seen {ago(d.last_seen, now)}</span>
                  </span>
                  <span className={`flex items-center gap-2 font-bold ${online ? 'text-jade' : 'text-ash'}`}>
                    <span aria-hidden="true" className={`h-3 w-3 rounded-full ${online ? 'bg-jade' : 'bg-ash'}`} />
                    {online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        {pairing && (
          <section className="flex flex-col items-center gap-3 rounded-2xl bg-dusk p-5 text-center">
            <h2 className="text-xl font-bold">Scan with the old phone</h2>
            <img src={pairing.qr} alt={`Pairing QR code for code ${pairing.code}`} className="h-64 w-64 rounded-xl" />
            <p className="text-ash">Or open Betaal on that phone and type this code. The new phone appears in the list above once it pairs.</p>
            <p className="font-mono text-4xl font-bold tracking-[0.3em] text-ghost">{pairing.code}</p>
            <p className={secondsLeft > 0 ? 'text-ash' : 'font-bold text-sindoor'}>
              {secondsLeft > 0 ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` : 'Expired. Tap "Add a Betaal" for a new code.'}
            </p>
          </section>
        )}

        <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5">
          <h2 className="text-xl font-bold">Recent activity</h2>
          {events.length === 0 ? (
            <p className="text-ash">Nothing yet. Press "Send a test event" on a paired phone.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {events.map((e) => (
                <li
                  key={e.id}
                  className={`flex items-center justify-between rounded-xl px-4 py-3 transition-colors duration-700 ${
                    e.id === freshId ? 'bg-ghost/25' : 'bg-night'
                  }`}
                >
                  <span>
                    <span className="font-bold">{describeEvent(e)}</span>
                    <span className="text-ash"> · {nameOf(e.device_id)}</span>
                  </span>
                  <span className="text-sm text-ash">{new Date(e.ts).toLocaleTimeString()}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {error && (
          <p role="alert" className="rounded-xl bg-sindoor/20 p-3 text-mist">
            {error}
          </p>
        )}

        <nav className="flex gap-4 text-ash">
          <Link to="/s" className="underline">
            This phone is a sensor
          </Link>
          <Link to="/spike" className="underline">
            Test page
          </Link>
          <a href="?demo=alerts" className="underline">
            Alert demo
          </a>
        </nav>
        <p className="text-xs text-ash/60">Build {__BUILD_ID__}</p>
      </div>
    </main>
  );
}

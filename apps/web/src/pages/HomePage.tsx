import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { createPairCode, getOrCreateHome, isOnline, listDevices, pairUrl, watchDevices, type DeviceRow } from '../lib/home';
import { supabaseConfigured } from '../lib/supabase';
import { SetupNeeded } from './SetupNeeded';

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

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

  const refresh = useCallback(async (h: string) => {
    try {
      setDevices(await listDevices(h));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let unwatch = () => {};
    getOrCreateHome()
      .then((h) => {
        setHomeId(h);
        void refresh(h);
        unwatch = watchDevices(h, () => void refresh(h));
      })
      .catch((e: Error) => setError(e.message));
    return () => unwatch();
  }, [refresh]);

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
      setPairing({ code, expiresAt, qr });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!supabaseConfigured) return <SetupNeeded />;

  const secondsLeft = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0;
  const sensors = devices.filter((d) => d.kind === 'sensor');

  return (
    <main className="min-h-screen bg-night px-5 py-8 font-body text-mist">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <header>
          <h1 className="font-heading text-4xl font-bold text-ghost">Betaal</h1>
          <p className="text-ash">Your home's friendly ghost listens so you don't have to.</p>
        </header>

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
      </div>
    </main>
  );
}

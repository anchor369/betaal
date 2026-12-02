import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAlerts } from '../alerts';
import { useI18n } from '../i18n';
import { isOnline, type DeviceRow } from '../lib/home';
import { haptic, MiniGhost } from '../ui';
import { machineUsage } from '../dashboard/usage';
import { useHome } from './HomeData';

type RoomMood = 'alarm' | 'lit' | 'dim' | 'asleep';

interface RoomView {
  device: DeviceRow;
  mood: RoomMood;
  lines: { text: string; strong?: boolean }[];
}

const RECENT_MS = 5 * 60_000;
const VISIT_MS = 7_000;

/**
 * The home screen's centrepiece: the home as a lit house at night. Each Betaal is a room;
 * its window glows when something there is active and flashes during an alert. The ghost
 * floats on the roof and flies to the room where something was just heard.
 */
export function Dollhouse({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { sensors, machines, today, monthMachine, alerts, now, names, lastEvent, home } = useHome();
  const { queue } = useAlerts();

  const rooms = useMemo<RoomView[]>(() => {
    return sensors.map((d) => {
      const online = isOnline(d.last_seen, now);
      const heardHere = today.filter((e) => e.device_id === d.id && e.type === 'sound');
      const lastHeard = heardHere[heardHere.length - 1];
      const myMachines = machines.filter((m) => m.device_id === d.id);
      const running = myMachines.filter((m) => machineUsage(monthMachine, m.id, now, -new Date().getTimezoneOffset()).state === 'RUNNING');
      const alarm =
        queue.some((a) => a.roomId === d.id) || alerts.some((a) => !a.acknowledged_at && a.device_id === d.id && now - Date.parse(a.ts) < 30 * 60_000);
      const recent = lastHeard && now - Date.parse(lastHeard.ts) < RECENT_MS;
      const lines: RoomView['lines'] = [];
      for (const m of running) lines.push({ text: t('roomRunning', { name: m.name }), strong: true });
      if (lastHeard) lines.push({ text: t('roomHeard', { name: names[lastHeard.ref_id] ?? '?', n: heardHere.length }) });
      for (const m of myMachines.filter((x) => !running.includes(x)).slice(0, 1)) lines.push({ text: t('roomIdle', { name: m.name }) });
      if (lines.length === 0) lines.push({ text: online ? t('roomQuiet') : t('roomAsleep') });
      const mood: RoomMood = alarm ? 'alarm' : !online ? 'asleep' : running.length || recent ? 'lit' : 'dim';
      return { device: d, mood, lines };
    });
  }, [sensors, today, machines, monthMachine, alerts, queue, now, names, t]);

  // ── Ghost flight ──────────────────────────────────────────────────────────
  const houseRef = useRef<HTMLDivElement>(null);
  const roomRefs = useRef(new Map<string, HTMLElement>());
  const [target, setTarget] = useState<string | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [peek, setPeek] = useState(false);

  // Fly to the room of the newest event for a few seconds; stay in an alarmed room.
  useEffect(() => {
    if (!lastEvent?.device_id) return;
    setTarget(lastEvent.device_id);
    setPeek(true);
    const id = window.setTimeout(() => setPeek(false), VISIT_MS);
    return () => window.clearTimeout(id);
  }, [lastEvent]);
  const alarmRoom = rooms.find((r) => r.mood === 'alarm')?.device.id ?? null;
  const goal = alarmRoom ?? (peek ? target : null);

  useLayoutEffect(() => {
    const place = () => {
      const house = houseRef.current;
      if (!house) return;
      const hb = house.getBoundingClientRect();
      const el = goal ? roomRefs.current.get(goal) : null;
      if (el) {
        const rb = el.getBoundingClientRect();
        setPos({ x: rb.right - hb.left - 70, y: rb.bottom - hb.top - 82 });
      } else {
        setPos({ x: hb.width / 2 - 34, y: compact ? -6 : 4 });
      }
    };
    place();
    const ro = new ResizeObserver(place);
    if (houseRef.current) ro.observe(houseRef.current);
    return () => ro.disconnect();
  }, [goal, rooms.length, compact]);

  const [wiggle, setWiggle] = useState(false);

  return (
    <div className="relative mx-auto w-full max-w-3xl" ref={houseRef}>
      {/* Roof */}
      <svg viewBox="0 0 400 70" preserveAspectRatio="none" className="block h-14 w-full sm:h-20" aria-hidden="true">
        <path d="M6 69 200 4l194 65Z" fill="#2A2B66" />
        <rect x="292" y="16" width="26" height="36" fill="#2A2B66" />
      </svg>
      <div
        role="list"
        aria-label={t('roomsLabel', { home: home?.name ?? '' })}
        className="grid grid-cols-2 gap-2 rounded-b-3xl bg-wall p-2 sm:gap-3 sm:p-3"
      >
        {rooms.map((r, i) => (
          <Link
            role="listitem"
            key={r.device.id}
            to={`/device/${r.device.id}`}
            onClick={() => haptic()}
            ref={(el) => {
              if (el) roomRefs.current.set(r.device.id, el);
              else roomRefs.current.delete(r.device.id);
            }}
            aria-label={`${r.device.name}: ${r.lines.map((l) => l.text).join(', ')}${r.mood === 'alarm' ? `, ${t('roomAlarm')}` : ''}`}
            className={`press focus-ring relative flex min-h-[150px] flex-col gap-1 overflow-hidden rounded-2xl p-3 text-left transition-colors duration-500 sm:min-h-[180px] ${
              rooms.length % 2 === 1 && i === rooms.length - 1 ? 'col-span-2 min-h-[110px] sm:min-h-[130px]' : ''
            } ${
              r.mood === 'alarm'
                ? 'window-alarm text-sky'
                : r.mood === 'lit'
                  ? 'window-glow bg-lamp text-sky'
                  : r.mood === 'asleep'
                    ? 'bg-deep text-haze'
                    : 'bg-room text-moon'
            }`}
          >
            {/* window cross */}
            <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 ${r.mood === 'lit' || r.mood === 'alarm' ? 'bg-wall/30' : 'bg-wall/60'}`} />
            <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 ${r.mood === 'lit' || r.mood === 'alarm' ? 'bg-wall/30' : 'bg-wall/60'}`} />
            <span className="relative text-sm font-extrabold uppercase tracking-wider">{r.device.name}</span>
            {r.lines.map((l, j) => (
              <span key={j} className={`relative text-base leading-snug ${l.strong ? 'font-bold' : 'font-medium'}`}>
                {l.text}
              </span>
            ))}
            {r.mood === 'asleep' && <span className="relative mt-auto text-sm font-bold">☾ {t('roomAsleepHint')}</span>}
          </Link>
        ))}
      </div>

      {/* The ghost */}
      <button
        type="button"
        aria-label={goal ? t('ghostInRoom', { room: rooms.find((r) => r.device.id === goal)?.device.name ?? '' }) : t('ghostOnRoof')}
        onClick={() => {
          haptic(20);
          setWiggle(true);
          window.setTimeout(() => setWiggle(false), 600);
        }}
        className="ghost-flight press absolute left-0 top-0 z-10"
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, transition: 'transform 700ms cubic-bezier(.3,1.3,.5,1)' }}
      >
        <span className={`block ${goal ? '' : 'ghost-bob'}`} style={{ transform: wiggle ? 'rotate(-12deg) scale(1.1)' : undefined, transition: 'transform 200ms' }}>
          <span className="block drop-shadow-[0_0_14px_rgba(143,232,200,0.7)]">
            <MiniGhost size={64} mouth={alarmRoom ? 'o' : 'smile'} />
          </span>
        </span>
      </button>
    </div>
  );
}

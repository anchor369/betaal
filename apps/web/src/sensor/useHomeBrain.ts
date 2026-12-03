import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  alertId,
  electBrain,
  fuse,
  initialEngineState,
  initialFusionState,
  machineTriggerKey,
  step,
  toEngineInput,
  type Alert,
  type DetectorEvent,
  type EngineState,
  type FusionState,
  type Rule,
} from '@betaal/core';
import { getHome, watchTable, type FullEventRow, type MachineRow } from '../lib/data';
import type { DeviceRow } from '../lib/home';
import { supabase } from '../lib/supabase';

/**
 * Spec 07 runtime: one phone (the brain) runs the rules for the whole home.
 *
 *  - Every Betaal elects the same brain from the devices list (`electBrain`, pure).
 *  - Each Betaal sends its detections and machine changes over Realtime Broadcast on
 *    `home:<homeId>`; the same rows also arrive through the outbox → `events` inserts, so a
 *    missed broadcast is still counted. Inputs are de-duplicated by event id.
 *  - The brain fuses sound detections (two phones, one whistle = one event), passes every input
 *    through `toEngineInput` (late events clamped, very late = timeline only) and runs `step()`
 *    for all rules. Alert ids are `alertId(ruleId, triggerKey)`, so two brains during a brief
 *    split produce the same id and the database keeps one.
 *  - Engine + fusion state is saved to `homes.engine_state` every 30 s and after each alert
 *    (`set_home_runtime`), and loaded by whichever phone becomes the brain next.
 * All times are server-aligned (`serverNow`), so phones with wrong clocks agree.
 */

export interface BrainInput {
  id: string; // event id (same id over Broadcast and in the events table)
  kind: 'sound' | 'machine';
  refId: string; // sound id or machine id
  deviceId: string;
  confidence: number | null;
  state: 'RUNNING' | 'IDLE' | null;
  ts: number; // server-aligned ms
}

export interface BrainAlert {
  id: string; // deterministic
  alert: Alert;
  rule: Rule;
  deviceId: string | null; // the Betaal that heard it (speaks)
}

interface Saved {
  engine: EngineState;
  fusion: FusionState;
}

const TICK_MS = 15_000;
const SAVE_MS = 30_000;
const ELECT_MS = 5_000;
const SEEN_MAX = 2_000;
const LOCAL_KEY = (homeId: string) => `betaal.brain.v1.${homeId}`;

function validSaved(v: unknown): v is Saved {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<Saved>;
  const e = s.engine as Partial<EngineState> | undefined;
  const f = s.fusion as Partial<FusionState> | undefined;
  return (
    !!e && typeof e.lastTs === 'number' && !!e.soundCounts && !!e.machineRuns && !!e.firedThisRun &&
    Object.values(e.firedThisRun).every((x) => typeof x === 'number') &&
    !!f && Array.isArray(f.clusters) && typeof f.latestTs === 'number'
  );
}

export function rowToInput(row: FullEventRow): BrainInput | null {
  if (!row.device_id) return null;
  const ts = Date.parse(row.ts);
  if (!Number.isFinite(ts)) return null;
  if (row.type === 'sound') return { id: row.id, kind: 'sound', refId: row.ref_id, deviceId: row.device_id, confidence: row.confidence ?? 0, state: null, ts };
  if (row.type === 'machine' && (row.state === 'RUNNING' || row.state === 'IDLE')) return { id: row.id, kind: 'machine', refId: row.ref_id, deviceId: row.device_id, confidence: null, state: row.state, ts };
  return null;
}

export function useHomeBrain(opts: {
  homeId: string;
  deviceId: string;
  devices: DeviceRow[];
  rules: Rule[];
  machines: MachineRow[];
  serverNow: () => number;
  onAlerts: (alerts: BrainAlert[]) => void;
}) {
  const { homeId, deviceId } = opts;
  const rulesRef = useRef(opts.rules);
  rulesRef.current = opts.rules;
  const machinesRef = useRef(opts.machines);
  machinesRef.current = opts.machines;
  const onAlertsRef = useRef(opts.onAlerts);
  onAlertsRef.current = opts.onAlerts;
  const nowRef = useRef(opts.serverNow);
  nowRef.current = opts.serverNow;

  // ── Election ──────────────────────────────────────────────────────────────
  const devicesRef = useRef(opts.devices);
  devicesRef.current = opts.devices;
  const [brainId, setBrainId] = useState<string | null>(null);
  const elect = useCallback(() => {
    const now = nowRef.current();
    const list = devicesRef.current.map((d) => ({
      id: d.id,
      kind: d.kind === 'sensor' ? ('sensor' as const) : ('dashboard' as const),
      // This phone is alive by definition, even if its row is a little stale.
      lastSeen: d.id === deviceId ? now : Date.parse(d.last_seen),
      createdAt: Date.parse(d.created_at ?? '') || Number.POSITIVE_INFINITY,
    }));
    if (!list.some((d) => d.id === deviceId)) list.push({ id: deviceId, kind: 'sensor', lastSeen: now, createdAt: Number.POSITIVE_INFINITY });
    setBrainId(electBrain(list, now));
  }, [deviceId]);
  useEffect(() => {
    elect();
    const id = window.setInterval(elect, ELECT_MS);
    return () => window.clearInterval(id);
  }, [elect]);
  const devicesKey = opts.devices.map((d) => `${d.id}:${d.last_seen}`).join(',');
  useEffect(() => elect(), [devicesKey, elect]);
  const isBrain = brainId === deviceId;
  const isBrainRef = useRef(isBrain);
  isBrainRef.current = isBrain;

  // ── State (loaded when this phone becomes the brain) ────────────────────
  const stateRef = useRef<Saved>({ engine: initialEngineState(), fusion: initialFusionState() });
  const loaded = useRef(false);
  const dirty = useRef(false);

  const save = useCallback(async () => {
    if (!isBrainRef.current || !loaded.current) return;
    const snapshot = stateRef.current;
    try {
      localStorage.setItem(LOCAL_KEY(homeId), JSON.stringify(snapshot));
    } catch {
      /* storage full */
    }
    dirty.current = false;
    await supabase()
      .rpc('set_home_runtime', { target_home: homeId, new_engine_state: snapshot, new_brain: deviceId })
      .then(({ error }) => {
        if (error) dirty.current = true; // retried at the next save tick
      });
  }, [homeId, deviceId]);

  useEffect(() => {
    if (!isBrain) {
      loaded.current = false;
      return;
    }
    let cancelled = false;
    (async () => {
      let saved: Saved | null = null;
      try {
        const home = (await getHome(homeId)) as unknown as { engine_state?: unknown };
        if (validSaved(home.engine_state)) saved = home.engine_state;
      } catch {
        /* offline: fall back to this phone's copy */
      }
      if (!saved) {
        try {
          const local = JSON.parse(localStorage.getItem(LOCAL_KEY(homeId)) ?? 'null') as unknown;
          if (validSaved(local)) saved = local;
        } catch {
          /* ignore */
        }
      }
      if (cancelled) return;
      stateRef.current = saved ?? { engine: initialEngineState(), fusion: initialFusionState() };
      loaded.current = true;
      void save();
    })();
    const saveId = window.setInterval(() => void save(), SAVE_MS);
    return () => {
      cancelled = true;
      window.clearInterval(saveId);
    };
  }, [isBrain, homeId, save]);

  // ── Feeding the engine ────────────────────────────────────────────────────
  const seen = useRef(new Map<string, true>());
  const markSeen = (id: string): boolean => {
    if (seen.current.has(id)) return false;
    seen.current.set(id, true);
    if (seen.current.size > SEEN_MAX) {
      const first = seen.current.keys().next().value;
      if (first !== undefined) seen.current.delete(first);
    }
    return true;
  };

  const runEngine = useCallback((input: DetectorEvent, triggerKeyFor: (a: Alert, rule: Rule, before: EngineState) => string, deviceFor: (a: Alert, rule: Rule) => string | null) => {
    const before = stateRef.current.engine;
    const admitted = toEngineInput(input, before.lastTs);
    if (!admitted) return; // more than MAX_LAG_MS late: timeline only
    const { state, alerts } = step(before, admitted, rulesRef.current);
    stateRef.current = { ...stateRef.current, engine: state };
    dirty.current = true;
    if (alerts.length === 0) return;
    const byId = new Map(rulesRef.current.map((r) => [r.id, r]));
    const out: BrainAlert[] = [];
    for (const a of alerts) {
      const rule = byId.get(a.ruleId);
      if (!rule) continue;
      out.push({ id: alertId(rule.id, triggerKeyFor(a, rule, before)), alert: a, rule, deviceId: deviceFor(a, rule) });
    }
    if (out.length) {
      onAlertsRef.current(out);
      void save();
    }
  }, [save]);

  const machineOwner = (machineId: string) => machinesRef.current.find((m) => m.id === machineId)?.device_id ?? null;
  const machineKey = (machineId: string, before: EngineState, fallbackTs: number) => {
    const run = before.machineRuns[machineId];
    return machineTriggerKey(machineId, run?.isRunning && run.runStartTs !== null ? run.runStartTs : fallbackTs);
  };

  /** Any input (own detector, Broadcast or events table). Non-brains ignore it. */
  const receive = useCallback((inp: BrainInput) => {
    if (!markSeen(inp.id) || !isBrainRef.current || !loaded.current) return;
    if (inp.kind === 'sound') {
      const r = fuse(stateRef.current.fusion, { soundId: inp.refId, deviceId: inp.deviceId, confidence: inp.confidence ?? 0, ts: inp.ts });
      stateRef.current = { ...stateRef.current, fusion: r.state };
      const ev = r.event;
      if (!ev) return; // joined an existing cluster: already counted
      runEngine(
        { kind: 'sound', soundId: ev.soundId, confidence: Math.min(1, Math.max(0, ev.confidence)), ts: Math.max(1, Math.round(ev.ts)), deviceId: ev.deviceId },
        () => ev.id,
        () => ev.bestDevice,
      );
      return;
    }
    if (!inp.state) return;
    runEngine(
      { kind: 'machine_state', machineId: inp.refId, state: inp.state, ts: Math.max(1, Math.round(inp.ts)), deviceId: inp.deviceId },
      (_a, _rule, before) => machineKey(inp.refId, before, inp.ts),
      () => machineOwner(inp.refId) ?? inp.deviceId,
    );
  }, [runEngine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ticks drive time-based rules (running too long).
  useEffect(() => {
    if (!isBrain) return;
    const id = window.setInterval(() => {
      if (!loaded.current) return;
      const ts = Math.max(nowRef.current(), stateRef.current.engine.lastTs);
      runEngine(
        { kind: 'tick', ts },
        (a, rule, before) => ('machineId' in rule ? machineKey(rule.machineId, before, ts) : `${a.ruleId}:${ts}`),
        (_a, rule) => ('machineId' in rule ? machineOwner(rule.machineId) : null),
      );
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [isBrain, runEngine]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Transport ─────────────────────────────────────────────────────────────
  const channelRef = useRef<ReturnType<ReturnType<typeof supabase>['channel']> | null>(null);
  useEffect(() => {
    const ch = supabase()
      .channel(`home:${homeId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'input' }, ({ payload }) => {
        const p = payload as BrainInput;
        if (p && typeof p.id === 'string' && Number.isFinite(p.ts)) receive(p);
      })
      .subscribe();
    channelRef.current = ch;
    // Durable path: rows written by every Betaal's outbox.
    const off = watchTable<FullEventRow>(homeId, 'events', (c) => {
      if (c.type !== 'INSERT' || !c.row) return;
      const inp = rowToInput(c.row);
      if (inp) receive(inp);
    });
    return () => {
      off();
      void supabase().removeChannel(ch);
      channelRef.current = null;
    };
  }, [homeId, receive]);

  /** This phone's own detection: straight into the brain (if it is the brain) and out to the others. */
  const sendOwn = useCallback((inp: BrainInput) => {
    receive(inp);
    void channelRef.current?.send({ type: 'broadcast', event: 'input', payload: inp });
  }, [receive]);

  const runStart = useCallback((machineId: string): number | null => {
    if (!isBrainRef.current) return null;
    const r = stateRef.current.engine.machineRuns[machineId];
    return r?.isRunning ? r.runStartTs : null;
  }, []);

  const brainName = useMemo(() => opts.devices.find((d) => d.id === brainId)?.name ?? null, [opts.devices, brainId]);
  return { isBrain, brainId, brainName, sendOwn, runStart };
}

import { useCallback, useEffect, useRef } from 'react';
import { initialEngineState, step, type Alert, type DetectorEvent, type EngineState, type Rule } from '@betaal/core';

/**
 * Runs the pure rule engine (spec 02) on the sensor phone.
 *  - every detector event and a tick every 15 s go through `step()`
 *  - engine state is saved to localStorage after each step, so a reload keeps
 *    an in-progress whistle count or machine run
 * The AI never decides anything here: rules are validated data, `step()` is deterministic.
 */

const TICK_MS = 15_000;

function storageKey(deviceId: string): string {
  return `betaal.engine.v1.${deviceId}`;
}

function loadState(deviceId: string): EngineState {
  try {
    const raw = localStorage.getItem(storageKey(deviceId));
    if (!raw) return initialEngineState();
    const s = JSON.parse(raw) as Partial<EngineState>;
    // Older saved shapes (before firedThisRun stored run start times) start fresh.
    if (typeof s.lastTs !== 'number' || !s.soundCounts || !s.machineRuns || !s.firedThisRun) return initialEngineState();
    if (Object.values(s.firedThisRun).some((v) => typeof v !== 'number')) return initialEngineState();
    return s as EngineState;
  } catch {
    return initialEngineState();
  }
}

export interface EngineHit {
  alert: Alert;
  rule: Rule;
}

export function useEngine(deviceId: string | null, rules: Rule[], onAlerts: (hits: EngineHit[]) => void) {
  const stateRef = useRef<EngineState>(initialEngineState());
  const rulesRef = useRef(rules);
  const onAlertsRef = useRef(onAlerts);
  useEffect(() => void (rulesRef.current = rules), [rules]);
  useEffect(() => void (onAlertsRef.current = onAlerts), [onAlerts]);

  useEffect(() => {
    if (deviceId) stateRef.current = loadState(deviceId);
  }, [deviceId]);

  const feed = useCallback(
    (input: DetectorEvent) => {
      if (!deviceId) return;
      const { state, alerts } = step(stateRef.current, input, rulesRef.current);
      stateRef.current = state;
      try {
        localStorage.setItem(storageKey(deviceId), JSON.stringify(state));
      } catch {
        /* storage full: keep running in memory */
      }
      if (alerts.length === 0) return;
      const byId = new Map(rulesRef.current.map((r) => [r.id, r]));
      const hits = alerts.flatMap((a) => {
        const rule = byId.get(a.ruleId);
        return rule ? [{ alert: a, rule }] : [];
      });
      if (hits.length) onAlertsRef.current(hits);
    },
    [deviceId],
  );

  useEffect(() => {
    if (!deviceId) return;
    const id = window.setInterval(() => feed({ kind: 'tick', ts: Date.now() }), TICK_MS);
    return () => window.clearInterval(id);
  }, [deviceId, feed]);

  /** Is this machine in a run, as far as the engine knows (survives reloads)? */
  const runStart = useCallback((machineId: string): number | null => {
    const r = stateRef.current.machineRuns[machineId];
    return r?.isRunning ? r.runStartTs : null;
  }, []);

  return { feed, runStart };
}

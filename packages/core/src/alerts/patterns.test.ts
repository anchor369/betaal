import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { nextRepeat, ntfyPriority, ntfyTag, patternFor, type AlertSeverity } from './patterns';

const severities: AlertSeverity[] = ['critical', 'warning', 'info', 'success'];

describe('patternFor', () => {
  it('critical blinks 3 times, warning 2, info and success 1', () => {
    expect(patternFor('critical').torch).toHaveLength(3);
    expect(patternFor('warning').torch).toHaveLength(2);
    expect(patternFor('info').torch).toHaveLength(1);
    expect(patternFor('success').torch).toHaveLength(1);
  });

  it('only critical repeats: every 60 s, at most 5 times, flashing 3 times a second', () => {
    expect(patternFor('critical')).toMatchObject({ repeatMs: 60_000, maxRepeats: 5, flashPerSecond: 3 });
    for (const s of ['warning', 'info', 'success'] as const) {
      expect(patternFor(s).maxRepeats).toBe(0);
    }
  });

  it('every vibration pattern starts with a vibration and has positive durations', () => {
    for (const s of severities) {
      const v = patternFor(s).vibrate;
      expect(v.length % 2).toBe(1);
      expect(v.every((ms) => ms > 0)).toBe(true);
    }
  });

  it('lights stop after at most 30 s', () => {
    for (const s of severities) expect(patternFor(s).lightTimeoutMs).toBeLessThanOrEqual(30_000);
  });
});

describe('ntfy mapping', () => {
  it('maps priority by severity', () => {
    expect(ntfyPriority('critical')).toBe(5);
    expect(ntfyPriority('warning')).toBe(4);
    expect(ntfyPriority('info')).toBe(3);
    expect(ntfyPriority('success')).toBe(3);
  });

  it('gives every severity a tag', () => {
    for (const s of severities) expect(ntfyTag(s)).toMatch(/^[a-z_]+$/);
  });
});

describe('nextRepeat – examples', () => {
  const alert = { severity: 'critical' as const, createdAt: 1_000_000 };

  it('first repeat is 60 s after creation', () => {
    expect(nextRepeat(alert, alert.createdAt)).toBe(alert.createdAt + 60_000);
  });

  it('after the 5th repeat there are no more', () => {
    expect(nextRepeat(alert, alert.createdAt + 4 * 60_000)).toBe(alert.createdAt + 5 * 60_000);
    expect(nextRepeat(alert, alert.createdAt + 5 * 60_000)).toBeNull();
  });

  it('stops once acknowledged', () => {
    expect(nextRepeat(alert, alert.createdAt + 70_000, alert.createdAt + 65_000)).toBeNull();
  });

  it('non-critical alerts never repeat', () => {
    expect(nextRepeat({ severity: 'warning', createdAt: 0 }, 0)).toBeNull();
  });
});

describe('nextRepeat – properties', () => {
  const arbSeverity = fc.constantFrom<AlertSeverity>(...severities);
  const arbCreated = fc.integer({ min: 0, max: 2_000_000_000_000 });

  // Property: walking the schedule from creation never yields more than maxRepeats repeats.
  it('never schedules more than maxRepeats repeats', () => {
    fc.assert(
      fc.property(arbSeverity, arbCreated, (severity, createdAt) => {
        const alert = { severity, createdAt };
        let now = createdAt;
        let count = 0;
        for (;;) {
          const next = nextRepeat(alert, now);
          if (next === null) break;
          count += 1;
          now = next;
          if (count > 100) break;
        }
        expect(count).toBe(patternFor(severity).maxRepeats);
      }),
    );
  });

  // Property: a scheduled repeat is always strictly in the future and within the repeat window.
  it('next repeat is after now and within createdAt + maxRepeats * repeatMs', () => {
    fc.assert(
      fc.property(arbSeverity, arbCreated, fc.integer({ min: -60_000, max: 600_000 }), (severity, createdAt, offset) => {
        const now = createdAt + offset;
        const next = nextRepeat({ severity, createdAt }, now);
        if (next !== null) {
          const { repeatMs, maxRepeats } = patternFor(severity);
          expect(next).toBeGreaterThan(now);
          expect(next).toBeLessThanOrEqual(createdAt + maxRepeats * repeatMs);
          expect((next - createdAt) % repeatMs).toBe(0);
        }
      }),
    );
  });

  // Property: once acknowledged, nothing more is ever scheduled.
  it('never schedules anything after acknowledgement', () => {
    fc.assert(
      fc.property(
        arbSeverity,
        arbCreated,
        fc.integer({ min: 0, max: 600_000 }),
        fc.integer({ min: 0, max: 600_000 }),
        (severity, createdAt, ackOffset, laterOffset) => {
          const ackedAt = createdAt + ackOffset;
          const now = ackedAt + laterOffset;
          expect(nextRepeat({ severity, createdAt }, now, ackedAt)).toBeNull();
        },
      ),
    );
  });

  // Property: an acknowledgement in the future never lets a repeat land after it.
  it('never schedules a repeat at or after a known acknowledgement time', () => {
    fc.assert(
      fc.property(arbSeverity, arbCreated, fc.integer({ min: 0, max: 600_000 }), fc.integer({ min: 1, max: 600_000 }), (severity, createdAt, nowOffset, ackGap) => {
        const now = createdAt + nowOffset;
        const ackedAt = now + ackGap;
        const next = nextRepeat({ severity, createdAt }, now, ackedAt);
        if (next !== null) expect(next).toBeLessThan(ackedAt);
      }),
    );
  });
});

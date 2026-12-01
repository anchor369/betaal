export function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

/**
 * Repeat a vibration pattern every `everyMs` until aborted or `timeoutMs` passes.
 */
export function vibrateLoop(pattern: number[], everyMs: number, timeoutMs: number, signal: AbortSignal): void {
  if (!canVibrate()) return;
  const cycleMs = pattern.reduce((a, b) => a + b, 0) + everyMs;
  const end = Date.now() + timeoutMs;
  navigator.vibrate(pattern);
  const id = window.setInterval(() => {
    if (signal.aborted || Date.now() >= end) {
      window.clearInterval(id);
      navigator.vibrate(0);
      return;
    }
    navigator.vibrate(pattern);
  }, cycleMs);
  signal.addEventListener('abort', () => {
    window.clearInterval(id);
    navigator.vibrate(0);
  });
}

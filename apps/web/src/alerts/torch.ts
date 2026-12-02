import type { TorchBlink } from '@betaal/core';

/** `torch` is not in TypeScript's DOM types yet. */
interface TorchConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean;
}
interface TorchCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
}

async function openRearCamera(): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } },
    audio: false,
  });
  const [track] = stream.getVideoTracks();
  if (!track) throw new Error('No camera track');
  return track;
}

async function setTorch(track: MediaStreamTrack, on: boolean): Promise<void> {
  const advanced: TorchConstraintSet[] = [{ torch: on }];
  await track.applyConstraints({ advanced } as MediaTrackConstraints);
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = window.setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      window.clearTimeout(t);
      resolve();
    });
  });

/**
 * Check the device has a controllable torch. Must be called from a user tap
 * (the "Enable flashlight alerts" button), never on page load.
 * Blinks once to confirm, then releases the camera.
 */
export async function probeTorch(): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  let track: MediaStreamTrack | undefined;
  try {
    track = await openRearCamera();
    const caps = (track.getCapabilities?.() ?? {}) as TorchCapabilities;
    if (!caps.torch) return false;
    await setTorch(track, true);
    await new Promise((r) => window.setTimeout(r, 300));
    await setTorch(track, false);
    return true;
  } catch {
    return false;
  } finally {
    track?.stop();
  }
}

/**
 * Blink the torch in cycles until `signal` aborts or `timeoutMs` passes.
 * The camera is held only while blinking, then released to save battery.
 * Returns false if the torch could not be used.
 */
export async function blinkTorch(
  cycle: TorchBlink[],
  cycleGapMs: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  let track: MediaStreamTrack | undefined;
  try {
    track = await openRearCamera();
    const end = Date.now() + timeoutMs;
    while (!signal.aborted && Date.now() < end) {
      for (const b of cycle) {
        if (signal.aborted) break;
        await setTorch(track, true);
        await sleep(b.onMs, signal);
        await setTorch(track, false);
        await sleep(b.offMs, signal);
      }
      await sleep(cycleGapMs, signal);
    }
    return true;
  } catch {
    return false;
  } finally {
    if (track) {
      try {
        await setTorch(track, false);
      } catch {
        /* track may already be ended */
      }
      track.stop();
    }
  }
}


/**
 * ONE flashlight at a time. Each alert (and each repeat of an urgent alert) used to open
 * its own camera stream; when they finished out of order the light could stay on.
 * Now a new request first stops the running session and waits until it has turned the
 * light off and released the camera, then starts.
 */
let session: { controller: AbortController; done: Promise<boolean> } | null = null;

export async function requestBlink(cycle: TorchBlink[], cycleGapMs: number, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  if (session) {
    session.controller.abort();
    await session.done.catch(() => false);
  }
  if (signal.aborted) return true;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop);
  const done = blinkTorch(cycle, cycleGapMs, timeoutMs, controller.signal).finally(() => {
    signal.removeEventListener('abort', stop);
    if (session?.controller === controller) session = null;
  });
  session = { controller, done };
  return done;
}

/** Turn the flashlight off now (e.g. "Got it to all"). */
export async function stopTorch(): Promise<void> {
  const s = session;
  if (!s) return;
  s.controller.abort();
  await s.done.catch(() => false);
}

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

/**
 * In-app QR scanner for pairing. Uses the browser's built-in BarcodeDetector (Chrome on Android),
 * so there is no extra library. Reads either a Betaal pairing link (…/s?pair=CODE) or a bare code.
 * Elsewhere it says so and the person uses the camera app, Google Lens or types the code.
 */

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (opts: { formats: string[] }) => Detector;

function detectorCtor(): DetectorCtor | null {
  return ((window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null) as DetectorCtor | null;
}

/** The 6-character pairing code inside a scanned value, or null. */
export function codeFromScan(raw: string): string | null {
  const text = raw.trim();
  try {
    const u = new URL(text);
    const p = u.searchParams.get('pair');
    if (p && /^[A-Za-z0-9]{6}$/.test(p.trim())) return p.trim().toUpperCase();
  } catch {
    /* not a URL */
  }
  return /^[A-Za-z0-9]{6}$/.test(text) ? text.toUpperCase() : null;
}

export function QrScanner({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'starting' | 'scanning' | 'unsupported' | 'denied' | 'error' | 'wrong'>(detectorCtor() ? 'starting' : 'unsupported');
  const done = useRef(false);

  useEffect(() => {
    const Ctor = detectorCtor();
    if (!Ctor) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    const detector = new Ctor({ formats: ['qr_code'] });

    const tick = async () => {
      if (stopped || done.current) return;
      const v = video.current;
      if (v && v.readyState >= 2) {
        try {
          const found = await detector.detect(v);
          for (const f of found) {
            const code = codeFromScan(f.rawValue);
            if (code) {
              done.current = true;
              if ('vibrate' in navigator) navigator.vibrate(60);
              onCode(code);
              return;
            }
            setState('wrong');
          }
        } catch {
          /* a frame can fail while the camera warms up */
        }
      }
      timer = window.setTimeout(() => void tick(), 250);
    };

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(async (s) => {
        if (stopped) return s.getTracks().forEach((tr) => tr.stop());
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play().catch(() => {});
        setState('scanning');
        void tick();
      })
      .catch((e: DOMException) => setState(e.name === 'NotAllowedError' ? 'denied' : 'error'));

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [onCode]);

  if (state === 'unsupported') return <p className="rounded-2xl bg-room p-4 text-lg">{t('qrUnsupported')}</p>;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative aspect-square w-full max-w-xs overflow-hidden rounded-3xl bg-black">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-8 rounded-2xl border-4 border-lamp/90 shadow-[0_0_0_999px_rgba(18,19,58,0.45)]" />
      </div>
      <p role="status" className={state === 'denied' || state === 'error' ? 'rounded-xl bg-coral/20 p-3' : 'text-lg text-haze'}>
        {state === 'denied' ? t('qrDenied') : state === 'error' ? t('qrError') : state === 'wrong' ? t('qrWrong') : t('qrPoint')}
      </p>
    </div>
  );
}

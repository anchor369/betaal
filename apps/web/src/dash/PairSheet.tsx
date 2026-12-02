import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useI18n } from '../i18n';
import { createPairCode, pairCodeStatus, pairUrl } from '../lib/home';
import { Button, Sheet, Spinner, useToast } from '../ui';
import { useHome } from './HomeData';

/** "Add a Betaal": QR + code; closes itself and celebrates when a phone joins. */
export function PairSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { homeId, devices, reload, isOwner } = useHome();
  const [pair, setPair] = useState<{ code: string; expiresAt: number; qr: string } | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());

  const make = async () => {
    if (!homeId) return;
    setError('');
    setPair(null);
    try {
      const { code, expiresAt } = await createPairCode(homeId);
      const qr = await QRCode.toDataURL(pairUrl(code), { margin: 1, width: 320, color: { dark: '#12133A', light: '#F4F1DE' } });
      setPair({ code, expiresAt, qr });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (open && isOwner) void make();
    else setPair(null);
  }, [open, isOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pair) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      pairCodeStatus(pair.code)
        .then((st) => {
          if (!st.used) return;
          const existed = devices.some((d) => d.id === st.deviceId);
          toast(t(existed ? 'reconnectedToast' : 'pairedToast', { name: st.deviceName ?? 'Betaal' }));
          void reload('devices');
          onClose();
        })
        .catch(() => {});
    }, 2_000);
    return () => window.clearInterval(id);
  }, [pair, devices, reload, onClose, toast, t]);

  const left = pair ? Math.max(0, Math.round((pair.expiresAt - now) / 1000)) : 0;
  return (
    <Sheet open={open} onClose={onClose} title={t('scanTitle')}>
      <div className="flex flex-col items-center gap-4 text-center">
        {!isOwner ? (
          <p className="rounded-2xl bg-room p-4 text-lg">{t('ownerOnlyPair')}</p>
        ) : pair ? (
          <>
            <img src={pair.qr} alt={`QR ${pair.code}`} className="h-64 w-64 rounded-2xl" />
            <p className="text-haze">{t('scanHint')}</p>
            <p className="text-sm text-haze">{t('scanWays')}</p>
            <p className="font-mono text-4xl font-bold tracking-[0.3em] text-lamp">{pair.code}</p>
            <p className={left > 0 ? 'text-haze' : 'font-bold text-coral'}>
              {left > 0 ? t('expiresIn', { t: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` }) : t('expired')}
            </p>
            {left === 0 && <Button onClick={() => void make()}>{t('newCode')}</Button>}
            <p className="flex items-center gap-2 text-sm text-haze">
              <Spinner className="h-4 w-4 border-2" /> {t('waitingForPhone')}
            </p>
          </>
        ) : error ? (
          <p role="alert" className="rounded-xl bg-coral/20 p-3">
            {error}
          </p>
        ) : (
          <Spinner className="my-16 h-10 w-10" />
        )}
      </div>
    </Sheet>
  );
}

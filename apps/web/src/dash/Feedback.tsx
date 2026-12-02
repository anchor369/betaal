import { useState } from 'react';
import { useI18n } from '../i18n';
import { sendFeedback } from '../lib/data';
import { Button, Icon, Sheet, useToast } from '../ui';
import { useHome } from './HomeData';

/**
 * "Wrong?" on any heard event or alert (docs/design/feedback-learning.md).
 * A false alarm is sent to the Betaal that fired; it uploads that moment's embedding as a
 * negative example and every Betaal becomes pickier about that sound.
 */
export function WrongButton({ eventId, alertId, soundId, deviceId, label, compact = false }: { eventId?: string | null; alertId?: string | null; soundId?: string | null; deviceId?: string | null; label: string; compact?: boolean }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { homeId, names, reload } = useHome();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'wrong' | 'missed' | null>(null);
  const soundName = soundId ? names[soundId] : undefined;

  const send = async (kind: 'wrong' | 'missed') => {
    if (!homeId) return;
    setBusy(kind);
    try {
      await sendFeedback({ id: crypto.randomUUID(), home_id: homeId, kind, alert_id: alertId ?? null, event_id: eventId ?? null, sound_id: soundId ?? null, device_id: deviceId ?? null });
      toast(kind === 'wrong' ? t('fbThanksWrong', { name: soundName ?? t('thatSound') }) : t('fbThanksMissed'));
      setOpen(false);
      void reload('feedback');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setBusy(null);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${t('wrongQ')} ${label}`}
        className={`press flex shrink-0 items-center gap-1 rounded-xl font-semibold text-haze hover:bg-moon/10 hover:text-moon ${compact ? 'h-10 px-2 text-sm' : 'h-11 px-3 text-base'}`}
      >
        <Icon name="flag" size={18} />
        {t('wrongQ')}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('fbTitle')}>
        <p className="mb-4 text-lg text-haze">{label}</p>
        <div className="flex flex-col gap-3">
          <Button size="lg" variant="moon" loading={busy === 'wrong'} onClick={() => void send('wrong')}>
            {soundName ? t('fbNotThis', { name: soundName }) : t('fbFalseAlarm')}
          </Button>
          {soundId && !eventId && !alertId && (
            <Button size="lg" variant="secondary" loading={busy === 'missed'} onClick={() => void send('missed')}>
              {t('fbMissed')}
            </Button>
          )}
          <p className="text-sm text-haze">{t('fbHow')}</p>
        </div>
      </Sheet>
    </>
  );
}

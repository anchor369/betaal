import { useEffect, useState } from 'react';
import type { DevicePrefs, SpeakMode } from '../alerts';
import { useI18n } from '../i18n';
import { setDevicePrefs } from '../lib/data';
import type { DeviceRow } from '../lib/home';
import { Segmented, Switch, useToast } from '../ui';
import { devicePrefsOf } from './HomeData';

/**
 * How one device (a Betaal or a dashboard) shows alerts: speak, alarm sound, vibrate, torch,
 * loudness. Saved on the device row, so it can be changed from any screen in the home.
 */
export function AlertPrefsEditor({ device, onSaved }: { device: DeviceRow; onSaved?: () => void }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const kind = device.kind === 'sensor' ? 'sensor' : 'dashboard';
  const [p, setP] = useState<DevicePrefs>(() => devicePrefsOf(device, kind));
  const key = JSON.stringify(device.alert_prefs ?? {});
  useEffect(() => setP(devicePrefsOf(device, kind)), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (patch: Partial<DevicePrefs>) => {
    const before = p;
    const next = { ...p, ...patch };
    setP(next);
    try {
      await setDevicePrefs(device.id, next as unknown as Record<string, unknown>);
      toast(t('prefsSaved', { name: device.name }));
      onSaved?.();
    } catch (e) {
      setP(before);
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-lg font-semibold">{t('prefSpeak')}</p>
        <Segmented<SpeakMode>
          label={t('prefSpeak')}
          value={p.speak}
          onChange={(v) => void change({ speak: v })}
          options={[
            { value: 'never', label: t('speakNever') },
            { value: 'heard', label: kind === 'sensor' ? t('speakHeard') : t('speakHeardDash') },
            { value: 'all', label: t('speakAll') },
          ]}
        />
        <p className="text-sm text-haze">{p.speak === 'never' ? t('speakNeverHint') : p.speak === 'heard' ? (kind === 'sensor' ? t('speakHeardHint') : t('speakHeardDashHint')) : t('speakAllHint')}</p>
      </div>
      <Switch checked={p.sound} onChange={(v) => void change({ sound: v })} label={t('prefSound')} hint={t('prefSoundHint')} />
      {p.sound && (
        <Segmented<'normal' | 'loud'>
          label={t('prefVolume')}
          value={p.volume}
          onChange={(v) => void change({ volume: v })}
          options={[
            { value: 'normal', label: t('volNormal') },
            { value: 'loud', label: t('volLoud') },
          ]}
        />
      )}
      <Switch checked={p.vibrate} onChange={(v) => void change({ vibrate: v })} label={t('prefVibrate')} hint={t('prefVibrateHint')} />
      <Switch checked={p.torch} onChange={(v) => void change({ torch: v })} label={t('prefTorch')} hint={t('prefTorchHint')} />
    </div>
  );
}

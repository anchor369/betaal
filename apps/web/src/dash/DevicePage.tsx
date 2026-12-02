import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAgo, useI18n } from '../i18n';
import { isOnline, removeDevice, renameDevice } from '../lib/home';
import { Button, Empty, Field, Icon, inputClass, Sheet, useToast } from '../ui';
import { AlertPrefsEditor } from './AlertPrefs';
import { WrongButton } from './Feedback';
import { useHome } from './HomeData';
import { Section, Shell } from './Shell';
import { eventText } from './text';

/** One Betaal (or dashboard screen): status, what it heard today, its alert settings. */
export default function DevicePage() {
  const { id } = useParams();
  const { t } = useI18n();
  const ago = useAgo();
  const { toast } = useToast();
  const nav = useNavigate();
  const h = useHome();
  const d = h.devices.find((x) => x.id === id);
  const [renameOpen, setRenameOpen] = useState(false);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!d)
    return (
      <Shell title={t('navManage')} back="/manage?tab=betaals">
        {h.status === 'loading' ? <div className="h-60 animate-pulse rounded-3xl bg-card" /> : <Empty title={t('deviceGone')} />}
      </Shell>
    );

  const sensor = d.kind === 'sensor';
  const online = isOnline(d.last_seen, h.now);
  const heard = h.today.filter((e) => e.device_id === d.id && e.type !== 'test').reverse();
  const machines = h.machines.filter((m) => m.device_id === d.id);
  const sounds = h.sounds.filter((s) => !s.listen_on || s.listen_on.length === 0 || s.listen_on.includes(d.id));

  return (
    <Shell title={d.name} back={sensor ? '/' : '/manage?tab=betaals'}>
      <div className="flex flex-col gap-7 pb-8">
        <section className={`flex flex-wrap items-center gap-4 rounded-3xl p-5 ${online ? 'window-glow bg-lamp text-sky' : 'bg-card'}`}>
          <Icon name={sensor ? 'phone' : 'laptop'} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-extrabold">{online ? (sensor ? t('listeningNow') : t('screenOnline')) : t('asleepTitle')}</p>
            <p className={online ? 'text-sky/80' : 'text-haze'}>{online ? t('lastCheckIn', { ago: ago(Date.parse(d.last_seen), h.now) }) : t('asleepHint', { ago: ago(Date.parse(d.last_seen), h.now) })}</p>
          </div>
          <Button
            variant={online ? 'moon' : 'secondary'}
            icon={<Icon name="edit" size={20} />}
            onClick={() => {
              setName(d.name);
              setRenameOpen(true);
            }}
          >
            {t('rename')}
          </Button>
        </section>

        <div className="grid gap-7 md:grid-cols-2">
          <Section title={d.id === h.myDeviceId ? t('alertsOnThisScreen') : t('alertsOnDevice', { name: d.name })} id="prefs-h">
            <div className="rounded-3xl bg-card p-5">
              <AlertPrefsEditor device={d} onSaved={() => void h.reload('devices')} />
            </div>
          </Section>

          {sensor && (
            <div className="flex flex-col gap-7">
              <Section title={t('heardHereToday')} id="heard-h">
                {heard.length === 0 ? (
                  <p className="rounded-2xl bg-card p-4 text-haze">{t('timelineEmpty')}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {heard.slice(0, 8).map((e) => (
                      <li key={e.id} className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="block text-lg font-semibold">{eventText(e, h.names, t)}</span>
                          <span className="block text-sm text-haze">{ago(Date.parse(e.ts), h.now)}</span>
                        </span>
                        {e.type === 'sound' && <WrongButton compact eventId={e.id} soundId={e.ref_id} deviceId={e.device_id} label={eventText(e, h.names, t)} />}
                      </li>
                    ))}
                  </ul>
                )}
                <Link to="/history" className="press self-start rounded-xl px-2 py-2 font-semibold text-lamp underline">
                  {t('seeHistory')}
                </Link>
              </Section>

              <Section title={t('listensFor')} id="lf-h">
                <div className="flex flex-wrap gap-2">
                  {sounds.map((s) => (
                    <span key={s.id} className="rounded-full bg-room px-3 py-1.5 text-base font-semibold">
                      🔔 {s.name}
                    </span>
                  ))}
                  {machines.map((m) => (
                    <span key={m.id} className="rounded-full bg-room px-3 py-1.5 text-base font-semibold">
                      ⚙ {m.name}
                    </span>
                  ))}
                  {sounds.length + machines.length === 0 && <p className="text-haze">{t('teachHowTo')}</p>}
                </div>
                <Link to="/manage?tab=sounds" className="press self-start rounded-xl px-2 py-2 font-semibold text-lamp underline">
                  {t('manageSounds')}
                </Link>
              </Section>
            </div>
          )}
        </div>

        <Button variant="danger" className="self-start" icon={<Icon name="trash" size={20} />} onClick={() => setConfirm(true)}>
          {sensor ? t('removeBetaal') : t('removeScreen')}
        </Button>
      </div>

      <Sheet open={renameOpen} onClose={() => setRenameOpen(false)} title={t('rename')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            setBusy(true);
            try {
              await renameDevice(d.id, name.trim().slice(0, 40));
              toast(t('savedToast'));
              setRenameOpen(false);
              void h.reload('devices');
            } catch (err) {
              toast(t('saveFailed', { msg: (err as Error).message }), { tone: 'error' });
            }
            setBusy(false);
          }}
        >
          <Field label={t('deviceNameLabel')} hint={t('deviceNameHint')}>
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={inputClass} autoFocus />
          </Field>
          <Button type="submit" size="lg" loading={busy} disabled={!name.trim()}>
            {t('save')}
          </Button>
        </form>
      </Sheet>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title={sensor ? t('removeBetaal') : t('removeScreen')}>
        <p className="mb-4 text-lg">{t('removeDeviceConfirm', { name: d.name })}</p>
        <div className="flex gap-2">
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await removeDevice(d.id);
                toast(t('removedToast', { name: d.name }));
                void h.reload('devices');
                nav('/');
              } catch (err) {
                toast(t('saveFailed', { msg: (err as Error).message }), { tone: 'error' });
              }
              setBusy(false);
            }}
          >
            {t('remove')}
          </Button>
          <Button variant="secondary" onClick={() => setConfirm(false)}>
            {t('cancel')}
          </Button>
        </div>
      </Sheet>
    </Shell>
  );
}

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LangSwitch, useI18n } from '../i18n';
import { currentAccount, signOut, type Account } from '../lib/auth';
import { updateHome } from '../lib/data';
import { Button, Field, Icon, inputClass, Segmented, Sheet, Switch, useToast } from '../ui';
import { AlertPrefsEditor } from './AlertPrefs';
import { EmailSignIn } from './EmailSignIn';
import { useHome } from './HomeData';
import { Section, Shell } from './Shell';
import { useTextSize, type TextSize } from './textSize';

const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const fromTime = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export default function SettingsPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const [account, setAccount] = useState<Account | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [size, setSize] = useTextSize();
  const [homeName, setHomeName] = useState('');
  const [ntfy, setNtfy] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const me = h.devices.find((d) => d.id === h.myDeviceId);
  const quiet = h.home?.prefs?.quiet ?? { on: false, start: 22 * 60, end: 7 * 60 };

  useEffect(() => {
    currentAccount().then(setAccount).catch(() => {});
  }, []);
  useEffect(() => {
    setHomeName(h.home?.name ?? '');
    setNtfy(h.home?.ntfy_topic ?? '');
  }, [h.home?.name, h.home?.ntfy_topic]);

  const saveHome = async (what: string, patch: Parameters<typeof updateHome>[1]) => {
    if (!h.homeId) return;
    setBusy(what);
    try {
      await updateHome(h.homeId, patch);
      toast(t('savedToast'));
      void h.reload('home');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setBusy(null);
  };

  return (
    <Shell title={t('navSettings')}>
      <div className="grid gap-8 pb-10 md:grid-cols-2">
        <div className="flex flex-col gap-8">
          <Section title={t('account')} id="acc-h">
            <div className="flex flex-col gap-3 rounded-3xl bg-card p-5">
              {account && !account.anonymous ? (
                <>
                  <p className="flex items-center gap-2 text-lg">
                    <Icon name="user" className="text-mint" /> {t('signedInAs', { email: account.email ?? '' })}
                  </p>
                  <p className="text-sm text-haze">{t('signedInHint')}</p>
                  {h.sensorHere && <p className="rounded-xl bg-lamp/15 p-3 text-sm">{t('signOutBetaalWarn', { name: h.sensorHere.name })}</p>}
                  <Button
                    variant="secondary"
                    className="self-start"
                    onClick={async () => {
                      await signOut();
                      window.location.assign('/');
                    }}
                  >
                    {t('signOut')}
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-lg font-semibold">{t('saveHomeTitle')}</p>
                  <p className="text-base text-haze">{t('saveHomeHint')}</p>
                  <Button className="self-start" icon={<Icon name="user" size={20} />} onClick={() => setSaveOpen(true)}>
                    {t('saveWithEmail')}
                  </Button>
                </>
              )}
            </div>
          </Section>

          {me && (
            <Section title={t('alertsOnThisScreen')} id="me-h">
              <div className="rounded-3xl bg-card p-5">
                <AlertPrefsEditor device={me} onSaved={() => void h.reload('devices')} />
              </div>
            </Section>
          )}

          <Section title={t('readingTitle')} id="read-h">
            <div className="flex flex-col gap-4 rounded-3xl bg-card p-5">
              <div className="flex flex-col gap-2">
                <p className="text-lg font-semibold">{t('textSize')}</p>
                <Segmented<TextSize>
                  label={t('textSize')}
                  value={size}
                  onChange={setSize}
                  options={[
                    { value: 'normal', label: 'A' },
                    { value: 'large', label: 'A+' },
                    { value: 'huge', label: 'A++' },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-lg font-semibold">{t('language')}</p>
                <LangSwitch />
              </div>
            </div>
          </Section>
        </div>

        <div className="flex flex-col gap-8">
          <Section title={t('homeTitle')} id="home-h">
            <fieldset disabled={!h.isOwner} className="flex flex-col gap-5 rounded-3xl bg-card p-5 disabled:opacity-60">
              {!h.isOwner && <p className="rounded-xl bg-room p-3 text-base">{t('ownerOnlySettings')}</p>}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (homeName.trim()) void saveHome('name', { name: homeName.trim().slice(0, 40) });
                }}
              >
                <Field label={t('homeName')}>
                  <div className="flex gap-2">
                    <input value={homeName} maxLength={40} onChange={(e) => setHomeName(e.target.value)} className={inputClass} />
                    <Button type="submit" loading={busy === 'name'} disabled={!homeName.trim() || homeName.trim() === h.home?.name}>
                      {t('save')}
                    </Button>
                  </div>
                </Field>
              </form>

              <div className="flex flex-col gap-3">
                <Switch
                  checked={quiet.on}
                  onChange={(on) => void saveHome('quiet', { prefs: { ...h.home?.prefs, quiet: { ...quiet, on } } })}
                  label={t('quietHours')}
                  hint={t('quietHint')}
                />
                {quiet.on && (
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label={t('quietFrom')}>
                      <input type="time" value={toTime(quiet.start)} onChange={(e) => void saveHome('quiet', { prefs: { ...h.home?.prefs, quiet: { ...quiet, start: fromTime(e.target.value) } } })} className={`${inputClass} w-36`} />
                    </Field>
                    <Field label={t('quietTo')}>
                      <input type="time" value={toTime(quiet.end)} onChange={(e) => void saveHome('quiet', { prefs: { ...h.home?.prefs, quiet: { ...quiet, end: fromTime(e.target.value) } } })} className={`${inputClass} w-36`} />
                    </Field>
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveHome('ntfy', { ntfy_topic: ntfy.trim() || null });
                }}
              >
                <Field label={t('ntfyLabel')} hint={t('ntfyHint')}>
                  <div className="flex gap-2">
                    <input value={ntfy} maxLength={64} onChange={(e) => setNtfy(e.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} className={inputClass} placeholder="betaal-myhome-4821" />
                    <Button type="submit" loading={busy === 'ntfy'} disabled={(ntfy.trim() || null) === (h.home?.ntfy_topic ?? null)}>
                      {t('save')}
                    </Button>
                  </div>
                </Field>
              </form>

              <Link to="/money" className="press flex items-center gap-2 rounded-2xl bg-room px-4 py-3 font-semibold">
                <Icon name="money" /> <span className="flex-1">{t('rateIs', { r: h.home?.tariff_per_kwh ?? 7 })}</span> <Icon name="chevron" />
              </Link>
            </fieldset>
          </Section>

          <Section title={t('moreTitle')} id="more-h">
            <div className="flex flex-col gap-2">
              <Link to="/s" className="press flex items-center gap-3 rounded-2xl bg-card px-4 py-3 hover:bg-room">
                <Icon name="phone" className="text-lamp" />
                <span className="flex-1">
                  <span className="block text-lg font-semibold">{t('useAsBetaal')}</span>
                  <span className="block text-sm text-haze">{t('useAsBetaalHint')}</span>
                </span>
                <Icon name="chevron" />
              </Link>
              <a href="/?demo=alerts" className="press flex items-center gap-3 rounded-2xl bg-card px-4 py-3 hover:bg-room">
                <Icon name="bell" className="text-lamp" />
                <span className="flex-1 text-lg font-semibold">{t('tryAlerts')}</span>
                <Icon name="chevron" />
              </a>
            </div>
          </Section>
        </div>
      </div>

      <Sheet open={saveOpen} onClose={() => setSaveOpen(false)} title={t('saveWithEmail')}>
        <EmailSignIn
          mode="upgrade"
          onDone={() => {
            setSaveOpen(false);
            toast(t('homeSavedToast'));
            currentAccount().then(setAccount).catch(() => {});
          }}
        />
      </Sheet>
    </Shell>
  );
}

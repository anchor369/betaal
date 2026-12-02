import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LangSwitch, useI18n } from '../i18n';
import { createHome, findHome } from '../lib/home';
import { Button, Field, Icon, inputClass, MiniGhost, Sheet } from '../ui';
import { EmailSignIn } from './EmailSignIn';
import { useHome } from './HomeData';

/** A screen with no home yet: open your home (email), start a new one, or make this phone a Betaal. */
export default function WelcomePage() {
  const { t } = useI18n();
  const h = useHome();
  const [mode, setMode] = useState<'signin' | 'new' | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      h.setHomeId(await createHome(name.trim() || t('defaultHomeName')));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="night-sky flex min-h-screen flex-col items-center justify-center gap-8 px-5 py-10 font-anek text-moon">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="ghost-bob drop-shadow-[0_0_24px_rgba(143,232,200,0.5)]">
          <MiniGhost size={120} />
        </span>
        <h1 className="text-5xl font-extrabold [font-stretch:115%]">Betaal</h1>
        <p className="max-w-md text-xl text-haze">{t('tagline')}</p>
      </div>

      {h.status === 'error' && (
        <p role="alert" className="max-w-md rounded-2xl bg-coral/20 p-4 text-center">
          {h.error}
        </p>
      )}

      <div className="flex w-full max-w-md flex-col gap-3">
        <button type="button" onClick={() => setMode('signin')} className="press flex items-center gap-4 rounded-3xl bg-lamp p-5 text-left text-sky">
          <Icon name="user" size={32} />
          <span className="flex-1">
            <span className="block text-xl font-extrabold">{t('haveHome')}</span>
            <span className="block text-base">{t('haveHomeHint')}</span>
          </span>
          <Icon name="chevron" />
        </button>
        <button type="button" onClick={() => setMode('new')} className="press flex items-center gap-4 rounded-3xl bg-card p-5 text-left">
          <Icon name="home" size={32} className="text-lamp" />
          <span className="flex-1">
            <span className="block text-xl font-extrabold">{t('newHome')}</span>
            <span className="block text-base text-haze">{t('newHomeHint')}</span>
          </span>
          <Icon name="chevron" />
        </button>
        <Link to="/s" className="press flex items-center gap-4 rounded-3xl bg-card p-5">
          <Icon name="phone" size={32} className="text-mint" />
          <span className="flex-1">
            <span className="block text-xl font-extrabold">{t('thisIsBetaal')}</span>
            <span className="block text-base text-haze">{t('thisIsBetaalHint')}</span>
          </span>
          <Icon name="chevron" />
        </Link>
      </div>
      <LangSwitch />

      <Sheet open={mode === 'signin'} onClose={() => setMode(null)} title={t('haveHome')}>
        <EmailSignIn
          mode="signin"
          onDone={async () => {
            const found = await findHome().catch(() => null);
            if (found) h.setHomeId(found);
            else {
              setMode('new');
              setError(t('noHomeOnEmail'));
            }
          }}
        />
      </Sheet>
      <Sheet open={mode === 'new'} onClose={() => setMode(null)} title={t('newHome')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          {error && <p className="rounded-xl bg-room p-3">{error}</p>}
          <Field label={t('homeName')}>
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={t('defaultHomeName')} className={inputClass} autoFocus />
          </Field>
          <Button type="submit" size="lg" loading={busy}>
            {t('startHome')}
          </Button>
        </form>
      </Sheet>
    </div>
  );
}

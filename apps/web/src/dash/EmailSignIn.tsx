import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { sendCode, verifyCode, type CodeMode } from '../lib/auth';
import { Button, Field, inputClass } from '../ui';

/**
 * Two steps: email → the code from the email (6 to 10 digits). `upgrade` keeps this device's home and adds the email to
 * it; `signin` opens the home that already belongs to that email on another device.
 */
export function EmailSignIn({ mode, onDone }: { mode: CodeMode; onDone: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  const friendly = (m: string) =>
    /rate|seconds|too many/i.test(m) ? t('authRate') : /expired|invalid|token/i.test(m) ? t('authBadCode') : /already.*registered|exists/i.test(m) ? t('authEmailTaken') : /signups not allowed|provider.*disabled/i.test(m) ? t('authDisabled') : m;

  const fail = (e: unknown) => {
    const m = (e as Error).message;
    setError(friendly(m));
    setDetail(friendly(m) === m ? '' : m); // Supabase's own words, for troubleshooting
  };

  const send = async (again = false) => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t('authBadEmail'));
    setBusy(true);
    setError('');
    setDetail('');
    setNote('');
    try {
      await sendCode(email, mode);
      setStep('code');
      setCode('');
      setWait(60);
      if (again) setNote(t('codeSentAgain'));
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };

  const verify = async () => {
    if (code.length < 6) return;
    setBusy(true);
    setError('');
    setDetail('');
    try {
      await verifyCode(email, code, mode);
      onDone();
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void (step === 'email' ? send(false) : verify());
      }}
    >
      {step === 'email' ? (
        <Field label={t('emailLabel')} hint={mode === 'upgrade' ? t('emailUpgradeHint') : t('emailSigninHint')}>
          <input type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="you@example.com" autoFocus />
        </Field>
      ) : (
        <Field label={t('codeLabel')} hint={`${t('codeHint', { email: email.trim() })} ${t('useNewestCode')}`}>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className={`${inputClass} text-center font-mono text-3xl tracking-[0.4em]`}
            autoFocus
          />
        </Field>
      )}
      {note && (
        <p role="status" className="rounded-xl bg-mint/15 p-3">
          {note}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-xl bg-coral/20 p-3">
          <p>{error}</p>
          {detail && <p className="mt-1 font-mono text-xs text-haze">{detail}</p>}
        </div>
      )}
      <Button type="submit" size="lg" loading={busy} disabled={step === 'code' && code.length < 6}>
        {step === 'email' ? t('sendCode') : t('verifyCode')}
      </Button>
      {step === 'code' && (
        <Button variant="secondary" disabled={wait > 0 || busy} onClick={() => void send(true)}>
          {wait > 0 ? t('resendIn', { s: wait }) : t('resendCode')}
        </Button>
      )}
      {step === 'code' && (
        <Button
          variant="quiet"
          onClick={() => {
            setStep('email');
            setCode('');
            setError('');
          }}
        >
          {t('changeEmail')}
        </Button>
      )}
    </form>
  );
}

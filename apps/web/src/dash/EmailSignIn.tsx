import { useState } from 'react';
import { useI18n } from '../i18n';
import { sendCode, verifyCode, type CodeMode } from '../lib/auth';
import { Button, Field, inputClass } from '../ui';

/**
 * Two steps: email → 6-digit code. `upgrade` keeps this device's home and adds the email to
 * it; `signin` opens the home that already belongs to that email on another device.
 */
export function EmailSignIn({ mode, onDone }: { mode: CodeMode; onDone: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const friendly = (m: string) =>
    /rate|seconds|too many/i.test(m) ? t('authRate') : /expired|invalid|token/i.test(m) ? t('authBadCode') : /already.*registered|exists/i.test(m) ? t('authEmailTaken') : /signups not allowed|provider.*disabled/i.test(m) ? t('authDisabled') : m;

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t('authBadEmail'));
    setBusy(true);
    setError('');
    try {
      await sendCode(email, mode);
      setStep('code');
    } catch (e) {
      setError(friendly((e as Error).message));
    }
    setBusy(false);
  };

  const verify = async () => {
    if (code.trim().length < 6) return;
    setBusy(true);
    setError('');
    try {
      await verifyCode(email, code, mode);
      onDone();
    } catch (e) {
      setError(friendly((e as Error).message));
    }
    setBusy(false);
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void (step === 'email' ? send() : verify());
      }}
    >
      {step === 'email' ? (
        <Field label={t('emailLabel')} hint={mode === 'upgrade' ? t('emailUpgradeHint') : t('emailSigninHint')}>
          <input type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="you@example.com" autoFocus />
        </Field>
      ) : (
        <Field label={t('codeLabel')} hint={t('codeHint', { email: email.trim() })}>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className={`${inputClass} text-center font-mono text-3xl tracking-[0.4em]`}
            autoFocus
          />
        </Field>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-coral/20 p-3">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" loading={busy} disabled={step === 'code' && code.length < 6}>
        {step === 'email' ? t('sendCode') : t('verifyCode')}
      </Button>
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

import { supabase } from './supabase';
import { forgetHome } from './home';

/**
 * Email sign-in with a one-time code (docs/design/ux-plan.md §8).
 *  - The first dashboard UPGRADES its anonymous user in place (same user id), so the
 *    home, sounds, rules and history it already owns stay with it.
 *  - Any other device signs in with the same email and gets the same user, so
 *    `findHome()` returns the same home.
 * Supabase must send `{{ .Token }}` in the Magic Link and Change Email templates.
 */

export interface Account {
  userId: string;
  email: string | null;
  anonymous: boolean;
}

export async function currentAccount(): Promise<Account | null> {
  const { data } = await supabase().auth.getUser();
  const u = data.user;
  if (!u) return null;
  return { userId: u.id, email: u.email ?? null, anonymous: Boolean((u as { is_anonymous?: boolean }).is_anonymous) || !u.email };
}

export type CodeMode = 'upgrade' | 'signin';

/** Send a one-time code. `upgrade`: attach this email to the current (anonymous) account. */
export async function sendCode(email: string, mode: CodeMode): Promise<void> {
  const sb = supabase();
  const clean = email.trim().toLowerCase();
  if (mode === 'upgrade') {
    const { error } = await sb.auth.updateUser({ email: clean });
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await sb.auth.signInWithOtp({ email: clean, options: { shouldCreateUser: true } });
  if (error) throw new Error(error.message);
}

/**
 * Supabase picks the email template (and so the code's type) itself: an anonymous user adding
 * an email normally gets an `email_change` code, a sign-in gets `email` (magic link / signup).
 * Try the expected type first, then the other, so a code from either template works.
 * Codes may be 6 to 10 digits (Supabase → Auth → Email OTP length).
 */
export async function verifyCode(email: string, code: string, mode: CodeMode): Promise<void> {
  const sb = supabase();
  const clean = email.trim().toLowerCase();
  const token = code.replace(/\D/g, '');
  const types = mode === 'upgrade' ? (['email_change', 'email'] as const) : (['email', 'email_change'] as const);
  let last = '';
  for (const type of types) {
    const { error } = await sb.auth.verifyOtp({ email: clean, token, type });
    if (!error) {
      if (mode === 'signin') forgetHome(); // the new user's home is looked up fresh
      return;
    }
    last = error.message;
    if (!/expired|invalid|not found|otp/i.test(last)) break; // a different problem: don't retry
  }
  throw new Error(last);
}

export async function signOut(): Promise<void> {
  await supabase().auth.signOut();
  forgetHome();
}

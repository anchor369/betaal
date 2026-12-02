import { supabase } from './supabase';
import { forgetHome } from './home';

/**
 * Email sign-in with a 6-digit code (docs/design/ux-plan.md §8).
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

/** Send a 6-digit code. `upgrade`: attach this email to the current (anonymous) account. */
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

export async function verifyCode(email: string, code: string, mode: CodeMode): Promise<void> {
  const sb = supabase();
  const { error } = await sb.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: code.trim(),
    type: mode === 'upgrade' ? 'email_change' : 'email',
  });
  if (error) throw new Error(error.message);
  if (mode === 'signin') forgetHome(); // the new user's home is looked up fresh
}

export async function signOut(): Promise<void> {
  await supabase().auth.signOut();
  forgetHome();
}

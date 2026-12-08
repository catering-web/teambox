'use client';

/** Shown after someone opens the "reset your password" email link: choose a new password. */
import { Box } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { useT } from '@/lib/i18n';
import { errorMessage, supabase } from '@/lib/supabase';

/** True when this page was opened from a password-reset email (checked before the sign-in library tidies the address). */
export const OPENED_FOR_PASSWORD_RESET =
  typeof window !== 'undefined' && /type=recovery/.test(window.location.hash + window.location.search);

export default function SetNewPassword({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError(t('Use at least 8 characters.'));
    if (password !== password2) return setError(t('The two passwords don’t match.'));
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    window.history.replaceState(null, '', '/');
    onDone();
  }

  const input =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';
  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-white p-6 md:bg-transparent">
      <form
        onSubmit={save}
        className="flex w-full max-w-sm flex-col gap-3 md:rounded-xl md:border md:border-gray-200 md:bg-white md:p-8 md:shadow-sm"
      >
        <span className="mb-2 flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-900 text-white">
            <Box size={20} />
          </span>
          <span className="text-lg font-semibold tracking-tight">TeamBox</span>
        </span>
        <h1 className="text-xl font-semibold tracking-tight">{t('Choose a new password')}</h1>
        <input
          className={input}
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          placeholder={t('New password (at least 8 characters)')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <input
          className={input}
          type="password"
          required
          autoComplete="new-password"
          placeholder={t('Type it again')}
          value={password2}
          onChange={(e) => setPassword2(e.target.value)}
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          disabled={busy}
          className="mt-2 rounded-md bg-gray-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60"
        >
          {busy ? t('Saving…') : t('Save new password')}
        </button>
      </form>
    </div>
  );
}

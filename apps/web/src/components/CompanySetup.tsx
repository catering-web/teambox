'use client';

/** Join a company with its code, or start a new one. */
import { useState, type FormEvent } from 'react';

import { LanguageSwitch, useT } from '@/lib/i18n';
import { errorMessage, supabase } from '@/lib/supabase';

export default function CompanySetup({
  notice,
  compact,
  onDone,
  onCancel,
}: {
  notice?: string | null;
  compact?: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(e: FormEvent, call: () => PromiseLike<{ error: unknown }>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await call();
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  const input = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';

  const card = (
    <div className="flex w-full max-w-lg flex-col gap-6 rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      {!compact && (
        <div>
          <div className="flex items-start gap-3">
            <h1 className="flex-1 text-2xl font-bold">{t('Welcome')}</h1>
            <LanguageSwitch />
          </div>
          <p className="text-gray-600">{t('Join your employer with their company code, or set up your own company.')}</p>
        </div>
      )}
      {notice && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{notice}</p>}

      <form onSubmit={(e) => run(e, () => supabase.rpc('join_company', { p_code: code }))} className="flex flex-col gap-2">
        <h2 className="font-semibold">{t('Join a company')}</h2>
        <p className="text-sm text-gray-600">{t('Ask your manager for the company code (or the invite link).')}</p>
        <div className="flex gap-2">
          <input
            className={`${input} font-mono uppercase tracking-widest`}
            required
            placeholder="ABCD1234"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button disabled={busy} className="rounded-md bg-gray-900 text-sm px-5 font-medium text-white hover:bg-gray-800 disabled:opacity-60">
            {t('Join')}
          </button>
        </div>
      </form>

      <div className="border-t border-gray-200" />

      <form onSubmit={(e) => run(e, () => supabase.rpc('create_company', { p_name: name }))} className="flex flex-col gap-2">
        <h2 className="font-semibold">{t('Start a new company')}</h2>
        <p className="text-sm text-gray-600">{t('You become its admin. It has its own employees, job sites and settings.')}</p>
        <div className="flex gap-2">
          <input className={input} required maxLength={100} placeholder={t('Company name')} value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={busy} className="rounded-lg border border-gray-300 px-5 font-medium hover:bg-gray-50 disabled:opacity-60">
            {t('Create')}
          </button>
        </div>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-3 text-sm">
        {onCancel && (
          <button className="text-gray-600 hover:underline" onClick={onCancel}>
            {t('Cancel')}
          </button>
        )}
        {!compact && (
          <button className="text-gray-600 hover:underline" onClick={() => supabase.auth.signOut({ scope: 'local' })}>
            {t('Sign out')}
          </button>
        )}
      </div>
    </div>
  );

  return compact ? card : <div className="flex flex-1 items-center justify-center p-6">{card}</div>;
}

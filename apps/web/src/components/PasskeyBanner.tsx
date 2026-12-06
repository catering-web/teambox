'use client';

/**
 * Offers Face ID / fingerprint sign-in (a passkey) once per device.
 * The phone does the face or finger scan; Supabase only stores a public key.
 */
import { useEffect, useState } from 'react';

import { isCancel, PASSKEY_KEY, passkeysSupported } from '@/lib/faceid';
import { useT } from '@/lib/i18n';
import { errorMessage, supabase } from '@/lib/supabase';

export default function PasskeyBanner() {
  const t = useT();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Reading localStorage must wait until the page is in the browser.
    const timer = setTimeout(() => setShow(passkeysSupported() && !localStorage.getItem(PASSKEY_KEY)), 0);
    return () => clearTimeout(timer);
  }, []);

  if (!show) return null;

  const close = (value: 'done' | 'dismissed') => {
    localStorage.setItem(PASSKEY_KEY, value);
    setShow(false);
  };

  async function setUp() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.registerPasskey();
    setBusy(false);
    if (!error) return close('done');
    const code = (error as { code?: string }).code;
    if (code === 'webauthn_credential_exists') return close('done');
    if (isCancel(error)) return; // user backed out
    setError(errorMessage(error));
  }

  return (
    <div className="border-b border-gray-200 bg-white">
      <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm md:px-8">
        <span className="flex-1">
          <span className="font-semibold">{t('Sign in faster with Face ID or fingerprint.')}</span>{' '}
          <span className="text-gray-700">{t('Next time, no password needed on this phone.')}</span>
          {error && <span className="block text-red-600">{error}</span>}
        </span>
        <button
          className="rounded-md bg-gray-900 text-sm px-4 py-1.5 font-medium text-white hover:bg-gray-800 disabled:opacity-60"
          disabled={busy}
          onClick={setUp}
        >
          {busy ? t('Waiting…') : t('Set up')}
        </button>
        <button className="text-gray-600 hover:underline" onClick={() => close('dismissed')}>
          {t('Not now')}
        </button>
      </div>
    </div>
  );
}

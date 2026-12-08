'use client';

import { Box, ScanFace } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage, PUBLIC_SITE_URL, supabase } from '@/lib/supabase';
import { isCancel, PASSKEY_KEY, passkeysSupported } from '@/lib/faceid';
import { LanguageSwitch, useT } from '@/lib/i18n';
import { isPhoneApp } from '@/lib/tracking';

export default function Login() {
  const t = useT();
  const [canPasskey, setCanPasskey] = useState(false);
  const [inApp, setInApp] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [joinCode, setJoinCode] = useState('');
  // Company from the registration link, e.g. { name: 'Bubbys house', form_questions: 6 }
  const [joining, setJoining] = useState<{ name: string; form_questions: number; as_manager?: boolean } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setCanPasskey(passkeysSupported());
      setInApp(isPhoneApp());
      // Opened from an invite link (…/?join=CODE): new employee sign-up, code filled in.
      const code = new URL(window.location.href).searchParams.get('join');
      if (code) {
        setJoinCode(code.toUpperCase());
        setMode('signup');
        supabase.rpc('company_for_join_code', { p_code: code }).then(({ data }) => {
          const row = (data as { name: string; form_questions: number; as_manager?: boolean }[] | null)?.[0];
          if (row) setJoining(row);
        });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    try {
      if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: PUBLIC_SITE_URL });
        if (error) throw error;
        setMessage({
          text: t('If {email} has a TeamBox account, we sent it a link. Open the email, tap the link, and choose a new password. Check spam if you don’t see it.', { email: email.trim() }),
          error: false,
        });
        return;
      }
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        // Employees sign up in the phone app, not on the website (managers may use the web).
        const code = joinCode.trim();
        if (!inApp && code) {
          const { data: found } = await supabase.rpc('company_for_join_code', { p_code: code });
          const row = (found as { as_manager: boolean }[] | null)?.[0];
          if (row && !row.as_manager) {
            setMessage({ text: t('Employees sign up in the TeamBox phone app. Download it, then create your account there with this company code.'), error: true });
            return;
          }
        }
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName, join_code: joinCode.trim().toUpperCase() } },
        });
        if (error) throw error;
        if (!data.session) {
          setMessage({
            text: joining
              ? joining.form_questions > 0
                ? t('Account created. Check your email and tap the confirmation link, then sign in here to fill in the registration form.')
                : t('Account created. Check your email and tap the confirmation link, then sign in here to join {company}.', {
                    company: joining.name,
                  })
              : t('Account created. Check your email to confirm it, then sign in.'),
            error: false,
          });
          setMode('signin');
        }
      }
    } catch (err) {
      setMessage({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function passkeySignIn() {
    setMessage(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPasskey();
    setBusy(false);
    if (!error) return localStorage.setItem(PASSKEY_KEY, 'done');
    if (isCancel(error)) return;
    const code = (error as { code?: string }).code;
    setMessage({
      text:
        code === 'webauthn_credential_not_found'
          ? t('Face ID isn’t set up for this account yet. Sign in with your password once, then tap “Set up”.')
          : errorMessage(error),
      error: true,
    });
  }

  const input =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';

  // Employee registration link opened on the website: send them to the app, with the code to type there.
  if (joining && !joining.as_manager && !inApp && mode === 'signup') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-white p-6 md:bg-transparent">
        <div className="flex w-full max-w-sm flex-col gap-5 md:rounded-xl md:border md:border-gray-200 md:bg-white md:p-8 md:shadow-sm">
          <span className="flex w-full items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-900 text-white">
              <Box size={20} />
            </span>
            <span className="text-lg font-semibold tracking-tight">TeamBox</span>
            <LanguageSwitch className="ml-auto" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t('Join {company} in the TeamBox app', { company: joining.name })}</h1>
            <p className="mt-1 text-sm text-gray-500">{t('Employees sign up and work in the TeamBox phone app.')}</p>
          </div>
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm text-gray-700">
            <li>
              <a href="/get-app" className="font-medium text-gray-900 underline underline-offset-2">
                {t('Download the TeamBox app')}
              </a>
            </li>
            <li>{t('Open it and tap “New employee? Create an account”.')}</li>
            <li>
              {t('Enter this company code:')}
              <div className="mt-2 rounded-md border border-gray-200 bg-gray-50 py-2 text-center font-mono text-2xl tracking-[0.3em] text-gray-900">
                {joinCode}
              </div>
            </li>
          </ol>
          <a
            href="/get-app"
            className="rounded-md bg-gray-900 px-4 py-3 text-center text-sm font-medium text-white hover:bg-gray-800"
          >
            {t('Get the app')}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-white p-6 md:bg-transparent">
      <form
        onSubmit={submit}
        className="flex w-full max-w-sm flex-col gap-3 md:rounded-xl md:border md:border-gray-200 md:bg-white md:p-8 md:shadow-sm"
      >
        <div className="mb-4 flex flex-col items-start gap-4">
          <span className="flex w-full items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-900 text-white">
              <Box size={20} />
            </span>
            <span className="text-lg font-semibold tracking-tight">TeamBox</span>
            <LanguageSwitch className="ml-auto" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              {mode === 'reset'
                ? t('Reset your password')
                : mode === 'signin'
                ? t('Sign in')
                : joining
                  ? joining.as_manager
                    ? t('Join {company} as a manager', { company: joining.name })
                    : t('Join {company}', { company: joining.name })
                  : t('Create your account')}
            </h1>
            <p className="text-sm text-gray-500">
              {mode === 'reset'
                ? t('Enter your sign-in email. We’ll email you a link to choose a new password.')
                : mode === 'signin'
                ? joining
                  ? t('Already have an account? Sign in to join {company}.', { company: joining.name })
                  : t('Clock in, see your tasks, and talk to your team.')
                : joining
                  ? joining.form_questions > 0
                    ? t('Create your account, then fill in the registration form ({count} questions).', {
                        count: joining.form_questions,
                      })
                    : t('Create your account. A manager will approve you.')
                  : t('Enter the company code from your manager, or skip it to start your own company.')}
            </p>
          </div>
        </div>
        {mode === 'signup' && (
          <>
            <input className={input} placeholder={t('Full name')} required autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            {!joining && (
              <input
                className={`${input} font-mono uppercase tracking-widest`}
                placeholder={t('Company code (from your manager)')}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
              />
            )}
          </>
        )}
        <input className={input} type="email" placeholder={t('Email')} required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        {mode !== 'reset' && (
        <input
          className={input}
          type="password"
          placeholder={t('Password')}
          required
          minLength={6}
          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        )}
        {mode === 'signin' && (
          <button
            type="button"
            className="-mt-1 self-end text-sm text-gray-500 hover:text-gray-900"
            onClick={() => {
              setMessage(null);
              setMode('reset');
            }}
          >
            {t('Forgot password?')}
          </button>
        )}
        {message && (
          <p className={message.error ? 'text-sm text-red-600' : 'text-sm text-green-700'}>{message.text}</p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-2 rounded-md bg-gray-900 text-sm px-4 py-2.5 font-medium text-white hover:bg-gray-800 disabled:opacity-60"
        >
          {busy ? t('Please wait…') : mode === 'reset' ? t('Email me a reset link') : mode === 'signin' ? t('Sign in') : t('Create account')}
        </button>
        {mode === 'signin' && canPasskey && (
          <button
            type="button"
            disabled={busy}
            onClick={passkeySignIn}
            className="flex items-center justify-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium hover:bg-gray-50 disabled:opacity-60"
          >
            <ScanFace size={16} /> {t('Sign in with Face ID / fingerprint')}
          </button>
        )}
        <button
          type="button"
          className="mt-2 text-sm text-gray-500 hover:text-gray-900"
          onClick={() => {
            setMessage(null);
            setMode(mode === 'signin' ? 'signup' : 'signin');
          }}
        >
          {mode === 'signin' ? t('New employee? Create an account') : mode === 'reset' ? t('Back to sign in') : t('Already have an account? Sign in')}
        </button>
        {!inApp && (
          <a href="/get-app" className="mt-4 border-t border-gray-100 pt-4 text-center text-sm text-gray-500 hover:text-gray-900">
            {t('Get the TeamBox phone app →')}
          </a>
        )}
      </form>
    </div>
  );
}

'use client';

/** My account: my name, sign-in email, password, and which notifications I get. */
import { X } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';

import { tr, useT } from '@/lib/i18n';
import { errorMessage, PUBLIC_SITE_URL, supabase } from '@/lib/supabase';

/**
 * Asks Supabase to change the sign-in email (it emails a confirmation link).
 * Makes sure the sign-in is fresh first; if the library still reports
 * "Auth session missing", sends the request directly with the current sign-in.
 */
async function requestEmailChange(email: string): Promise<{ message: string } | null> {
  let { data } = await supabase.auth.getSession();
  if (!data.session) ({ data } = await supabase.auth.refreshSession());
  const session = data.session;
  if (!session) return { message: tr('Your sign-in has expired. Sign out, sign back in, and try again.') };

  const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: PUBLIC_SITE_URL });
  if (!error) return null;
  if (!/session missing/i.test(error.message)) return error;

  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user?redirect_to=${encodeURIComponent(PUBLIC_SITE_URL)}`,
    {
      method: 'PUT',
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email }),
    },
  );
  if (res.ok) return null;
  const body = await res.json().catch(() => ({}));
  if (body.error_code === 'session_not_found') {
    return { message: tr('Your sign-in has expired. Sign out, sign back in, and try again.') };
  }
  return { message: body.msg || body.message || body.error_description || `Error ${res.status}` };
}

type Msg = { text: string; error: boolean } | null;

/** Notification settings. Each key is a notification kind (turned off = not sent to me). */
const NOTIFICATION_OPTIONS: { key: string; label: string; managersOnly?: boolean }[] = [
  { key: 'tracking_paused', label: 'Shift paused because location stopped' },
  { key: 'auto_clock_out', label: 'Automatic clock-outs' },
  { key: 'clock_out', label: 'A manager clocked me out' },
  { key: 'task', label: 'Tasks for me and overdue tasks' },
  { key: 'schedule', label: 'New or changed shifts in the schedule' },
  { key: 'join_request', label: 'New people waiting for approval', managersOnly: true },
  { key: 'registration', label: 'Registration forms filled in', managersOnly: true },
  { key: 'alert_left_site', label: 'Pop-up when someone leaves their job site', managersOnly: true },
  { key: 'alert_no_location', label: 'Pop-up when someone’s location stops', managersOnly: true },
  { key: 'late_clock_in', label: 'Someone hasn’t clocked in for their scheduled shift (and my own reminder)' },
  { key: 'task_overdue', label: 'A task is overdue', managersOnly: true },
  { key: 'task_out_of_range', label: 'An answer is out of range (e.g. a temperature too high)', managersOnly: true },
  { key: 'alert_long_shift', label: 'Pop-up when someone is clocked in 12+ hours', managersOnly: true },
  { key: 'popups', label: 'Also alert me when TeamBox is in the background (computer)' },
];

export default function AccountSettings({
  email,
  name,
  notificationsOff,
  isManager,
  onChanged,
  onClose,
}: {
  email: string;
  name: string;
  notificationsOff: string[];
  isManager: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);

  const [newName, setNewName] = useState(name);
  const [nameMsg, setNameMsg] = useState<Msg>(null);

  const [next, setNext] = useState('');
  const [message, setMessage] = useState<Msg>(null);

  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [passwordMsg, setPasswordMsg] = useState<Msg>(null);

  const [off, setOff] = useState<string[]>(notificationsOff);
  const [notifMsg, setNotifMsg] = useState<Msg>(null);

  async function changeName(e: FormEvent) {
    e.preventDefault();
    setBusy('name');
    setNameMsg(null);
    const { error } = await supabase.rpc('set_my_name', { p_name: newName.trim() });
    setBusy(null);
    if (error) return setNameMsg({ text: errorMessage(error), error: true });
    setNameMsg({ text: t('Name saved.'), error: false });
    onChanged();
  }

  async function changeEmail(e: FormEvent) {
    e.preventDefault();
    if (next.trim().toLowerCase() === email.toLowerCase()) {
      return setMessage({ text: t('That is already your sign-in email.'), error: true });
    }
    setBusy('email');
    setMessage(null);
    const error = await requestEmailChange(next.trim());
    setBusy(null);
    setMessage(
      error
        ? { text: errorMessage(error), error: true }
        : {
            text: t('Almost done: open the confirmation email sent to {next} (and, if one arrives, the one sent to {email}) and tap the link. Until then, keep signing in with {email}.', { next: next.trim(), email }),
            error: false,
          },
    );
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setPasswordMsg({ text: t('Use at least 8 characters.'), error: true });
    if (password !== password2) return setPasswordMsg({ text: t('The two passwords don’t match.'), error: true });
    setBusy('password');
    setPasswordMsg(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(null);
    if (error) {
      const sameAsOld = /different from the old/i.test(error.message);
      return setPasswordMsg({ text: sameAsOld ? t('That is already your password. Choose a new one.') : errorMessage(error), error: true });
    }
    setPassword('');
    setPassword2('');
    setPasswordMsg({ text: t('Password changed. Use the new one next time you sign in.'), error: false });
  }

  async function toggle(key: string, on: boolean) {
    const before = off;
    const updated = on ? off.filter((k) => k !== key) : [...off, key];
    setOff(updated);
    setNotifMsg(null);
    const { error } = await supabase.rpc('set_notifications_off', { p_kinds: updated });
    if (error) {
      setOff(before);
      return setNotifMsg({ text: errorMessage(error), error: true });
    }
    onChanged();
  }

  const input =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';
  const saveButton = (id: string, label: string) => (
    <div className="flex justify-end">
      <button
        disabled={busy !== null}
        className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60"
      >
        {busy === id ? t('Saving…') : label}
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-4" onClick={onClose}>
      <div
        className="flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-xl bg-white shadow-xl md:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-gray-100 px-5 py-4">
          <h2 className="flex-1 font-semibold">{t('My account')}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="flex flex-col divide-y divide-gray-100 overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <Section title={t('Name')}>
            <form onSubmit={changeName} className="flex flex-col gap-3">
              <input
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
                className={input}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <Message msg={nameMsg} />
              {saveButton('name', t('Save name'))}
            </form>
          </Section>

          <Section title={t('Sign-in email')}>
            <form onSubmit={changeEmail} className="flex flex-col gap-3">
              <div className="text-sm text-gray-500">
                {t('Signed in as')} <span className="font-medium text-gray-900">{email}</span>
              </div>
              <input
                type="email"
                required
                autoComplete="email"
                placeholder={t('New sign-in email')}
                className={input}
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
              <Message msg={message} />
              {saveButton('email', t('Change email'))}
            </form>
          </Section>

          <Section title={t('Password')}>
            <form onSubmit={changePassword} className="flex flex-col gap-3">
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder={t('New password (at least 8 characters)')}
                className={input}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <input
                type="password"
                required
                autoComplete="new-password"
                placeholder={t('Type it again')}
                className={input}
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
              />
              <Message msg={passwordMsg} />
              {saveButton('password', t('Change password'))}
            </form>
          </Section>

          <Section title={t('Notifications')}>
            <div className="flex flex-col">
              {NOTIFICATION_OPTIONS.filter((o) => isManager || !o.managersOnly).map((o) => {
                const on = !off.includes(o.key);
                return (
                  <label key={o.key} className="flex cursor-pointer items-center gap-3 py-2 text-sm">
                    <span className="flex-1">{t(o.label)}</span>
                    <input type="checkbox" className="peer sr-only" checked={on} onChange={(e) => toggle(o.key, e.target.checked)} />
                    <span className="relative h-6 w-10 shrink-0 rounded-full bg-gray-300 transition peer-checked:bg-emerald-600 peer-focus-visible:ring-4 peer-focus-visible:ring-gray-900/10 after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-4" />
                  </label>
                );
              })}
              <Message msg={notifMsg} />
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-4">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

function Message({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return <p className={`rounded-md p-3 text-sm ${msg.error ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-900'}`}>{msg.text}</p>;
}

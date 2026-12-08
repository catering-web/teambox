'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage, fetchSettings, supabase, type CompanySettings, type MyCompany } from '@/lib/supabase';

const TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Argentina/Buenos_Aires',
  'Europe/London',
  'Asia/Jerusalem',
];

export default function SettingsTab({ company, onCompanyChanged }: { company: MyCompany; onCompanyChanged: () => void }) {
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [companyName, setCompanyName] = useState(company.name);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchSettings().then((s) => active && setSettings(s));
    return () => {
      active = false;
    };
  }, []);

  if (!settings) return <p className="py-12 text-center text-gray-500">Loading…</p>;

  const set = <K extends keyof CompanySettings>(key: K, value: CompanySettings[K]) => {
    setSaved(false);
    setSettings({ ...settings, [key]: value });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    const { error } = await supabase
      .from('company_settings')
      .update({
        timezone: settings.timezone,
        require_selfie: settings.require_selfie,
        require_face_id: settings.require_face_id,
        face_id_method: settings.face_id_method ?? 'passkey',
        pause_when_no_location: settings.pause_when_no_location ?? true,
        max_shift_hours: settings.max_shift_hours,
        location_timeout_minutes: settings.location_timeout_minutes,
        outside_fence_minutes: settings.outside_fence_minutes,
        task_overdue_minutes: settings.task_overdue_minutes,
        // Only once the database has this setting, so saving still works before that update is run.
        ...(settings.late_clock_in_minutes !== undefined ? { late_clock_in_minutes: settings.late_clock_in_minutes } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('company_id', company.id);
    let nameError = null;
    if (!error && companyName.trim() && companyName.trim() !== company.name) {
      ({ error: nameError } = await supabase.from('companies').update({ name: companyName.trim() }).eq('id', company.id));
      if (!nameError) onCompanyChanged();
    }
    if (error || nameError) setError(errorMessage(error ?? nameError));
    else setSaved(true);
  }

  const input = 'rounded-lg border border-gray-300 px-3 py-2';

  return (
    <form onSubmit={save} className="flex max-w-2xl flex-col gap-5 rounded-lg border border-gray-200 bg-white p-6">
      <h2 className="text-lg font-semibold">Company settings</h2>

      <label className="flex flex-col gap-1 text-sm font-medium">
        Company name
        <input
          className={input}
          required
          maxLength={100}
          value={companyName}
          onChange={(e) => {
            setSaved(false);
            setCompanyName(e.target.value);
          }}
        />
        <span className="font-normal text-gray-500">Shown at the top of the app. Each company has its own settings.</span>
      </label>

      <label className="flex flex-col gap-1 text-sm font-medium">
        Time zone
        <select className={input} value={settings.timezone} onChange={(e) => set('timezone', e.target.value)}>
          {TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>{tz.split('/').pop()!.replace('_', ' ')} ({tz.split('/')[0]})</option>
          ))}
        </select>
        <span className="font-normal text-gray-500">Used for daily task times and which day a shift counts on.</span>
      </label>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={settings.require_selfie} onChange={(e) => set('require_selfie', e.target.checked)} />
        <span>
          <span className="font-medium">Require a selfie to clock in and out</span>
          <span className="block text-gray-500">Stops people clocking in for each other. Photos are private to managers.</span>
        </span>
      </label>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={settings.require_face_id} onChange={(e) => set('require_face_id', e.target.checked)} />
        <span>
          <span className="font-medium">Require Face ID / fingerprint to clock in and out</span>
          <span className="block text-gray-500">
            Proves the phone&apos;s owner is the one clocking in. You can excuse individual people in the Employees tab
            (e.g. a phone without Face ID).
          </span>
        </span>
      </label>
      {settings.require_face_id && (
        <div className="-mt-2 ml-7 flex flex-col gap-1.5 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="face_id_method"
              className="mt-1"
              checked={(settings.face_id_method ?? 'passkey') === 'phone'}
              onChange={() => set('face_id_method', 'phone')}
            />
            <span>
              <span className="font-medium">The phone&apos;s own fingerprint or face unlock</span>
              <span className="block text-gray-500">
                Recommended for Android. Uses whatever the phone has: fingerprint, face unlock, or its PIN/pattern if
                no fingerprint is set up. Needs the TeamBox app version 1.2 or newer.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="face_id_method"
              className="mt-1"
              checked={(settings.face_id_method ?? 'passkey') === 'passkey'}
              onChange={() => set('face_id_method', 'passkey')}
            />
            <span>
              <span className="font-medium">Passkey (Face ID / fingerprint, also works on the website)</span>
              <span className="block text-gray-500">Each person sets up a passkey on their phone once.</span>
            </span>
          </label>
        </div>
      )}

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={settings.pause_when_no_location ?? true}
          onChange={(e) => set('pause_when_no_location', e.target.checked)}
        />
        <span>
          <span className="font-medium">Pause the shift while location is blocked</span>
          <span className="block text-gray-500">
            If an employee turns off location, removes the app&apos;s permission, or closes the app, the shift pauses (that
            time is not paid) and you get a notification. It resumes by itself when location comes back.
          </span>
        </span>
      </label>

      <fieldset className="flex flex-col gap-3 rounded-lg border border-gray-200 p-4">
        <legend className="px-1 text-sm font-semibold">Automatic clock-out</legend>
        <OptionalNumber
          label="End shifts after"
          unit="hours"
          value={settings.max_shift_hours}
          fallback={12}
          min={1}
          max={24}
          step={0.5}
          onChange={(v) => set('max_shift_hours', v)}
        />
        <OptionalNumber
          label="End shifts when no location is received for"
          unit="minutes"
          value={settings.location_timeout_minutes}
          fallback={45}
          min={10}
          max={600}
          step={5}
          onChange={(v) => set('location_timeout_minutes', v)}
        />
        <OptionalNumber
          label="End shifts when someone stays outside the job site for"
          unit="minutes"
          value={settings.outside_fence_minutes}
          fallback={15}
          min={5}
          max={600}
          step={5}
          onChange={(v) => set('outside_fence_minutes', v)}
        />
        <p className="text-xs text-gray-500">
          Leaving the job site always alerts managers right away. With this on, the shift also ends at the moment they
          left, once they have been away this long.
        </p>
        <p className="text-xs text-gray-500">
          On the website, a closed page also stops location, so employees must keep the page open during shifts. The
          shift ends at the last time their location was received. Checked every 5 minutes.
        </p>
      </fieldset>

      <div className="flex flex-col gap-1">
        <OptionalNumber
          label="Alert managers when someone hasn't clocked in"
          unit="minutes after their scheduled start"
          value={settings.late_clock_in_minutes ?? null}
          fallback={30}
          min={5}
          max={240}
          step={5}
          onChange={(v) => set('late_clock_in_minutes', v)}
        />
        <p className="text-xs text-gray-500">
          Uses the published shifts in Schedule. The employee also gets a reminder.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-sm font-medium">
        Alert managers when a task is overdue by
        <span className="flex items-center gap-2">
          <input
            type="number"
            className={`${input} w-24`}
            min={5}
            max={1440}
            value={settings.task_overdue_minutes}
            onChange={(e) => set('task_overdue_minutes', Number(e.target.value))}
          />
          <span className="font-normal text-gray-600">minutes</span>
        </span>
      </label>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-3">
        <button className="rounded-md bg-gray-900 text-sm px-5 py-2 font-medium text-white hover:bg-gray-800">Save settings</button>
        {saved && <span className="text-sm text-green-700">Saved.</span>}
      </div>
    </form>
  );
}

function OptionalNumber(props: {
  label: string;
  unit: string;
  value: number | null;
  fallback: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number | null) => void;
}) {
  const on = props.value != null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <input type="checkbox" checked={on} onChange={(e) => props.onChange(e.target.checked ? props.fallback : null)} />
      <span>{props.label}</span>
      <input
        type="number"
        disabled={!on}
        className="w-24 rounded-lg border border-gray-300 px-2 py-1 disabled:bg-gray-100"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value ?? props.fallback}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="text-gray-600">{props.unit}</span>
    </div>
  );
}

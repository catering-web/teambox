'use client';

/**
 * Employee time clock in the browser.
 *
 * - Clock in/out uses the browser's location; the geofence check runs on the server.
 * - While clocked in AND this page is open, location is sent every ~minute
 *   (only when the person moved 50 m or 5 minutes passed).
 * - Browsers can't track once the page is closed or the phone is locked —
 *   that needs the phone app (apps/mobile), which uses the same database.
 */
import { Camera, CheckCircle2, MapPin, PauseCircle, Play, ScanFace, Square } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { confirmFaceId, FaceIdError, setUpFaceId } from '@/lib/faceid';
import { useT } from '@/lib/i18n';
import { getPosition, locationErrorMessage } from '@/lib/location';
import { takePhoto, uploadPhoto } from '@/lib/photos';
import { confirmPhoneUnlock, phoneUnlockSupported } from '@/lib/phone-unlock';
import { flushLocations, useTracker } from '@/lib/shift-tracker';
import { isPhoneApp, PROBLEM_TEXT } from '@/lib/tracking';
import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, fetchSettings, formatDuration, supabase, type CompanySettings } from '@/lib/supabase';
import LiveClock from './LiveClock';
import OpenTasksBanner from './OpenTasksBanner';

type OpenShift = { id: string; clock_in_at: string; job_sites: { name: string } | null };

type Pause = { started_at: string; ended_at: string | null; reason: string };

async function fetchClockData(userId: string) {
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const [open, week] = await Promise.all([
    supabase
      .from('time_entries')
      .select('id, clock_in_at, job_sites(name)')
      .eq('user_id', userId)
      .is('clock_out_at', null)
      .maybeSingle(),
    supabase
      .from('time_entries')
      .select('clock_in_at, clock_out_at, paused_seconds')
      .eq('user_id', userId)
      .gte('clock_in_at', monday.toISOString()),
  ]);
  const weekMs = (week.data ?? []).reduce(
    (sum, r) =>
      sum + ((r.clock_out_at ? new Date(r.clock_out_at).getTime() : Date.now()) - new Date(r.clock_in_at).getTime()) - (r.paused_seconds ?? 0) * 1000,
    0,
  );
  return { shift: (open.data as unknown as OpenShift | null) ?? null, weekMs };
}

export default function ClockTab({
  userId,
  faceIdExempt,
  selfieExempt,
  onOpenTasks,
}: {
  userId: string;
  faceIdExempt: boolean;
  selfieExempt: boolean;
  onOpenTasks: () => void;
}) {
  const t = useT();
  const [data, setData] = useState<{ shift: OpenShift | null; weekMs: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [settings, setSettings] = useState<CompanySettings | null>(null);
  // Re-load if a manager or auto clock-out ends this shift.
  const [version] = useChangeVersion('time_entries');

  const reload = useCallback(() => fetchClockData(userId).then(setData), [userId]);

  useEffect(() => {
    let active = true;
    fetchSettings().then((s) => active && setSettings(s));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchClockData(userId).then((d) => active && setData(d));
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      active = false;
      clearInterval(tick);
    };
  }, [userId, version]);

  // The location itself is sent by the ShiftTracker (keeps going on every screen).
  const tracker = useTracker();
  const [pauses, setPauses] = useState<Pause[]>([]);
  const shiftId = data?.shift?.id;
  useEffect(() => {
    if (!shiftId) return;
    let active = true;
    const load = () =>
      supabase.rpc('shift_pauses', { p_time_entry_id: shiftId }).then(({ data }) => active && setPauses((data as Pause[]) ?? []));
    load();
    const every = setInterval(load, 60_000);
    return () => {
      active = false;
      clearInterval(every);
    };
  }, [shiftId, tracker.lastSent, tracker.problem]);

  // Steps of a clock in/out. iPhones need a separate tap for Face ID and for the camera.
  const [faceIdPassed, setFaceIdPassed] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const faceIdRequired = !!settings?.require_face_id && !faceIdExempt;
  const selfieRequired = !!settings?.require_selfie && !selfieExempt;
  const waitingForSelfie = faceIdRequired && faceIdPassed && selfieRequired;

  /** Step 1 (own tap): Face ID / fingerprint. */
  async function checkFaceId() {
    setError(null);
    setBusy(true);
    try {
      if (settings?.face_id_method === 'phone' && phoneUnlockSupported()) await confirmPhoneUnlock();
      else await confirmFaceId(userId);
      setNeedsSetup(false);
      setFaceIdPassed(true);
      // No selfie needed: finish right away.
      if (!selfieRequired) await finish(null);
    } catch (err) {
      if (err instanceof FaceIdError) setNeedsSetup(err.needsSetup);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function setUp() {
    setError(null);
    setBusy(true);
    try {
      await setUpFaceId();
      setNeedsSetup(false);
      setError(null);
      setNotice(data?.shift ? t('Face ID is set up. Now tap Clock out again.') : t('Face ID is set up. Now tap Clock in again.'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Step 2 (own tap): selfie, location, and the actual clock in/out. */
  async function takeSelfieAndFinish() {
    setError(null);
    let photo: string | null = null;
    if (selfieRequired) {
      const file = await takePhoto('user');
      if (!file) {
        setError(data?.shift ? t('A selfie is needed to clock out. Tap the button and take a photo.') : t('A selfie is needed to clock in. Tap the button and take a photo.'));
        return;
      }
      setBusy(true);
      try {
        photo = await uploadPhoto(userId, data?.shift ? 'clock-out' : 'clock-in', file);
      } catch (err) {
        setError(errorMessage(err));
        setBusy(false);
        return;
      }
    }
    await finish(photo);
  }

  async function finish(photo: string | null) {
    setBusy(true);
    try {
      if (data?.shift) await clockOut(photo);
      else await clockIn(photo);
      setFaceIdPassed(false);
      setNotice(null);
      await reload();
    } catch (err) {
      setError(errorMessage(err));
      // Face ID only counts for 5 minutes; ask again if it ran out.
      if (/Face ID/.test(errorMessage(err))) setFaceIdPassed(false);
    } finally {
      setBusy(false);
    }
  }

  function onMainButton() {
    setNotice(null);
    if (faceIdRequired && !faceIdPassed) checkFaceId();
    else takeSelfieAndFinish();
  }

  async function clockIn(photo: string | null) {
    const pos = await getPosition().catch((e) => {
      throw new Error(locationErrorMessage(e));
    });
    const { error } = await supabase.rpc('clock_in', {
      p_lat: pos.coords.latitude,
      p_lng: pos.coords.longitude,
      p_accuracy_m: pos.coords.accuracy ?? null,
      p_photo_path: photo,
    });
    if (error) throw error;
  }

  async function clockOut(photo: string | null) {
    let lat: number | null = null;
    let lng: number | null = null;
    try {
      const pos = await getPosition();
      lat = pos.coords.latitude;
      lng = pos.coords.longitude;
      await flushLocations({ lat, lng, accuracy: pos.coords.accuracy ?? null });
    } catch {
      // Clocking out still works without a location.
      await flushLocations().catch(() => {});
    }
    const { error } = await supabase.rpc('clock_out', { p_lat: lat, p_lng: lng, p_photo_path: photo });
    if (error) throw error;
  }

  if (!data) return <p className="py-12 text-center text-gray-500">{t('Loading…')}</p>;
  const { shift, weekMs } = data;
  const paused = shift ? pauses.find((p) => !p.ended_at) : undefined;
  const pausedMs = shift
    ? pauses.reduce((sum, p) => sum + ((p.ended_at ? new Date(p.ended_at).getTime() : now) - new Date(p.started_at).getTime()), 0)
    : 0;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5">
      <LiveClock big />
      <OpenTasksBanner userId={userId} onOpen={onOpenTasks} />
      <div className="rounded-xl border border-gray-200 bg-white p-6 text-center shadow-sm">
        {shift ? (
          <>
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              {t('On the clock')}
            </div>
            <div className="mt-3 text-5xl font-semibold tracking-tight tabular-nums">
              {formatDuration(now - new Date(shift.clock_in_at).getTime())}
            </div>
            <div className="mt-1 flex items-center justify-center gap-1.5 text-sm text-gray-500">
              <MapPin size={14} />
              {t('{site} · since {time}', {
                site: shift.job_sites?.name ?? t('Job site'),
                time: new Date(shift.clock_in_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
              })}
            </div>
          </>
        ) : (
          <>
            <div className="inline-flex items-center gap-2 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
              <span className="h-2 w-2 rounded-full bg-gray-400" />
              {t('Off the clock')}
            </div>
            <p className="mx-auto mt-3 max-w-xs text-sm text-gray-500">
              {t('Go to your job site and press Clock In. Your location is only shared while you are clocked in.')}
            </p>
          </>
        )}
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {needsSetup && (
        <button
          disabled={busy}
          onClick={setUp}
          className="flex items-center justify-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-60"
        >
          <ScanFace size={16} /> {t('Set up Face ID on this phone')}
        </button>
      )}

      <button
        onClick={onMainButton}
        disabled={busy}
        className={`mx-auto flex h-40 w-40 flex-col items-center justify-center gap-2 rounded-full text-center text-xl font-semibold text-white shadow-lg ring-8 transition active:scale-[0.98] disabled:opacity-60 ${
          waitingForSelfie
            ? 'bg-gray-900 ring-gray-900/10 hover:bg-gray-800'
            : shift
              ? 'bg-red-600 ring-red-600/10 hover:bg-red-700'
              : 'bg-emerald-600 ring-emerald-600/10 hover:bg-emerald-700'
        }`}
      >
        {busy ? (
          <span className="text-base font-medium">{t('Checking…')}</span>
        ) : waitingForSelfie ? (
          <>
            <Camera size={34} strokeWidth={1.8} />
            {t('Take selfie')}
          </>
        ) : shift ? (
          <>
            <Square size={30} strokeWidth={1.8} />
            {t('Clock out')}
          </>
        ) : (
          <>
            <Play size={32} strokeWidth={1.8} />
            {t('Clock in')}
          </>
        )}
      </button>
      {waitingForSelfie && !busy && (
        <p className="-mt-2 flex items-center justify-center gap-1.5 text-center text-sm text-emerald-700">
          <CheckCircle2 size={15} /> {shift ? t('Face ID confirmed. Now take your selfie to clock out.') : t('Face ID confirmed. Now take your selfie to clock in.')}
        </p>
      )}

      {shift && (paused || tracker.problem) && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <div className="flex items-center gap-2 font-semibold">
            <PauseCircle size={16} /> {paused ? t('Your shift is paused') : t('Location problem')}
          </div>
          <p className="mt-1">
            {t(tracker.problem ? PROBLEM_TEXT[tracker.problem] : 'We are not getting your location. Keep the TeamBox app open with location on.')}
          </p>
          {paused && (
            <p className="mt-1 text-red-800/80">
              {t('Paused since {time}. Time while paused is not paid. It resumes by itself once your location is back.', {
                time: new Date(paused.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
              })}
            </p>
          )}
        </div>
      )}

      {shift && !paused && !tracker.problem && (
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          {isPhoneApp() ? (
            <>
              <strong>{t('Location is on')}</strong> {t('while you’re clocked in, even with the phone locked or another app open.')}{' '}
              {t('If location is turned off or the app is closed, your shift is paused until location is back.')}
            </>
          ) : (
            <>
              <strong>{t('Keep this page open')}</strong> {t('during your shift so your location stays up to date.')}
            </>
          )}
          {tracker.lastSent &&
            ' ' + t('Last update sent {time}.', { time: new Date(tracker.lastSent).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}
        </div>
      )}

      {shift && pausedMs > 0 && (
        <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-3">
          <span className="text-sm text-gray-500">{t('Paused this shift (not paid)')}</span>
          <span className="text-lg font-semibold tabular-nums text-red-700">{formatDuration(pausedMs)}</span>
        </div>
      )}

      <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-3">
        <span className="text-sm text-gray-500">{t('Hours this week')}</span>
        <span className="text-lg font-semibold tabular-nums">{formatDuration(weekMs)}</span>
      </div>
    </div>
  );
}

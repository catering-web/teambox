'use client';

/**
 * Manager alerts: pops up a notice when someone
 *  - leaves their job site while clocked in,
 *  - stops sending location for 5+ minutes (their shift is paused),
 *  - has been clocked in 12+ hours (probably forgot to clock out).
 * Also shows a desktop notification when this browser tab is in the background
 * (if the manager allowed notifications).
 */
import { useEffect, useRef, useState } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import { formatDuration, supabase, type CurrentShift } from '@/lib/supabase';

const STALE_AFTER_MS = 5 * 60 * 1000; // same as when the server pauses the shift
const LONG_SHIFT_MS = 12 * 60 * 60 * 1000;

type Alert = { key: string; title: string; detail: string; tone: 'red' | 'yellow' };

function alertsFor(shifts: CurrentShift[], now: number): Alert[] {
  const out: Alert[] = [];
  for (const s of shifts) {
    const name = s.full_name || 'An employee';
    const site = s.site_name ?? 'their job site';
    if (!s.last_inside) {
      out.push({ key: `outside:${s.time_entry_id}`, tone: 'red', title: `${name} left ${site}`, detail: 'Still clocked in but outside the geofence.' });
    }
    const silent = now - new Date(s.last_seen_at).getTime();
    if (silent > STALE_AFTER_MS) {
      out.push({ key: `stale:${s.time_entry_id}`, tone: 'yellow', title: `No location from ${name}`, detail: `Last update ${formatDuration(silent)} ago. Their page may be closed or their phone off.` });
    }
    const onShift = now - new Date(s.clock_in_at).getTime();
    if (onShift > LONG_SHIFT_MS) {
      out.push({ key: `long:${s.time_entry_id}`, tone: 'yellow', title: `${name} clocked in ${formatDuration(onShift)}`, detail: 'They may have forgotten to clock out.' });
    }
  }
  return out;
}

/** Which setting (in My account → Notifications) turns each kind of alert off. */
const ALERT_SETTING: Record<string, string> = { outside: 'alert_left_site', stale: 'alert_no_location', long: 'alert_long_shift' };

export default function AlertsWatcher({ onOpen, off = [] }: { onOpen: () => void; off?: string[] }) {
  const offKey = off.join(',');
  const [toasts, setToasts] = useState<Alert[]>([]);
  const [tick, setTick] = useState(0);
  const [version] = useChangeVersion('time_entries,location_pings');
  const activeKeys = useRef<Set<string>>(new Set());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );

  // Re-check every minute too, so "no location" and "long shift" alerts fire on time.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let active = true;
    supabase
      .from('current_shifts')
      .select('*')
      .then(({ data }) => {
        if (!active) return;
        const muted = offKey.split(',');
        const current = alertsFor((data as CurrentShift[]) ?? [], Date.now()).filter(
          (a) => !muted.includes(ALERT_SETTING[a.key.split(':')[0]]),
        );
        const fresh = current.filter((a) => !activeKeys.current.has(a.key));
        activeKeys.current = new Set(current.map((a) => a.key));
        // Drop toasts whose problem has cleared (e.g. they walked back on site).
        setToasts((prev) => [...prev.filter((t) => activeKeys.current.has(t.key)), ...fresh].slice(-5));
        if (fresh.length && !muted.includes('popups') && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          for (const a of fresh) new Notification(a.title, { body: a.detail, tag: a.key });
        }
      });
    return () => {
      active = false;
    };
  }, [version, tick, offKey]);

  const dismiss = (key: string) => setToasts((prev) => prev.filter((t) => t.key !== key));

  return (
    <div className="pointer-events-none fixed left-4 right-4 bottom-4 z-40 flex flex-col gap-2 sm:left-auto sm:w-80">
      {toasts.map((t) => (
        <div
          key={t.key}
          className={`pointer-events-auto rounded-lg border bg-white p-3 shadow-lg ${t.tone === 'red' ? 'border-red-300' : 'border-yellow-300'}`}
        >
          <div className="flex items-start gap-2">
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${t.tone === 'red' ? 'bg-red-500' : 'bg-yellow-500'}`} />
            <button className="flex-1 text-left" onClick={onOpen}>
              <div className="text-sm font-semibold">{t.title}</div>
              <div className="text-xs text-gray-600">{t.detail}</div>
            </button>
            <button className="text-gray-400 hover:text-gray-700" aria-label="Dismiss" onClick={() => dismiss(t.key)}>
              ×
            </button>
          </div>
        </div>
      ))}
      {permission === 'default' && toasts.length > 0 && (
        <button
          className="pointer-events-auto self-end rounded-md bg-gray-900 text-sm px-3 py-1.5 text-xs text-white"
          onClick={() => Notification.requestPermission().then(setPermission)}
        >
          Also alert me when this tab is in the background
        </button>
      )}
    </div>
  );
}

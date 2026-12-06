'use client';

/**
 * Follows the phone's location while someone is clocked in.
 *
 * - In the phone app (Android/iPhone): native background location. Keeps
 *   working with the screen locked or another app open; Android shows a small
 *   "Clocked in" notification while it runs (required by Android).
 * - In a browser: the browser's location, which stops when the page closes.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

import { tr } from './i18n';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';

export type Fix = { lat: number; lng: number; accuracy: number | null; time: number };

/**
 * How hard to track (saves battery when it's safe to):
 * - saver: well inside the job site: Wi-Fi/cell towers, one reading a minute.
 * - precise: near the fence edge or outside: GPS every 10 seconds.
 * - normal: no job site to compare with: GPS every 15 seconds.
 */
export type PowerMode = 'saver' | 'precise' | 'normal';
const MODES: Record<PowerMode, { interval: number; priority: 'high' | 'balanced' }> = {
  saver: { interval: 60_000, priority: 'balanced' },
  precise: { interval: 10_000, priority: 'high' },
  normal: { interval: 15_000, priority: 'high' },
};

export type Tracking = { stop: () => void; setMode: (mode: PowerMode) => void };

/** Why location is not coming in. */
export type TrackingProblem = 'location_off' | 'permission_denied' | 'no_signal' | 'unavailable';

export const PROBLEM_TEXT: Record<TrackingProblem, string> = {
  location_off: 'Location is turned off on this phone. Turn it on to resume your shift.',
  permission_denied: 'TeamBox is not allowed to use your location. In the phone settings, set Location to "Allow all the time" to resume your shift.',
  no_signal: 'Your phone can’t find its location right now. Make sure location is on and you are not in airplane mode.',
  unavailable: 'Location tracking could not start on this phone.',
};

/**
 * True inside the TeamBox phone app. Checks several signs, because on some
 * phones the app's connection to the page is set up a moment after the page starts.
 */
export function isPhoneApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { androidBridge?: unknown; webkit?: { messageHandlers?: { bridge?: unknown } } };
  const ua = navigator.userAgent;
  return (
    Capacitor.isNativePlatform() ||
    !!w.androidBridge ||
    !!w.webkit?.messageHandlers?.bridge ||
    /\bTeamBoxApp\b/.test(ua) ||
    // Android in-app page (the app's WebView) rather than Chrome.
    (/Android/.test(ua) && /; wv\)/.test(ua))
  );
}

// TeamBox's patched add-on (patches/background-geolocation) also takes interval/priority and has setPowerMode.
type GeoPlugin = Omit<BackgroundGeolocationPlugin, 'addWatcher'> & {
  addWatcher(
    options: Parameters<BackgroundGeolocationPlugin['addWatcher']>[0] & { interval?: number; priority?: 'high' | 'balanced' },
    callback: Parameters<BackgroundGeolocationPlugin['addWatcher']>[1],
  ): Promise<string>;
  setPowerMode(options: { id: string; interval: number; priority: 'high' | 'balanced'; distanceFilter?: number }): Promise<void>;
};
let plugin: GeoPlugin | null = null;
const getPlugin = () => (plugin ??= registerPlugin<GeoPlugin>('BackgroundGeolocation'));

/** Waits (up to ~5 s) until the app's native side is ready. */
async function nativeReady(): Promise<boolean> {
  for (let i = 0; i < 25; i++) {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundGeolocation')) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * Starts following the location. Returns a function that stops it.
 * onProblem(null) means location is coming in again.
 */
export function startTracking(onFix: (fix: Fix) => void, onProblem: (problem: TrackingProblem | null) => void): Tracking {
  let stopped = false;
  let mode: PowerMode = 'precise';
  let inner: Tracking | null = null;

  if (isPhoneApp()) {
    nativeReady().then((ready) => {
      if (stopped) return;
      inner = ready ? startNative(onFix, onProblem, mode) : startBrowser(onFix, onProblem);
    });
  } else {
    inner = startBrowser(onFix, onProblem);
  }
  return {
    stop: () => {
      stopped = true;
      inner?.stop();
    },
    setMode: (m) => {
      mode = m;
      inner?.setMode(m);
    },
  };
}

function startNative(
  onFix: (fix: Fix) => void,
  onProblem: (problem: TrackingProblem | null) => void,
  startMode: PowerMode,
): Tracking {
  const geo = getPlugin();
  let mode = startMode;
  let stopped = false;
  let watcherId: string | null = null;
  let lastFix = Date.now();
  let askedSettings = false;
  let firstStart = true;

  const add = () => {
    const ask = firstStart;
    firstStart = false;
    geo
      .addWatcher(
        {
          backgroundTitle: tr('Clocked in'),
          backgroundMessage: tr('Your location is shared with your manager until you clock out.'),
          requestPermissions: ask,
          stale: false,
          distanceFilter: 0, // the tracker thins points out itself
          ...MODES[mode],
        },
        (location, error) => {
          if (error) {
            const off = /disabled/i.test(error.message ?? '');
            onProblem(error.code === 'NOT_AUTHORIZED' ? (off ? 'location_off' : 'permission_denied') : 'unavailable');
            if (error.code === 'NOT_AUTHORIZED' && !off && !askedSettings) {
              askedSettings = true;
              if (window.confirm(tr('This app needs your location while you are clocked in. Open settings now?'))) {
                geo.openSettings();
              }
            }
            return;
          }
          if (location) {
            lastFix = Date.now();
            onProblem(null);
            onFix({ lat: location.latitude, lng: location.longitude, accuracy: location.accuracy ?? null, time: location.time ?? Date.now() });
          }
        },
      )
      .then((id) => {
        if (stopped) geo.removeWatcher({ id });
        else watcherId = id;
      })
      .catch(() => onProblem('unavailable'));
  };

  const restart = () => {
    if (watcherId) geo.removeWatcher({ id: watcherId });
    watcherId = null;
    add();
  };

  add();
  // Android doesn't say when location is switched off mid-shift: fixes just stop.
  // If none came for 3 minutes, restart the watcher, which reports why.
  const watchdog = setInterval(() => {
    if (Date.now() - lastFix > 3 * 60_000) {
      onProblem('no_signal');
      restart();
    }
  }, 60_000);

  return {
    stop: () => {
      stopped = true;
      clearInterval(watchdog);
      if (watcherId) geo.removeWatcher({ id: watcherId });
    },
    setMode: (m) => {
      if (m === mode) return;
      mode = m;
      // App 1.1 doesn't have power modes: it just keeps tracking at full power.
      if (watcherId) geo.setPowerMode({ id: watcherId, distanceFilter: 0, ...MODES[m] }).catch(() => {});
    },
  };
}

function startBrowser(onFix: (fix: Fix) => void, onProblem: (problem: TrackingProblem | null) => void): Tracking {
  if (!('geolocation' in navigator)) {
    onProblem('unavailable');
    return { stop: () => {}, setMode: () => {} };
  }
  const id = navigator.geolocation.watchPosition(
    (pos) => {
      onProblem(null);
      onFix({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null, time: pos.timestamp });
    },
    (err) => onProblem(err.code === 1 ? 'permission_denied' : err.code === 2 ? 'location_off' : 'no_signal'),
    { enableHighAccuracy: true, maximumAge: 30_000 },
  );
  return { stop: () => navigator.geolocation.clearWatch(id), setMode: () => {} };
}

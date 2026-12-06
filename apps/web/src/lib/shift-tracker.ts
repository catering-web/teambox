'use client';

/**
 * Sends the location for the open shift, no matter which screen of the app is
 * open. Started by the dashboard; the clock screen reads its status and calls
 * flushLocations() right before clocking out so the last points are kept.
 */
import { useSyncExternalStore } from 'react';

import { supabase } from './supabase';
import { startTracking, type Fix, type Tracking, type TrackingProblem } from './tracking';

type Point = { lat: number; lng: number; accuracy: number | null; recorded_at: string };
export type TrackerState = { shiftId: string | null; problem: TrackingProblem | null; lastSent: number | null };

const MIN_MOVE_M = 30;
const HEARTBEAT_MS = 2 * 60 * 1000; // keep a point at least this often, even when standing still
const UPLOAD_EVERY_MS = 60 * 1000;

let state: TrackerState = { shiftId: null, problem: null, lastSent: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<TrackerState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export function useTracker(): TrackerState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

let buffer: Point[] = [];
let current: Tracking | null = null;
let site: { lat: number; lng: number; radius_m: number } | null = null;
let deepInside = 0; // readings in a row well inside the site

/** Battery saving only well inside the fence; precise GPS near the edge or outside. */
const SAVER_MARGIN_M = 75; // must be this far inside the fence edge
const PRECISE_MARGIN_M = 40; // go back to GPS when closer than this to the edge

function chooseMode(fix: Fix) {
  if (!current) return;
  if (!site) return current.setMode('normal');
  const toEdge = site.radius_m - metersBetween(site, fix); // negative = outside
  const accuracy = fix.accuracy ?? 50;
  if (toEdge - accuracy / 2 < PRECISE_MARGIN_M) {
    deepInside = 0;
    return current.setMode('precise');
  }
  if (toEdge - accuracy / 2 >= SAVER_MARGIN_M && ++deepInside >= 2) current.setMode('saver');
}
let timer: ReturnType<typeof setInterval> | null = null;
let lastKept: { lat: number; lng: number; t: number } | null = null;
let lastUpload = 0;
let reported: TrackingProblem | null = null;
let uploading: Promise<void> | null = null;

async function upload(): Promise<void> {
  if (uploading) await uploading;
  lastUpload = Date.now();
  if (buffer.length === 0) return;
  const points = buffer;
  buffer = [];
  uploading = (async () => {
    const { error } = await supabase.rpc('record_locations', { p_points: points });
    if (error) buffer = [...points, ...buffer].slice(-2000); // no internet: retry next time
    else set({ lastSent: Date.now() });
  })();
  await uploading;
  uploading = null;
}

/** Tells the server (once per change) why the location stopped, so the shift is paused. */
function report(problem: TrackingProblem | null) {
  if (state.problem !== problem) set({ problem });
  const serverReason = problem === 'location_off' || problem === 'permission_denied' ? problem : null;
  if (serverReason === reported) return;
  reported = serverReason;
  supabase.rpc('report_tracking_problem', { p_reason: serverReason }).then(() => {}, () => {});
}

function keep(fix: Fix, force = false) {
  if (!force) chooseMode(fix);
  const p = { lat: fix.lat, lng: fix.lng, t: fix.time };
  if (!force && lastKept && metersBetween(lastKept, p) < MIN_MOVE_M && p.t - lastKept.t < HEARTBEAT_MS) return;
  lastKept = p;
  buffer.push({ lat: p.lat, lng: p.lng, accuracy: fix.accuracy, recorded_at: new Date(p.t).toISOString() });
  // Timers can sleep while the phone is locked, so new locations also trigger uploads.
  if (Date.now() - lastUpload >= UPLOAD_EVERY_MS) void upload();
}

/** Starts (or keeps) tracking for this open shift; null stops it. */
export function trackShift(shiftId: string | null) {
  if (shiftId === state.shiftId) return;
  current?.stop();
  current = null;
  site = null;
  deepInside = 0;
  if (timer) clearInterval(timer);
  timer = null;
  lastKept = null;
  reported = null;
  set({ shiftId, problem: null });
  if (!shiftId) {
    void upload();
    return;
  }
  lastUpload = Date.now();
  current = startTracking(keep, report);
  // The job site's fence decides when it's safe to save battery.
  supabase
    .from('time_entries')
    .select('job_sites(lat, lng, radius_m)')
    .eq('id', shiftId)
    .maybeSingle()
    .then(({ data }) => {
      const s = (data as { job_sites: typeof site } | null)?.job_sites ?? null;
      if (state.shiftId === shiftId) site = s;
    });
  timer = setInterval(() => void upload(), UPLOAD_EVERY_MS);
}

/** Adds the clock-out spot and sends everything still waiting. Call before clock_out. */
export async function flushLocations(last?: { lat: number; lng: number; accuracy: number | null }) {
  if (last && state.shiftId) keep({ ...last, time: Date.now() }, true);
  await upload();
}

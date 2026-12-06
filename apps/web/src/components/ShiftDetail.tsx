'use client';

/**
 * Pop-up with everything about one shift: the route on the map (updates live
 * while the shift is open, saved afterwards), every time they left the job
 * site, clock-in/out selfies, times, and how the shift ended.
 */
import { LogOut, MapPin, PauseCircle, Radio } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';

import { photoUrls } from '@/lib/photos';
import { useTableChanges } from '@/lib/realtime';
import { CLOCK_OUT_REASONS, formatDuration, supabase, type Site } from '@/lib/supabase';
import type { ShiftEnd, TrailPoint } from './MapView';

const MapView = dynamic(() => import('./MapView'), { ssr: false });

type ShiftRow = {
  id: string;
  clock_in_at: string;
  clock_out_at: string | null;
  clock_in_photo: string | null;
  clock_out_photo: string | null;
  clock_out_reason: string | null;
  clock_in_lat: number | null;
  clock_in_lng: number | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  paused_seconds: number;
  notes: string | null;
  profiles: { full_name: string } | null;
  job_sites: Site | null;
};

export type SiteExit = {
  id: string;
  time_entry_id: string;
  left_at: string;
  returned_at: string | null;
  max_distance_m: number | null;
};

export type Pause = { started_at: string; ended_at: string | null; reason: string };

export const PAUSE_REASONS: Record<string, string> = {
  location_off: 'Turned off location',
  permission_denied: 'Took away the app’s location permission',
  no_location: 'No location received (app closed, phone off, or no signal)',
};

type Detail = {
  shift: ShiftRow;
  trail: TrailPoint[];
  exits: SiteExit[];
  pauses: Pause[];
  photos: Map<string, string>;
  loadedAt: number;
};

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const distance = (m: number | null) => (m == null ? '' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

async function fetchDetail(timeEntryId: string): Promise<Detail | null> {
  const [s, p, x, g] = await Promise.all([
    supabase
      .from('time_entries')
      .select(
        'id, clock_in_at, clock_out_at, clock_in_photo, clock_out_photo, clock_out_reason, clock_in_lat, clock_in_lng, clock_out_lat, clock_out_lng, paused_seconds, notes, profiles(full_name), job_sites(*)',
      )
      .eq('id', timeEntryId)
      .single(),
    supabase
      .from('location_pings')
      .select('lat, lng, recorded_at, inside_site')
      .eq('time_entry_id', timeEntryId)
      .order('recorded_at')
      .limit(5000),
    supabase.from('site_exits').select('*').eq('time_entry_id', timeEntryId).order('left_at'),
    supabase.rpc('shift_pauses', { p_time_entry_id: timeEntryId }),
  ]);
  const shift = s.data as unknown as ShiftRow;
  if (!shift) return null;
  const photos = await photoUrls([shift.clock_in_photo, shift.clock_out_photo]);
  return {
    shift,
    trail: (p.data as TrailPoint[]) ?? [],
    exits: (x.data as SiteExit[]) ?? [],
    pauses: (g.data as Pause[]) ?? [],
    photos,
    loadedAt: Date.now(),
  };
}

export default function ShiftDetail({ timeEntryId, onClose }: { timeEntryId: string; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    fetchDetail(timeEntryId).then((d) => active && d && setDetail(d));
    return () => {
      active = false;
    };
  }, [timeEntryId, version]);

  // Live: new location points and exits for this shift redraw the route as they arrive.
  useTableChanges('location_pings,site_exits,tracking_problems', bump, `time_entry_id=eq.${timeEntryId}`);

  const dateTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const open = detail && !detail.shift.clock_out_at;
  const awayMs = (detail?.exits ?? []).reduce(
    (sum, e) =>
      sum +
      ((e.returned_at ? new Date(e.returned_at).getTime() : detail?.shift.clock_out_at ? new Date(detail.shift.clock_out_at).getTime() : (detail?.loadedAt ?? 0)) -
        new Date(e.left_at).getTime()),
    0,
  );

  const pausedMs = (detail?.pauses ?? []).reduce(
    (sum, g) => sum + ((g.ended_at ? new Date(g.ended_at).getTime() : (detail?.loadedAt ?? 0)) - new Date(g.started_at).getTime()),
    0,
  );
  const ends: ShiftEnd[] = [];
  if (detail) {
    const sh = detail.shift;
    const first = detail.trail[0];
    const last = detail.trail[detail.trail.length - 1];
    if (sh.clock_in_lat != null && sh.clock_in_lng != null) {
      ends.push({ kind: 'in', lat: sh.clock_in_lat, lng: sh.clock_in_lng, label: `IN ${time(sh.clock_in_at)}` });
    } else if (first) {
      ends.push({ kind: 'in', lat: first.lat, lng: first.lng, label: `IN ${time(sh.clock_in_at)}` });
    }
    if (sh.clock_out_at) {
      if (sh.clock_out_lat != null && sh.clock_out_lng != null) {
        ends.push({ kind: 'out', lat: sh.clock_out_lat, lng: sh.clock_out_lng, label: `OUT ${time(sh.clock_out_at)}` });
      } else if (last) {
        ends.push({ kind: 'out', lat: last.lat, lng: last.lng, label: `OUT ${time(sh.clock_out_at)} · last known spot` });
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col gap-4 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {!detail ? (
          <p className="py-12 text-center text-gray-500">Loading…</p>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <h2 className="flex items-center gap-2 text-xl font-semibold">
                  {detail.shift.profiles?.full_name || 'Unnamed'}
                  {open && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      <Radio size={12} /> Live
                    </span>
                  )}
                </h2>
                <p className="text-sm text-gray-600">
                  {detail.shift.job_sites?.name ?? 'Job site'} · {dateTime(detail.shift.clock_in_at)} →{' '}
                  {detail.shift.clock_out_at ? dateTime(detail.shift.clock_out_at) : 'still clocked in'} ·{' '}
                  {formatDuration(
                    (detail.shift.clock_out_at ? new Date(detail.shift.clock_out_at).getTime() : detail.loadedAt) -
                      new Date(detail.shift.clock_in_at).getTime(),
                  )}
                </p>
                {pausedMs > 0 && (
                  <p className="mt-1 text-sm font-medium text-red-700">
                    Paused {formatDuration(pausedMs)} (not paid) · paid {formatDuration(
                      Math.max(
                        0,
                        (detail.shift.clock_out_at ? new Date(detail.shift.clock_out_at).getTime() : detail.loadedAt) -
                          new Date(detail.shift.clock_in_at).getTime() -
                          pausedMs,
                      ),
                    )}
                  </p>
                )}
                {detail.shift.clock_out_reason && CLOCK_OUT_REASONS[detail.shift.clock_out_reason] && (
                  <p className="mt-1 text-sm font-medium text-amber-800">{CLOCK_OUT_REASONS[detail.shift.clock_out_reason]}</p>
                )}
                {detail.shift.notes && <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">{detail.shift.notes}</p>}
              </div>
              <button className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50" onClick={onClose}>
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_220px]">
              <div>
                <MapView
                  sites={detail.shift.job_sites ? [detail.shift.job_sites] : []}
                  trail={detail.trail}
                  ends={ends}
                  className="h-[420px] w-full rounded-lg border border-gray-200"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Route: {detail.trail.length} location points{open ? ', updating live' : ', saved with the shift'}. Red dashed =
                  outside the job site, grey dotted = no location (shift paused). Green IN / red OUT = where they clocked in and out.
                </p>
              </div>
              <div className="flex flex-col gap-4">
                <section>
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <PauseCircle size={13} /> Location stopped
                  </h3>
                  {detail.pauses.length === 0 ? (
                    <p className="text-sm text-gray-500">Location came in the whole shift.</p>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {detail.pauses.map((g) => (
                        <li key={g.started_at} className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm">
                          <div className="font-medium">
                            {time(g.started_at)} → {g.ended_at ? time(g.ended_at) : 'still no location'}
                            <span className="font-normal text-gray-500">
                              {' '}
                              · {formatDuration((g.ended_at ? new Date(g.ended_at).getTime() : detail.loadedAt) - new Date(g.started_at).getTime())}
                            </span>
                          </div>
                          <div className="text-xs text-gray-600">{PAUSE_REASONS[g.reason] ?? g.reason}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section>
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <LogOut size={13} /> Left the job site
                  </h3>
                  {detail.exits.length === 0 ? (
                    <p className="text-sm text-gray-500">Stayed on site the whole shift.</p>
                  ) : (
                    <>
                      <p className="mb-2 text-sm font-medium text-red-700">
                        {detail.exits.length}× · {formatDuration(awayMs)} away in total
                      </p>
                      <ul className="flex flex-col gap-1.5">
                        {detail.exits.map((e) => (
                          <li key={e.id} className="rounded-md border border-red-100 bg-red-50/60 px-2.5 py-1.5 text-sm">
                            <div className="font-medium">
                              {time(e.left_at)} → {e.returned_at ? time(e.returned_at) : open ? 'still away' : 'did not return'}
                            </div>
                            <div className="flex items-center gap-1 text-xs text-gray-600">
                              {formatDuration(
                                (e.returned_at ? new Date(e.returned_at).getTime() : detail.loadedAt) - new Date(e.left_at).getTime(),
                              )}
                              {e.max_distance_m != null && (
                                <>
                                  {' '}
                                  · <MapPin size={11} /> up to {distance(e.max_distance_m)} away
                                </>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
                <div className="flex flex-row gap-3 md:flex-col">
                  <Photo label="Clock-in selfie" url={detail.photos.get(detail.shift.clock_in_photo ?? '')} />
                  <Photo label="Clock-out selfie" url={detail.photos.get(detail.shift.clock_out_photo ?? '')} />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Photo({ label, url }: { label: string; url?: string }) {
  return (
    <figure className="flex-1">
      <figcaption className="mb-1 text-xs font-medium text-gray-600">{label}</figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL, not optimizable */}
          <img src={url} alt={label} className="aspect-square w-full rounded-lg border border-gray-200 object-cover" />
        </a>
      ) : (
        <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-dashed border-gray-300 text-xs text-gray-400">
          No photo
        </div>
      )}
    </figure>
  );
}

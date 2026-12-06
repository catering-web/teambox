'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';

import { errorMessage, fetchTeams, formatDuration, supabase, type CurrentShift, type Site, type Team } from '@/lib/supabase';
import type { TrailPoint } from './MapView';
import ShiftDetail, { PAUSE_REASONS } from './ShiftDetail';
import TeamFilter from './TeamFilter';
import LiveClock from './LiveClock';

const MapView = dynamic(() => import('./MapView'), { ssr: false });

/** No location update for this long → flag it (phone off, no signal, tracking disabled). */
const STALE_AFTER_MS = 5 * 60 * 1000; // same as when the server pauses the shift

export default function LiveTab() {
  const [allShifts, setShifts] = useState<CurrentShift[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState('');
  const team = teams.find((t) => t.id === teamId);
  const shifts = team ? allShifts.filter((s) => team.members.includes(s.user_id)) : allShifts;
  const [sites, setSites] = useState<Site[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [routes, setRoutes] = useState<{ id: string; userId: string; points: TrailPoint[] }[]>([]);
  const [showRoutes, setShowRoutes] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visibleRoutes = useMemo(
    () => (showRoutes ? routes.filter((r) => !team || team.members.includes(r.userId)) : []),
    [routes, showRoutes, team],
  );

  useEffect(() => {
    let active = true;
    const load = () =>
      Promise.all([
        supabase.from('current_shifts').select('*').order('clock_in_at'),
        supabase.from('job_sites').select('*').eq('active', true),
      ]).then(async ([s, j]) => {
        if (!active) return;
        const open = (s.data as CurrentShift[]) ?? [];
        // Everyone's route since they clocked in, for the live route lines.
        const pings = open.length
          ? (
              await supabase
                .from('location_pings')
                .select('time_entry_id, lat, lng, recorded_at, inside_site')
                .in('time_entry_id', open.map((o) => o.time_entry_id))
                .order('recorded_at')
                .limit(5000)
            ).data ?? []
          : [];
        if (!active) return;
        setShifts(open);
        setSites((j.data as Site[]) ?? []);
        setRoutes(
          open.map((o) => ({
            id: o.time_entry_id,
            userId: o.user_id,
            points: (pings as (TrailPoint & { time_entry_id: string })[]).filter((p) => p.time_entry_id === o.time_entry_id),
          })),
        );
        setNow(Date.now());
      });

    load();
    fetchTeams().then((t) => active && setTeams(t));
    // Reload (at most every 2 s) whenever someone clocks in/out or sends a location.
    const reloadSoon = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(load, 2000);
    };
    const channel = supabase
      .channel('live-dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, reloadSoon)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'location_pings' }, reloadSoon)
      .subscribe();
    const tick = setInterval(load, 60_000);
    return () => {
      active = false;
      supabase.removeChannel(channel);
      clearInterval(tick);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const outside = shifts.filter((s) => !s.last_inside).length;
  const stale = shifts.filter((s) => s.tracking_problem || now - new Date(s.last_seen_at).getTime() > STALE_AFTER_MS).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="md:hidden">
        <LiveClock big />
      </div>
      {teams.length > 0 && (
        <div className="-mb-2 flex justify-end">
          <TeamFilter teams={teams} value={teamId} onChange={setTeamId} />
        </div>
      )}
      <div className="grid grid-cols-3 gap-4">
        <Stat label="On the clock" value={shifts.length} />
        <Stat label="Outside their job site" value={outside} alert={outside > 0} />
        <Stat label="Paused (no location)" value={stale} alert={stale > 0} />
      </div>

      <div className="flex flex-col gap-2">
        <MapView sites={sites} people={shifts} focus={focus} routes={visibleRoutes} />
        <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} />
            Show routes since clock-in (updates live)
          </label>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-5 rounded bg-indigo-600" /> On site
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0 w-5 border-t-2 border-dashed border-red-600" /> Outside the job site
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3 font-medium">Employee</th>
              <th className="px-4 py-3 font-medium">Job site</th>
              <th className="px-4 py-3 font-medium">Clocked in</th>
              <th className="px-4 py-3 font-medium">Time on shift</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {shifts.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                  Nobody is clocked in right now.
                </td>
              </tr>
            )}
            {shifts.map((s) => {
              const seenAgo = now - new Date(s.last_seen_at).getTime();
              return (
                <tr
                  key={s.time_entry_id}
                  className="cursor-pointer border-t border-gray-100 hover:bg-gray-50"
                  onClick={() =>
                    s.last_lat != null && s.last_lng != null && setFocus({ lat: s.last_lat, lng: s.last_lng })
                  }
                >
                  <td className="px-4 py-3 font-medium">{s.full_name || 'Unnamed'}</td>
                  <td className="px-4 py-3">{s.site_name ?? '—'}</td>
                  <td className="px-4 py-3">
                    {new Date(s.clock_in_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </td>
                  <td className="px-4 py-3">{formatDuration(now - new Date(s.clock_in_at).getTime())}</td>
                  <td className="px-4 py-3">
                    {s.tracking_problem || seenAgo > STALE_AFTER_MS ? (
                      <span
                        className="flex flex-col items-start gap-0.5"
                        title={PAUSE_REASONS[s.tracking_problem ?? 'no_location']}
                      >
                        <Badge color="yellow">
                          Paused · location stopped{' '}
                          {new Date(
                            s.tracking_problem && s.tracking_problem !== 'no_location' && s.tracking_problem_since
                              ? s.tracking_problem_since
                              : s.last_seen_at,
                          ).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                        </Badge>
                        <span className="text-xs text-gray-500">{PAUSE_REASONS[s.tracking_problem ?? 'no_location']}</span>
                      </span>
                    ) : !s.last_inside ? (
                      <Badge color="red">Outside site</Badge>
                    ) : (
                      <Badge color="green">On site</Badge>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="rounded px-2 py-1 text-gray-700 hover:bg-gray-100"
                      onClick={() => setDetailId(s.time_entry_id)}
                    >
                      Route &amp; selfie
                    </button>
                    <button
                      className="rounded px-2 py-1 text-red-600 hover:bg-red-50"
                      onClick={() => forceClockOut(s)}
                    >
                      Clock out
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {detailId && <ShiftDetail timeEntryId={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

async function forceClockOut(s: CurrentShift) {
  const note = prompt(`Clock out ${s.full_name || 'this employee'} now? Optional note for the timesheet:`, '');
  if (note === null) return; // cancelled
  const { error } = await supabase.rpc('manager_clock_out', { p_time_entry_id: s.time_entry_id, p_note: note });
  if (error) alert(errorMessage(error));
}

function Stat({ label, value, alert }: { label: string; value: number; alert?: boolean }) {
  return (
    <div
      className={`rounded-lg border bg-white p-3 shadow-sm md:p-4 ${alert ? 'border-red-200 bg-red-50' : 'border-gray-200'}`}
    >
      <div className="text-xs leading-tight text-gray-500 md:text-sm">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums md:text-3xl ${alert ? 'text-red-700' : ''}`}>{value}</div>
    </div>
  );
}

export function Badge({ color, children }: { color: 'red' | 'yellow' | 'green' | 'gray'; children: React.ReactNode }) {
  const styles = {
    red: 'bg-red-50 text-red-700 ring-red-600/15',
    yellow: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
    gray: 'bg-gray-50 text-gray-600 ring-gray-500/15',
  }[color];
  const dot = { red: 'bg-red-500', yellow: 'bg-amber-500', green: 'bg-emerald-500', gray: 'bg-gray-400' }[color];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${styles}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

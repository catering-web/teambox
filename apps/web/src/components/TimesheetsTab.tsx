'use client';

import { useEffect, useMemo, useState } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import { CLOCK_OUT_REASONS, fetchTeams, money, supabase, type Team } from '@/lib/supabase';
import TeamFilter from './TeamFilter';
import { Badge } from './LiveTab';
import ShiftDetail, { type SiteExit } from './ShiftDetail';

type Row = {
  id: string;
  user_id: string;
  clock_in_at: string;
  clock_out_at: string | null;
  clock_out_inside: boolean | null;
  clock_out_reason: string | null;
  hourly_rate: number | null;
  paused_seconds: number;
  profiles: { full_name: string } | null;
  job_sites: { name: string } | null;
};

const toDateInput = (d: Date) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

/** Paid hours: the shift minus the time it was paused (no location). */
function paidHours(r: Pick<Row, 'clock_in_at' | 'clock_out_at' | 'paused_seconds'>) {
  const end = r.clock_out_at ? new Date(r.clock_out_at).getTime() : Date.now();
  return Math.max(0, (end - new Date(r.clock_in_at).getTime()) / 3_600_000 - (r.paused_seconds ?? 0) / 3600);
}

export default function TimesheetsTab() {
  const today = new Date();
  const [from, setFrom] = useState(toDateInput(new Date(today.getTime() - 13 * 86_400_000)));
  const [to, setTo] = useState(toDateInput(today));
  const [result, setResult] = useState<{
    key: string;
    rows: Row[];
    rates: Map<string, number | null>;
    exits: Map<string, SiteExit[]>;
  } | null>(null);
  /** Minutes away from the site during a shift. */
  const awayMinutes = (r: Row) =>
    (result?.exits.get(r.id) ?? []).reduce(
      (s, e) =>
        s +
        ((e.returned_at ? new Date(e.returned_at) : r.clock_out_at ? new Date(r.clock_out_at) : new Date()).getTime() -
          new Date(e.left_at).getTime()) /
          60000,
      0,
    );
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const rangeKey = `${from}|${to}`;
  const loading = result?.key !== rangeKey;
  const team = teams.find((t) => t.id === teamId);
  const rows = useMemo(
    () => (result?.rows ?? []).filter((r) => !team || team.members.includes(r.user_id)),
    [result, team],
  );
  /** Rate saved on the shift, or the person's current rate in this company if the shift has none. */
  const rateOf = useMemo(() => {
    const rates = result?.rates ?? new Map<string, number | null>();
    return (r: Row) => r.hourly_rate ?? rates.get(r.user_id) ?? null;
  }, [result]);
  // Re-fetch live when anyone clocks in/out or a manager corrects a shift.
  const [version] = useChangeVersion('time_entries');

  useEffect(() => {
    let active = true;
    fetchTeams().then((t) => active && setTeams(t));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    end.setDate(end.getDate() + 1);
    Promise.all([
      supabase
        .from('time_entries')
        .select(
          'id, user_id, clock_in_at, clock_out_at, clock_out_inside, clock_out_reason, hourly_rate, paused_seconds, profiles(full_name), job_sites(name)',
        )
        .gte('clock_in_at', start.toISOString())
        .lt('clock_in_at', end.toISOString())
        .order('clock_in_at', { ascending: false }),
      supabase.from('company_members').select('user_id, hourly_rate'),
    ]).then(async ([shifts, members]) => {
      const list = (shifts.data as unknown as Row[]) ?? [];
      // Times each shift's person left the job site (recorded by the server from the location points).
      const exits = list.length
        ? (
            await supabase
              .from('site_exits')
              .select('*')
              .in('time_entry_id', list.map((r) => r.id))
          ).data ?? []
        : [];
      if (!active) return;
      const rates = new Map((members.data ?? []).map((m) => [m.user_id as string, m.hourly_rate as number | null]));
      const byShift = new Map<string, SiteExit[]>();
      for (const e of exits as SiteExit[]) byShift.set(e.time_entry_id, [...(byShift.get(e.time_entry_id) ?? []), e]);
      setResult({ key: `${from}|${to}`, rows: list, rates, exits: byShift });
    });
    return () => {
      active = false;
    };
  }, [from, to, version]);

  const totals = useMemo(() => {
    const byPerson = new Map<string, { name: string; hours: number; cost: number; shifts: number }>();
    for (const r of rows) {
      const t = byPerson.get(r.user_id) ?? { name: r.profiles?.full_name || 'Unnamed', hours: 0, cost: 0, shifts: 0 };
      const h = paidHours(r);
      t.hours += h;
      t.cost += h * (rateOf(r) ?? 0);
      t.shifts += 1;
      byPerson.set(r.user_id, t);
    }
    return [...byPerson.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows, rateOf]);
  const grandCost = totals.reduce((s, t) => s + t.cost, 0);
  const grandHours = totals.reduce((s, t) => s + t.hours, 0);

  function exportCsv() {
    const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');
    const lines = [
      ['Employee', 'Job site', 'Clock in', 'Clock out', 'Hours', 'Hourly rate', 'Labor cost', 'Clocked out on site', 'Times left site', 'Minutes away', 'Minutes paused (not paid)'],
      ...rows.map((r) => {
        const h = paidHours(r);
        const rate = rateOf(r);
        return [
          r.profiles?.full_name ?? '',
          r.job_sites?.name ?? '',
          fmt(r.clock_in_at),
          fmt(r.clock_out_at),
          r.clock_out_at ? h.toFixed(2) : 'still clocked in',
          rate != null ? rate.toFixed(2) : '',
          r.clock_out_at && rate != null ? (h * rate).toFixed(2) : '',
          r.clock_out_inside == null ? '' : r.clock_out_inside ? 'yes' : 'no',
          result?.exits.get(r.id)?.length ?? 0,
          Math.round(awayMinutes(r)),
          Math.round((r.paused_seconds ?? 0) / 60),
        ];
      }),
    ];
    const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `timesheets_${from}_to_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const input = 'rounded-lg border border-gray-300 bg-white px-3 py-2';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          From
          <input type="date" className={`${input} block`} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm font-medium">
          To
          <input type="date" className={`${input} block`} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <TeamFilter teams={teams} value={teamId} onChange={setTeamId} />
        <button
          onClick={exportCsv}
          disabled={rows.length === 0}
          className="ml-auto rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-50"
        >
          Export CSV for payroll
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {totals.length > 0 && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
            <div className="text-sm text-blue-900">Total labor</div>
            <div className="text-2xl font-bold text-blue-950">{money(grandCost)}</div>
            <div className="text-xs text-blue-800">{grandHours.toFixed(1)} h</div>
          </div>
        )}
        {totals.map((t) => (
          <div key={t.name} className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="text-sm text-gray-600">{t.name}</div>
            <div className="text-2xl font-bold">{t.hours.toFixed(1)} h</div>
            <div className="text-xs text-gray-500">
              {t.shifts} shifts · {money(t.cost)}
            </div>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3 font-medium">Employee</th>
              <th className="px-4 py-3 font-medium">Job site</th>
              <th className="px-4 py-3 font-medium">Clock in</th>
              <th className="px-4 py-3 font-medium">Clock out</th>
              <th className="px-4 py-3 text-right font-medium">Hours</th>
              <th className="px-4 py-3 text-right font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                  No shifts in this date range.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr
                key={r.id}
                className="cursor-pointer border-t border-gray-100 hover:bg-gray-50"
                title="Click for the route map and selfies"
                onClick={() => setDetailId(r.id)}
              >
                <td className="px-4 py-3 font-medium">{r.profiles?.full_name || 'Unnamed'}</td>
                <td className="px-4 py-3">
                  <span className="flex flex-wrap items-center gap-2">
                    {r.job_sites?.name ?? '—'}
                    {(result?.exits.get(r.id)?.length ?? 0) > 0 && (
                      <span title="Times this person left the job site during the shift. Click the row for the route.">
                        <Badge color="red">
                          Left site {result!.exits.get(r.id)!.length}× · {Math.round(awayMinutes(r))} min
                        </Badge>
                      </span>
                    )}
                    {r.paused_seconds > 0 && (
                      <span title="Time with no location (location off or app closed). Not counted in the hours.">
                        <Badge color="yellow">Paused {Math.round(r.paused_seconds / 60)} min</Badge>
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-4 py-3">{new Date(r.clock_in_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                <td className="px-4 py-3">
                  {r.clock_out_at ? (
                    <span className="flex items-center gap-2">
                      {new Date(r.clock_out_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      {r.clock_out_inside === false && <Badge color="yellow">Off site</Badge>}
                      {r.clock_out_reason && CLOCK_OUT_REASONS[r.clock_out_reason] && (
                        <Badge color="gray">{CLOCK_OUT_REASONS[r.clock_out_reason]}</Badge>
                      )}
                    </span>
                  ) : (
                    <Badge color="green">On the clock</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {paidHours(r).toFixed(2)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                  {rateOf(r) != null ? money(paidHours(r) * (rateOf(r) ?? 0)) : (
                    <span className="text-gray-400" title="Set a pay rate in the Employees tab">no rate</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detailId && <ShiftDetail timeEntryId={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

'use client';

/**
 * All answers to one task across days, side by side:
 * one row per day, one column per person (or one column when one person does it for the team).
 * Made for recurring reports, e.g. the daily morning fridge temperatures.
 */
import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { photoUrls } from '@/lib/photos';
import { useChangeVersion } from '@/lib/realtime';
import { supabase, type Task, type TaskOccurrence } from '@/lib/supabase';
import { Badge } from './LiveTab';
import { ResponseValue } from './TasksTab';

const RANGES = [7, 14, 30, 90];

export default function TaskHistory({
  tasks,
  names,
  timezone,
}: {
  tasks: Task[];
  names: Map<string, string>;
  timezone: string;
}) {
  // Recurring tasks first: they're the ones with a history worth comparing.
  const sorted = useMemo(
    () => [...tasks].sort((a, b) => Number(b.repeat === 'daily') - Number(a.repeat === 'daily') || a.title.localeCompare(b.title)),
    [tasks],
  );
  const [taskId, setTaskId] = useState(sorted[0]?.id ?? '');
  const [days, setDays] = useState(14);
  const [result, setResult] = useState<{ key: string; rows: TaskOccurrence[]; photos: Map<string, string> } | null>(null);
  const [version] = useChangeVersion('task_occurrences');
  const task = sorted.find((t) => t.id === taskId);
  const key = `${taskId}|${days}`;

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    supabase
      .from('task_occurrences')
      .select('*')
      .eq('task_id', taskId)
      .gte('due_at', since)
      .lte('due_at', new Date().toISOString())
      .order('due_at', { ascending: false })
      .limit(2000)
      .then(async ({ data }) => {
        const rows = (data as TaskOccurrence[]) ?? [];
        const photos = await photoUrls(rows.map((r) => r.response_photo));
        if (active) setResult({ key: `${taskId}|${days}`, rows, photos });
      });
    return () => {
      active = false;
    };
  }, [taskId, days, version]);

  const rows = useMemo(() => (result?.key === key ? result.rows : []), [result, key]);
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: timezone }); // YYYY-MM-DD
  const dayLabel = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  // Columns: each person who had this task (or a single "Team" column).
  const shared = task?.completion === 'anyone';
  const people = useMemo(() => {
    const ids = [...new Set(rows.map((r) => r.user_id).filter((x): x is string => !!x))];
    return ids.sort((a, b) => (names.get(a) ?? '').localeCompare(names.get(b) ?? ''));
  }, [rows, names]);
  const dates = useMemo(() => [...new Set(rows.map((r) => dayOf(r.due_at)))], [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const cell = (date: string, person: string | null) =>
    rows.filter((r) => dayOf(r.due_at) === date && (shared || r.user_id === person));

  const done = rows.filter((r) => r.completed_at);
  const missed = rows.length - done.length;
  const numbers = done.map((r) => r.response_number).filter((n): n is number => n != null);
  const flagged = done.filter((r) => r.out_of_range).length;

  function exportCsv() {
    if (!task) return;
    const lines = [
      ['Date', 'Person', 'Answer', 'Out of range', 'Done at', 'Photo', 'Latitude', 'Longitude'],
      ...rows.map((r) => [
        dayOf(r.due_at),
        names.get(r.completed_by ?? r.user_id ?? '') ?? (r.user_id ? 'Former team member' : 'Team'),
        r.completed_at ? String(r.response_number ?? r.response_text ?? 'done') : 'MISSED',
        r.out_of_range ? 'yes' : '',
        r.completed_at ? new Date(r.completed_at).toLocaleString() : '',
        r.response_photo ? 'yes' : '',
        r.response_lat ?? '',
        r.response_lng ?? '',
      ]),
    ];
    const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${task.title.replace(/[^\w-]+/g, '_')}_last_${days}_days.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (sorted.length === 0) {
    return <p className="rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">No tasks yet.</p>;
  }

  const select = 'rounded-md border border-gray-300 bg-white px-3 py-2 text-sm';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium">
          Task
          <select className={select} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            {sorted.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
                {t.repeat === 'daily' ? ' (daily)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Period
          <select className={select} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {RANGES.map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={exportCsv}
          disabled={rows.length === 0}
          className="flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
        >
          <Download size={15} /> Export CSV
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Done" value={`${done.length} of ${rows.length}`} />
        <Stat label="Missed" value={missed} alert={missed > 0} />
        {numbers.length > 0 ? (
          <Stat
            label={`Average${task?.unit ? ` (${task.unit})` : ''}`}
            value={`${round(numbers.reduce((s, n) => s + n, 0) / numbers.length)}  ·  ${round(Math.min(...numbers))}–${round(Math.max(...numbers))}`}
          />
        ) : (
          <Stat label="With photo" value={done.filter((r) => r.response_photo).length} />
        )}
        <Stat label="Out of range" value={flagged} alert={flagged > 0} />
      </div>

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="sticky left-0 bg-gray-50 px-4 py-3 font-medium">Day</th>
              {shared ? (
                <th className="px-4 py-3 font-medium">Answer</th>
              ) : (
                people.map((p) => (
                  <th key={p} className="whitespace-nowrap px-4 py-3 font-medium">
                    {names.get(p) ?? 'Former team member'}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {dates.length === 0 && (
              <tr>
                <td colSpan={Math.max(2, people.length + 1)} className="px-4 py-10 text-center text-gray-500">
                  {result?.key === key ? 'Nothing in this period yet.' : 'Loading…'}
                </td>
              </tr>
            )}
            {dates.map((d) => (
              <tr key={d} className="border-t border-gray-100 align-top">
                <td className="sticky left-0 whitespace-nowrap bg-white px-4 py-3 font-medium">{dayLabel(d)}</td>
                {(shared ? [null] : people).map((p) => (
                  <td key={p ?? 'team'} className="px-4 py-3">
                    {cell(d, p).length === 0 ? (
                      <span className="text-gray-300">—</span>
                    ) : (
                      cell(d, p).map((r) => (
                        <div key={r.id} className="flex flex-col gap-0.5">
                          {r.completed_at ? (
                            <>
                              {task?.response_type === 'check' && !r.response_photo ? (
                                <Badge color="green">Done</Badge>
                              ) : (
                                <ResponseValue occ={r} task={task} photos={result?.photos ?? new Map()} />
                              )}
                              <span className="text-xs text-gray-400">
                                {new Date(r.completed_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                {shared && r.completed_by && ` · ${names.get(r.completed_by) ?? ''}`}
                              </span>
                            </>
                          ) : (
                            <Badge color="red">Missed</Badge>
                          )}
                        </div>
                      ))
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {task?.repeat !== 'daily' && (
        <p className="text-xs text-gray-500">
          This is a one-time task. To get a report every day, create the task with <strong>Every day</strong> in Manage tasks.
        </p>
      )}
    </div>
  );
}

const round = (n: number) => Math.round(n * 10) / 10;

function Stat({ label, value, alert }: { label: string; value: string | number; alert?: boolean }) {
  return (
    <div className={`rounded-lg border bg-white p-3 shadow-sm ${alert ? 'border-red-200 bg-red-50' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${alert ? 'text-red-700' : ''}`}>{value}</div>
    </div>
  );
}

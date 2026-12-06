'use client';

/**
 * Shift schedule.
 * Managers: week grid (people × days), add/edit shifts, copy a week ahead, publish.
 * Employees: their published upcoming shifts.
 */
import { ChevronLeft, ChevronRight, Copy, MapPin, Plus, Send, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { useT } from '@/lib/i18n';
import { useChangeVersion } from '@/lib/realtime';
import {
  errorMessage,
  fetchTeam,
  fetchTeams,
  money,
  supabase,
  type Profile,
  type Site,
  type Team,
  type TeamMember,
} from '@/lib/supabase';
import TeamFilter from './TeamFilter';

type Shift = {
  id: string;
  user_id: string | null;
  job_site_id: string | null;
  starts_at: string;
  ends_at: string;
  notes: string | null;
  published_at: string | null;
};

const DAY_MS = 86_400_000;

function mondayOf(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const hoursOf = (s: Shift) => (new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 3_600_000;
const toTimeInput = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const toDateInput = (d: Date) => d.toLocaleDateString('en-CA');

export default function ScheduleTab({ me, isManager }: { me: Profile; isManager: boolean }) {
  return isManager ? <ManagerSchedule /> : <MySchedule me={me} />;
}

/* ------------------------------------------------------------------ */
/* Manager: week grid                                                  */
/* ------------------------------------------------------------------ */

function ManagerSchedule() {
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const [teamId, setTeamId] = useState('');
  const [data, setData] = useState<{
    key: string;
    shifts: Shift[];
    people: TeamMember[];
    sites: Site[];
    teams: Team[];
    rates: Map<string, number | null>;
  } | null>(null);
  const [editing, setEditing] = useState<{ shift: Shift | null; userId: string | null; day: Date } | null>(null);
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, reload] = useChangeVersion('shifts');
  const weekKey = week.toISOString();

  useEffect(() => {
    let active = true;
    const end = addDays(week, 7);
    Promise.all([
      supabase
        .from('shifts')
        .select('*')
        .gte('starts_at', week.toISOString())
        .lt('starts_at', end.toISOString())
        .order('starts_at'),
      fetchTeam(),
      supabase.from('job_sites').select('*').eq('active', true).order('name'),
      fetchTeams(),
      supabase.from('company_members').select('user_id, hourly_rate'),
    ]).then(([s, people, sites, teams, rates]) => {
      if (!active) return;
      setData({
        key: weekKey,
        shifts: (s.data as Shift[]) ?? [],
        people,
        sites: (sites.data as Site[]) ?? [],
        teams,
        rates: new Map((rates.data ?? []).map((r) => [r.user_id as string, r.hourly_rate as number | null])),
      });
    });
    return () => {
      active = false;
    };
  }, [week, weekKey, version]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const team = data?.teams.find((t) => t.id === teamId);
  const people = (data?.people ?? []).filter((p) => !team || team.members.includes(p.id));
  const shifts = (data?.shifts ?? []).filter((s) => !team || (s.user_id && team.members.includes(s.user_id)));
  const unassigned = shifts.filter((s) => !s.user_id);
  const drafts = shifts.filter((s) => !s.published_at).length;
  const siteName = (id: string | null) => data?.sites.find((s) => s.id === id)?.name;
  const totalHours = shifts.reduce((s, x) => s + hoursOf(x), 0);
  const totalCost = shifts.reduce((s, x) => s + hoursOf(x) * (x.user_id ? (data?.rates.get(x.user_id) ?? 0) : 0), 0);
  const weekLabel = `${week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${addDays(week, 6).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;

  async function publish() {
    const { data: n, error } = await supabase.rpc('publish_shifts', {
      p_from: week.toISOString(),
      p_to: addDays(week, 7).toISOString(),
    });
    setNotice(error ? errorMessage(error) : `Published ${n} shift${n === 1 ? '' : 's'}. Everyone on the schedule was notified.`);
    reload();
  }

  const cellShifts = (userId: string | null, day: Date) =>
    shifts.filter((s) => s.user_id === userId && sameDay(new Date(s.starts_at), day));

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1">
          <button className="rounded-md border border-gray-300 bg-white p-2 hover:bg-gray-50" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
            <ChevronLeft size={16} />
          </button>
          <button className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm hover:bg-gray-50" onClick={() => setWeek(mondayOf(new Date()))}>
            This week
          </button>
          <button className="rounded-md border border-gray-300 bg-white p-2 hover:bg-gray-50" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
            <ChevronRight size={16} />
          </button>
          <span className="ml-2 text-sm font-semibold">{weekLabel}</span>
        </div>
        <div className="ml-auto flex flex-wrap items-end gap-2">
          {data && <TeamFilter teams={data.teams} value={teamId} onChange={setTeamId} />}
          <button
            className="flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
            disabled={shifts.length === 0}
            onClick={() => setCopying(true)}
          >
            <Copy size={15} /> Copy week
          </button>
          <button
            className="flex items-center gap-2 rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-40"
            disabled={drafts === 0}
            onClick={publish}
          >
            <Send size={15} /> Publish{drafts > 0 ? ` (${drafts})` : ''}
          </button>
        </div>
      </div>
      {notice && (
        <p className="flex items-center rounded-md border border-gray-200 bg-white px-3 py-2 text-sm">
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} className="text-gray-400 hover:text-gray-900">
            <X size={15} />
          </button>
        </p>
      )}

      {/* Week grid */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="w-full min-w-[900px] table-fixed text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs text-gray-500">
            <tr>
              <th className="sticky left-0 w-40 bg-gray-50 px-3 py-2.5 font-medium uppercase tracking-wide">Person</th>
              {days.map((d) => (
                <th key={d.toISOString()} className={`px-2 py-2.5 font-medium ${sameDay(d, new Date()) ? 'text-gray-900' : ''}`}>
                  <div className="uppercase tracking-wide">{d.toLocaleDateString(undefined, { weekday: 'short' })}</div>
                  <div className={`text-sm ${sameDay(d, new Date()) ? 'font-semibold' : 'font-normal'}`}>{d.getDate()}</div>
                </th>
              ))}
              <th className="w-24 px-3 py-2.5 text-right font-medium uppercase tracking-wide">Week</th>
            </tr>
          </thead>
          <tbody>
            {!data || data.key !== weekKey ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-gray-500">Loading…</td>
              </tr>
            ) : (
              [...people.map((p) => ({ id: p.id as string | null, name: p.full_name || 'Unnamed' })), ...(unassigned.length ? [{ id: null, name: 'Open shifts' }] : [])].map(
                (row) => {
                  const mine = shifts.filter((s) => s.user_id === row.id);
                  const hours = mine.reduce((s, x) => s + hoursOf(x), 0);
                  return (
                    <tr key={row.id ?? 'open'} className="border-t border-gray-100 align-top">
                      <td className="sticky left-0 truncate bg-white px-3 py-2 font-medium">{row.name}</td>
                      {days.map((d) => (
                        <td key={d.toISOString()} className="group px-1.5 py-1.5">
                          <div className="flex min-h-12 flex-col gap-1">
                            {cellShifts(row.id, d).map((s) => (
                              <button
                                key={s.id}
                                onClick={() => setEditing({ shift: s, userId: s.user_id, day: d })}
                                className={`rounded-md border px-2 py-1 text-left text-xs leading-tight ${
                                  s.published_at
                                    ? 'border-gray-900/10 bg-gray-900 text-white'
                                    : 'border-dashed border-gray-400 bg-gray-50 text-gray-800'
                                }`}
                                title={s.published_at ? 'Published' : 'Draft (not visible to the employee yet)'}
                              >
                                <div className="font-semibold">
                                  {hm(s.starts_at)}–{hm(s.ends_at)}
                                </div>
                                {siteName(s.job_site_id) && <div className="truncate opacity-75">{siteName(s.job_site_id)}</div>}
                              </button>
                            ))}
                            <button
                              onClick={() => setEditing({ shift: null, userId: row.id, day: d })}
                              className="flex h-6 items-center justify-center rounded-md text-gray-300 opacity-60 hover:bg-gray-100 hover:text-gray-700 group-hover:opacity-100"
                              aria-label={`Add shift for ${row.name}`}
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right tabular-nums text-gray-600">{hours ? `${Math.round(hours * 10) / 10} h` : '—'}</td>
                    </tr>
                  );
                },
              )
            )}
          </tbody>
          <tfoot className="border-t border-gray-200 bg-gray-50/70 text-xs text-gray-500">
            <tr>
              <td className="sticky left-0 bg-gray-50 px-3 py-2 font-medium">Total</td>
              {days.map((d) => {
                const h = shifts.filter((s) => sameDay(new Date(s.starts_at), d)).reduce((s, x) => s + hoursOf(x), 0);
                return (
                  <td key={d.toISOString()} className="px-2 py-2 tabular-nums">
                    {h ? `${Math.round(h * 10) / 10} h` : ''}
                  </td>
                );
              })}
              <td className="px-3 py-2 text-right tabular-nums">
                <div className="font-semibold text-gray-900">{Math.round(totalHours * 10) / 10} h</div>
                {totalCost > 0 && <div>{money(totalCost)}</div>}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5 rounded-sm bg-gray-900" /> Published
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5 rounded-sm border border-dashed border-gray-400 bg-gray-50" /> Draft (only managers see it)
        </span>
        <span>Tap + in a day to add a shift. Changes to a published shift become a draft until you publish again.</span>
      </p>

      {editing && data && (
        <ShiftEditor
          shift={editing.shift}
          userId={editing.userId}
          day={editing.day}
          people={data.people}
          sites={data.sites}
          onClose={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {copying && (
        <CopyWeek
          week={week}
          shifts={shifts}
          onClose={(msg) => {
            setCopying(false);
            if (msg) setNotice(msg);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ShiftEditor({
  shift,
  userId,
  day,
  people,
  sites,
  onClose,
}: {
  shift: Shift | null;
  userId: string | null;
  day: Date;
  people: TeamMember[];
  sites: Site[];
  onClose: () => void;
}) {
  const [who, setWho] = useState(shift?.user_id ?? userId ?? '');
  const [date, setDate] = useState(toDateInput(shift ? new Date(shift.starts_at) : day));
  const [start, setStart] = useState(shift ? toTimeInput(shift.starts_at) : '09:00');
  const [end, setEnd] = useState(shift ? toTimeInput(shift.ends_at) : '17:00');
  const [site, setSite] = useState(shift?.job_site_id ?? sites[0]?.id ?? '');
  const [notes, setNotes] = useState(shift?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const startsAt = new Date(`${date}T${start}:00`);
    let endsAt = new Date(`${date}T${end}:00`);
    if (endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + DAY_MS); // overnight shift
    setBusy(true);
    setError(null);
    const row = {
      user_id: who || null,
      job_site_id: site || null,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      notes: notes.trim() || null,
    };
    const { error } = shift
      ? await supabase.from('shifts').update(row).eq('id', shift.id)
      : await supabase.from('shifts').insert(row);
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onClose();
  }

  async function remove() {
    if (!shift || !confirm('Delete this shift?')) return;
    await supabase.from('shifts').delete().eq('id', shift.id);
    onClose();
  }

  const input = 'w-full rounded-md border border-gray-300 bg-white px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';

  return (
    <Modal title={shift ? 'Edit shift' : 'New shift'} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Person
          <select className={input} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Open shift (nobody yet)</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name || 'Unnamed'}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Date
            <input type="date" required className={input} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Start
            <input type="time" required className={input} value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            End
            <input type="time" required className={input} value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Job site
          <select className={input} value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">No specific site</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <input className={input} maxLength={500} placeholder="Note (optional), e.g. Bring keys" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {shift?.published_at && <p className="text-xs text-gray-500">Saving changes turns this into a draft until you publish again.</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center gap-2">
          {shift && (
            <button type="button" onClick={remove} className="rounded-md px-3 py-2 text-sm text-red-600 hover:bg-red-50">
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className="ml-auto rounded-md px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">
            Cancel
          </button>
          <button disabled={busy} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CopyWeek({ week, shifts, onClose }: { week: Date; shifts: Shift[]; onClose: (message?: string) => void }) {
  const [weeks, setWeeks] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setBusy(true);
    setError(null);
    const rows = [];
    for (let w = 1; w <= weeks; w++) {
      for (const s of shifts) {
        rows.push({
          user_id: s.user_id,
          job_site_id: s.job_site_id,
          // Same weekday and clock time, w weeks later (daylight-saving safe).
          starts_at: addDays(new Date(s.starts_at), 7 * w).toISOString(),
          ends_at: addDays(new Date(s.ends_at), 7 * w).toISOString(),
          notes: s.notes,
        });
      }
    }
    const { error } = await supabase.from('shifts').insert(rows);
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onClose(`Copied ${shifts.length} shift${shifts.length === 1 ? '' : 's'} to the next ${weeks} week${weeks === 1 ? '' : 's'} as drafts. Check them, then Publish each week.`);
  }

  return (
    <Modal title="Copy this week ahead" onClose={() => onClose()}>
      <p className="text-sm text-gray-600">
        Copies the {shifts.length} shift{shifts.length === 1 ? '' : 's'} of the week of{' '}
        {week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to the following weeks, as drafts.
      </p>
      <div className="my-3 flex gap-2">
        {[1, 2, 3, 4].map((n) => (
          <button
            key={n}
            onClick={() => setWeeks(n)}
            className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium ${weeks === n ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 hover:bg-gray-50'}`}
          >
            {n} week{n === 1 ? '' : 's'}
          </button>
        ))}
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={() => onClose()} className="rounded-md px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">
          Cancel
        </button>
        <button disabled={busy} onClick={copy} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60">
          {busy ? 'Copying…' : 'Copy'}
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Employee: my upcoming shifts                                        */
/* ------------------------------------------------------------------ */

function MySchedule({ me }: { me: Profile }) {
  const t = useT();
  const [data, setData] = useState<{ shifts: Shift[]; sites: Site[] } | null>(null);
  const [version] = useChangeVersion('shifts');

  useEffect(() => {
    let active = true;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    Promise.all([
      supabase
        .from('shifts')
        .select('*')
        .eq('user_id', me.id)
        .not('published_at', 'is', null)
        .gte('ends_at', from.toISOString())
        .lt('starts_at', addDays(from, 42).toISOString())
        .order('starts_at'),
      supabase.from('job_sites').select('*'),
    ]).then(([s, j]) => {
      if (active) setData({ shifts: (s.data as Shift[]) ?? [], sites: (j.data as Site[]) ?? [] });
    });
    return () => {
      active = false;
    };
  }, [me.id, version]);

  if (!data) return <p className="py-10 text-center text-sm text-gray-500">{t('Loading…')}</p>;
  if (data.shifts.length === 0) {
    return (
      <p className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        {t('No upcoming shifts yet. You’ll get a notification when your manager publishes the schedule.')}
      </p>
    );
  }

  const byWeek = new Map<string, Shift[]>();
  for (const s of data.shifts) {
    const k = mondayOf(new Date(s.starts_at)).toISOString();
    byWeek.set(k, [...(byWeek.get(k) ?? []), s]);
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      {[...byWeek.entries()].map(([k, list]) => {
        const hours = list.reduce((s, x) => s + hoursOf(x), 0);
        return (
          <section key={k}>
            <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold text-gray-500">
              <span>{t('Week of {date}', { date: new Date(k).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) })}</span>
              <span className="font-normal tabular-nums">{Math.round(hours * 10) / 10} h</span>
            </h2>
            <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
              {list.map((s) => {
                const d = new Date(s.starts_at);
                const today = sameDay(d, new Date());
                const site = data.sites.find((x) => x.id === s.job_site_id);
                return (
                  <div key={s.id} className="flex items-center gap-4 px-4 py-3">
                    <div className={`flex w-12 flex-col items-center rounded-md py-1 ${today ? 'bg-gray-900 text-white' : 'bg-gray-100'}`}>
                      <span className="text-[10px] font-semibold uppercase">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                      <span className="text-lg font-semibold leading-none">{d.getDate()}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">
                        {hm(s.starts_at)} – {hm(s.ends_at)}
                        <span className="ml-2 text-sm font-normal text-gray-500">{Math.round(hoursOf(s) * 10) / 10} h</span>
                      </div>
                      {site && (
                        <div className="flex items-center gap-1 text-sm text-gray-500">
                          <MapPin size={13} /> {site.name}
                        </div>
                      )}
                      {s.notes && <div className="text-sm text-gray-600">{s.notes}</div>}
                    </div>
                    {today && <span className="text-xs font-semibold text-emerald-700">{t('Today')}</span>}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-xl bg-white p-5 shadow-xl md:rounded-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center">
          <h2 className="flex-1 font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

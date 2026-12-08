'use client';

import { AlertTriangle, Camera, Check, CheckCircle2, MapPin, Pencil, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { tr, useT } from '@/lib/i18n';
import { getPosition } from '@/lib/location';
import { photoUrls, takePhoto, uploadPhoto } from '@/lib/photos';
import { useChangeVersion, useNow } from '@/lib/realtime';
import {
  errorMessage,
  fetchSettings,
  fetchTeam,
  fetchTeams,
  supabase,
  type CompanySettings,
  type Profile,
  type ResponseType,
  type Task,
  type TaskOccurrence,
  type Team,
  type TeamMember,
} from '@/lib/supabase';
import { Badge } from './LiveTab';
import TaskHistory from './TaskHistory';

type Data = {
  tasks: Task[];
  assignees: { task_id: string; user_id: string }[];
  occurrences: TaskOccurrence[];
  team: TeamMember[];
  teams: Team[];
  settings: CompanySettings | null;
  photos: Map<string, string>;
};

async function fetchData(): Promise<Data> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [tasks, assignees, occurrences, team, settings, teams] = await Promise.all([
    supabase.from('tasks').select('*').order('created_at', { ascending: false }),
    supabase.from('task_assignees').select('task_id, user_id'),
    // Employees only receive their own items; managers receive everyone's.
    supabase.from('task_occurrences').select('*').gte('due_at', since).order('due_at', { ascending: false }).limit(500),
    fetchTeam(),
    fetchSettings(),
    fetchTeams(),
  ]);
  const occ = (occurrences.data as TaskOccurrence[]) ?? [];
  const photos = await photoUrls(occ.map((o) => o.response_photo));
  return {
    tasks: (tasks.data as Task[]) ?? [],
    assignees: assignees.data ?? [],
    occurrences: occ,
    team,
    teams,
    settings,
    photos,
  };
}

const RESPONSE_LABEL: Record<ResponseType, string> = {
  check: 'Checkbox',
  number: 'Number (e.g. temperature)',
  photo: 'Photo',
  text: 'Written answer',
};
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dateTime = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function TasksTab({ me, isManager }: { me: Profile; isManager: boolean }) {
  const tl = useT();
  const [data, setData] = useState<Data | null>(null);
  const [version, refresh] = useChangeVersion('tasks,task_occurrences,task_assignees');
  const [view, setView] = useState<'mine' | 'results' | 'history' | 'manage'>('mine');
  const now = useNow();

  useEffect(() => {
    let active = true;
    fetchData().then((d) => active && setData(d));
    return () => {
      active = false;
    };
  }, [version]);

  const tasksById = useMemo(() => new Map((data?.tasks ?? []).map((t) => [t.id, t])), [data]);
  const names = useMemo(() => new Map((data?.team ?? []).map((t) => [t.id, t.full_name || 'Unnamed'])), [data]);

  if (!data) return <p className="py-12 text-center text-gray-500">Loading…</p>;

  const assignedToMe = (taskId: string) => {
    const t = tasksById.get(taskId);
    return (
      !!t &&
      (t.assign_all ||
        data.assignees.some((a) => a.task_id === taskId && a.user_id === me.id) ||
        data.teams.some((tm) => tm.id === t.team_id && tm.members.includes(me.id)))
    );
  };
  const mine = data.occurrences.filter((o) => o.user_id === me.id || (o.user_id === null && assignedToMe(o.task_id)));
  const todo = mine.filter((o) => !o.completed_at).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const done = mine.filter((o) => o.completed_at && now - new Date(o.completed_at).getTime() < 86_400_000);

  return (
    <div className={`mx-auto flex w-full flex-col gap-5 ${view === 'history' ? 'max-w-6xl' : 'max-w-3xl'}`}>
      {isManager && (
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-gray-100 p-1">
          {(
            [
              ['mine', 'My tasks'],
              ['results', 'Results'],
              ['history', 'History by day'],
              ['manage', 'Manage tasks'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${view === id ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-500 hover:text-gray-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {view === 'mine' && (
        <>
          {todo.length === 0 && (
            <p className="rounded-lg border border-gray-200 bg-white p-8 text-center text-gray-500">
              {tl('Nothing to do right now. New tasks show up here (and in the bell) when they are due.')}
            </p>
          )}
          {todo.map((o) => {
            const t = tasksById.get(o.task_id);
            return t ? <TaskCard key={o.id} task={t} occ={o} me={me} now={now} onDone={refresh} /> : null;
          })}
          {done.length > 0 && (
            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold text-gray-600">{tl('Done in the last 24 hours')}</h3>
              {done.map((o) => (
                <div key={o.id} className="flex items-center gap-2 border-t border-gray-100 py-2 text-sm first:border-0">
                  <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
                  <span className="flex-1">{tasksById.get(o.task_id)?.title}</span>
                  <ResponseValue occ={o} task={tasksById.get(o.task_id)} photos={data.photos} />
                  <span className="text-gray-400">{time(o.completed_at!)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {view === 'results' && isManager && (
        <Results data={data} tasksById={tasksById} names={names} now={now} />
      )}

      {view === 'history' && isManager && <TaskHistory tasks={data.tasks} names={names} timezone={data.settings?.timezone ?? 'America/New_York'} />}

      {view === 'manage' && isManager && (
        <Manage data={data} names={names} onChange={refresh} />
      )}
    </div>
  );
}

function TaskCard({
  task,
  occ,
  me,
  now,
  onDone,
}: {
  task: Task;
  occ: TaskOccurrence;
  me: Profile;
  now: number;
  onDone: () => void;
}) {
  const t = useT();
  const [number, setNumber] = useState('');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ path: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const overdue = new Date(occ.due_at).getTime() < now;
  const needsPhoto = task.response_type === 'photo' || task.require_photo;
  const photoMissing = needsPhoto && !photo;

  async function submit() {
    if (photoMissing) return setError(task.photo_label ? t('Take the photo first: {label}.', { label: task.photo_label }) : t('Take the photo first.'));
    setBusy(true);
    setError(null);
    // Where the task was done (best effort — the task still saves without it).
    const pos = await getPosition().catch(() => null);
    const { error } = await supabase.rpc('complete_task', {
      p_occurrence_id: occ.id,
      p_number: task.response_type === 'number' ? Number(number) : null,
      p_text: task.response_type === 'text' ? text : null,
      p_photo_path: photo?.path ?? null,
      p_lat: pos?.coords.latitude ?? null,
      p_lng: pos?.coords.longitude ?? null,
      p_accuracy_m: pos?.coords.accuracy ?? null,
    });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  async function snap() {
    const file = await takePhoto('environment');
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const path = await uploadPhoto(me.id, 'task', file);
      setPhoto({ path, preview: URL.createObjectURL(file) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const range =
    task.number_min != null || task.number_max != null
      ? t('Allowed: {min} to {max}', { min: task.number_min ?? '…', max: task.number_max ?? '…' }) + (task.unit ? ` ${task.unit}` : '')
      : null;

  return (
    <div className={`flex flex-col gap-3 rounded-lg border bg-white p-4 ${overdue ? 'border-red-300' : 'border-gray-200'}`}>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <h3 className="font-semibold">{task.title}</h3>
          {task.instructions && <p className="whitespace-pre-wrap text-sm text-gray-600">{task.instructions}</p>}
        </div>
        <Badge color={overdue ? 'red' : 'gray'}>
          {overdue ? t('Overdue · ') : t('Due ')}
          {time(occ.due_at)}
        </Badge>
      </div>

      {needsPhoto && (
        <div className="flex items-center gap-3">
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- local preview of the photo just taken
            <img src={photo.preview} alt="Photo taken" className="h-20 w-20 rounded-lg border border-gray-200 object-cover" />
          )}
          <button
            type="button"
            disabled={busy}
            onClick={snap}
            className={`flex-1 rounded-lg px-4 py-3 font-medium disabled:opacity-60 ${
              photo ? 'border border-gray-300 text-gray-700 hover:bg-gray-50' : 'bg-gray-900 text-white hover:bg-gray-800'
            }`}
          >
            <span className="inline-flex items-center gap-2">{photo ? <RotateCcw size={16} /> : <Camera size={16} />}{busy && !photo ? t('Uploading…') : photo ? t('Retake photo') : task.photo_label ? t('Take photo: {label}', { label: task.photo_label }) : t('Take photo')}</span>
          </button>
        </div>
      )}

      {(task.response_type === 'check' || task.response_type === 'photo') && (
        <button
          disabled={busy || photoMissing}
          onClick={() => submit()}
          className="rounded-md bg-gray-900 text-sm px-4 py-3 font-medium text-white hover:bg-gray-800 disabled:opacity-60"
        >
          <span className="inline-flex items-center gap-2"><Check size={16} />{busy && !photoMissing ? t('Saving…') : t('Mark done')}</span>
        </button>
      )}

      {task.response_type === 'number' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-1"
        >
          <div className="flex gap-2">
            <div className="flex flex-1 items-center rounded-lg border border-gray-300 px-3 focus-within:border-blue-500">
              <input
                required
                inputMode="decimal"
                pattern="-?[0-9]*[.,]?[0-9]*"
                className="min-w-0 flex-1 py-3 text-lg outline-none"
                placeholder={t('Enter reading')}
                value={number}
                onChange={(e) => setNumber(e.target.value.replace(',', '.'))}
              />
              {task.unit && <span className="text-gray-500">{task.unit}</span>}
            </div>
            <button disabled={busy || number === '' || photoMissing} className="rounded-md bg-gray-900 text-sm px-5 font-medium text-white hover:bg-gray-800 disabled:opacity-60">
              {t('Save')}
            </button>
          </div>
          {range && <span className="text-xs text-gray-500">{range}</span>}
        </form>
      )}

      {task.response_type === 'text' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-2"
        >
          <textarea required className="min-h-20 rounded-lg border border-gray-300 px-3 py-2" value={text} onChange={(e) => setText(e.target.value)} />
          <button disabled={busy || !text.trim() || photoMissing} className="self-end rounded-md bg-gray-900 text-sm px-5 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-60">
            {t('Submit')}
          </button>
        </form>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

export function ResponseValue({ occ, task, photos }: { occ: TaskOccurrence; task?: Task; photos: Map<string, string> }) {
  const photoUrl = occ.response_photo ? photos.get(occ.response_photo) : undefined;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {occ.response_number != null && (
        <span className={`font-semibold tabular-nums ${occ.out_of_range ? 'text-red-700' : ''}`}>
          {occ.response_number}
          {task?.unit ? ` ${task.unit}` : ''}
          {occ.out_of_range && <AlertTriangle size={13} className="ml-1 inline align-[-2px]" />}
        </span>
      )}
      {occ.response_text && <span className="max-w-xs truncate text-gray-700">“{occ.response_text}”</span>}
      {photoUrl && (
        <a href={photoUrl} target="_blank" rel="noreferrer" title={task?.photo_label ?? 'Photo'}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
          <img src={photoUrl} alt={task?.photo_label ?? 'Photo'} className="h-10 w-10 rounded border border-gray-200 object-cover" />
        </a>
      )}
      {occ.response_lat != null && occ.response_lng != null && (
        <a
          href={`https://www.openstreetmap.org/?mlat=${occ.response_lat}&mlon=${occ.response_lng}#map=18/${occ.response_lat}/${occ.response_lng}`}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-blue-600 underline"
          title={tr('Where it was done')}
        >
          <MapPin size={12} className="inline align-[-1px]" /> {tr('Map')}
        </a>
      )}
    </span>
  );
}

function Results({
  data,
  tasksById,
  names,
  now,
}: {
  data: Data;
  tasksById: Map<string, Task>;
  names: Map<string, string>;
  now: number;
}) {
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const overdueMs = (data.settings?.task_overdue_minutes ?? 30) * 60_000;
  const rows = data.occurrences.filter((o) => {
    if (!flaggedOnly) return true;
    return o.out_of_range || (!o.completed_at && now - new Date(o.due_at).getTime() > overdueMs);
  });

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 self-end text-sm text-gray-700">
        <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} />
        Only problems (overdue or out of range)
      </label>
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3 font-medium">Task</th>
              <th className="px-4 py-3 font-medium">Due</th>
              <th className="px-4 py-3 font-medium">Who</th>
              <th className="px-4 py-3 font-medium">Answer</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">Nothing in the last 7 days.</td>
              </tr>
            )}
            {rows.map((o) => {
              const late = !o.completed_at && now - new Date(o.due_at).getTime() > overdueMs;
              return (
                <tr key={o.id} className={`border-t border-gray-100 ${o.out_of_range ? 'bg-red-50' : ''}`}>
                  <td className="px-4 py-3 font-medium">{tasksById.get(o.task_id)?.title ?? 'Deleted task'}</td>
                  <td className="px-4 py-3 text-gray-600">{dateTime(o.due_at)}</td>
                  <td className="px-4 py-3">
                    {o.completed_by ? names.get(o.completed_by) ?? 'Former team member' : o.user_id ? names.get(o.user_id) ?? '—' : 'Anyone on shift'}
                  </td>
                  <td className="px-4 py-3">
                    <ResponseValue occ={o} task={tasksById.get(o.task_id)} photos={data.photos} />
                  </td>
                  <td className="px-4 py-3">
                    {o.completed_at ? (
                      o.out_of_range ? <Badge color="red">Out of range</Badge> : <Badge color="green">Done {time(o.completed_at)}</Badge>
                    ) : late ? (
                      <Badge color="red">Overdue</Badge>
                    ) : (
                      <Badge color="yellow">Pending</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Manage({ data, names, onChange }: { data: Data; names: Map<string, string>; onChange: () => void }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const describe = (t: Task) => {
    const who = t.assign_all
      ? 'Everyone'
      : t.team_id
        ? `Team: ${data.teams.find((tm) => tm.id === t.team_id)?.name ?? '(deleted team)'}`
        : data.assignees.filter((a) => a.task_id === t.id).map((a) => names.get(a.user_id) ?? '?').join(', ') || 'Nobody';
    const when =
      t.repeat === 'clock_in'
        ? `When they clock in, within ${t.due_minutes ?? 30} min${t.days_of_week.length < 7 ? ` (${t.days_of_week.map((d) => DAYS[d - 1]).join(', ')})` : ''}`
        : t.repeat === 'once'
        ? `Once, ${dateTime(t.due_at!)}`
        : `Daily at ${t.due_time!.slice(0, 5)}${t.days_of_week.length < 7 ? ` (${t.days_of_week.map((d) => DAYS[d - 1]).join(', ')})` : ''}`;
    return `${when} · ${who}${t.completion === 'anyone' ? ' (one person does it)' : ''}${t.only_on_shift ? ' · on the clock only' : ''}`;
  };

  const timezone = data.settings?.timezone ?? 'America/New_York';
  return (
    <div className="flex flex-col gap-5">
      <TaskForm team={data.team} teams={data.teams} timezone={timezone} onCreated={onChange} />
      <div className="rounded-lg border border-gray-200 bg-white">
        {data.tasks.length === 0 && <p className="p-5 text-sm text-gray-500">No tasks yet.</p>}
        {data.tasks.map((t) =>
          editingId === t.id ? (
            <div key={t.id} className="border-b border-gray-100 bg-gray-50 p-3 last:border-0">
              <TaskForm
                team={data.team}
                teams={data.teams}
                timezone={timezone}
                editing={t}
                editingPeople={data.assignees.filter((a) => a.task_id === t.id).map((a) => a.user_id)}
                onCreated={() => {
                  setEditingId(null);
                  onChange();
                }}
                onCancel={() => setEditingId(null)}
              />
            </div>
          ) : (
          <div key={t.id} className="flex items-center gap-3 border-b border-gray-100 p-4 last:border-0">
            <div className="flex-1">
              <div className="flex items-center gap-2 font-medium">
                {t.title}
                {!t.active && <Badge color="gray">Paused</Badge>}
                <Badge color="gray">{RESPONSE_LABEL[t.response_type].split(' (')[0]}</Badge>
                {t.require_photo && t.response_type !== 'photo' && <Badge color="gray">+ Photo</Badge>}
              </div>
              <div className="text-xs text-gray-500">{describe(t)}</div>
            </div>
            <button
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-sm text-gray-700 hover:bg-gray-100"
              onClick={() => setEditingId(t.id)}
            >
              <Pencil size={14} /> Edit
            </button>
            <button
              className="rounded px-2 py-1 text-sm text-gray-600 hover:bg-gray-100"
              onClick={async () => {
                await supabase.from('tasks').update({ active: !t.active }).eq('id', t.id);
                onChange();
              }}
            >
              {t.active ? 'Pause' : 'Resume'}
            </button>
            <button
              className="rounded px-2 py-1 text-sm text-red-600 hover:bg-red-50"
              onClick={async () => {
                if (!confirm(`Delete "${t.title}" and all its past answers?`)) return;
                await supabase.from('tasks').delete().eq('id', t.id);
                onChange();
              }}
            >
              Delete
            </button>
          </div>
          ),
        )}
      </div>
    </div>
  );
}

/** "2026-12-08T14:30" in the browser's local time, for a datetime-local input. */
function toLocalInput(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function TaskForm({
  team,
  teams,
  timezone,
  onCreated,
  editing,
  editingPeople,
  onCancel,
}: {
  team: TeamMember[];
  teams: Team[];
  timezone: string;
  onCreated: () => void;
  /** When set, the form edits this task instead of creating a new one. */
  editing?: Task;
  editingPeople?: string[];
  onCancel?: () => void;
}) {
  const e0 = editing;
  const [title, setTitle] = useState(e0?.title ?? '');
  const [instructions, setInstructions] = useState(e0?.instructions ?? '');
  const [responseType, setResponseType] = useState<ResponseType>(e0?.response_type ?? 'check');
  const [min, setMin] = useState(e0?.number_min != null ? String(e0.number_min) : '');
  const [max, setMax] = useState(e0?.number_max != null ? String(e0.number_max) : '');
  const [unit, setUnit] = useState(e0?.unit ?? '');
  const [requirePhoto, setRequirePhoto] = useState(e0 ? e0.require_photo && e0.response_type !== 'photo' : false);
  const [photoLabel, setPhotoLabel] = useState(e0?.photo_label ?? '');
  const [assignTo, setAssignTo] = useState<'all' | 'team' | 'people'>(
    !e0 || e0.assign_all ? 'all' : e0.team_id ? 'team' : 'people',
  );
  const assignAll = assignTo === 'all';
  const [teamId, setTeamId] = useState(e0?.team_id ?? '');
  const [people, setPeople] = useState<string[]>(editingPeople ?? []);
  const [completion, setCompletion] = useState<'each' | 'anyone'>(e0?.completion ?? 'anyone');
  const [onlyOnShift, setOnlyOnShift] = useState(e0?.only_on_shift ?? true);
  const [repeat, setRepeat] = useState<'once' | 'daily' | 'clock_in'>(e0?.repeat ?? 'daily');
  const [dueMinutes, setDueMinutes] = useState(e0?.due_minutes ?? 30);
  const [dueAt, setDueAt] = useState(toLocalInput(e0?.due_at));
  const [dueTime, setDueTime] = useState(e0?.due_time?.slice(0, 5) ?? '14:00');
  const [days, setDays] = useState<number[]>(e0?.days_of_week ?? [1, 2, 3, 4, 5, 6, 7]);
  const [remind, setRemind] = useState(e0?.remind_minutes_before ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (assignTo === 'people' && people.length === 0) return setError('Choose at least one person, or assign to everyone.');
    if (assignTo === 'team' && !teamId) return setError('Choose a team.');
    if (repeat !== 'once' && days.length === 0) return setError('Choose at least one day.');
    setBusy(true);
    const fields = {
        title: title.trim(),
        instructions: instructions.trim(),
        response_type: responseType,
        number_min: responseType === 'number' && min !== '' ? Number(min) : null,
        number_max: responseType === 'number' && max !== '' ? Number(max) : null,
        unit: responseType === 'number' && unit.trim() ? unit.trim() : null,
        require_photo: responseType === 'photo' || requirePhoto,
        photo_label: (responseType === 'photo' || requirePhoto) && photoLabel.trim() ? photoLabel.trim() : null,
        assign_all: assignAll,
        team_id: assignTo === 'team' ? teamId : null,
        // Clock-in tasks: everyone does their own, and they're clocked in by definition.
        completion: repeat === 'clock_in' ? 'each' : completion,
        only_on_shift: repeat === 'clock_in' ? true : onlyOnShift,
        repeat,
        due_at: repeat === 'once' ? new Date(dueAt).toISOString() : null,
        due_time: repeat === 'daily' ? dueTime : null,
        // Only sent for clock-in tasks, so other tasks still save on a database without this column yet.
        ...(repeat === 'clock_in' ? { due_minutes: dueMinutes } : {}),
        days_of_week: [...days].sort(),
        remind_minutes_before: remind,
    };
    const { data, error } = editing
      ? await supabase.from('tasks').update(fields).eq('id', editing.id).select('id').single()
      : await supabase.from('tasks').insert(fields).select('id').single();
    if (!error && data) {
      // Editing: replace the list of chosen people.
      if (editing) {
        const { error: dErr } = await supabase.from('task_assignees').delete().eq('task_id', data.id);
        if (dErr) setError(errorMessage(dErr));
      }
      if (assignTo === 'people') {
        const { error: aErr } = await supabase
          .from('task_assignees')
          .insert(people.map((user_id) => ({ task_id: data.id, user_id })));
        if (aErr) setError(errorMessage(aErr));
      }
    }
    setBusy(false);
    if (error) return setError(errorMessage(error));
    if (editing) return onCreated();
    setTitle('');
    setInstructions('');
    setMin('');
    setMax('');
    setPhotoLabel('');
    onCreated();
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-600'}`;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border border-gray-200 bg-white p-5">
      <h2 className="text-lg font-semibold">{editing ? 'Edit task' : 'New task'}</h2>
      <input className={input} required maxLength={200} placeholder="Title, e.g. Walk-in fridge temperature" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className={`${input} min-h-16`} maxLength={4000} placeholder="Instructions (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">How do they answer?</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(RESPONSE_LABEL) as ResponseType[]).map((r) => (
            <button type="button" key={r} className={chip(responseType === r)} onClick={() => setResponseType(r)}>
              {RESPONSE_LABEL[r]}
            </button>
          ))}
        </div>
        {responseType === 'number' && (
          <div className="grid grid-cols-3 gap-2">
            <input className={input} inputMode="decimal" placeholder="Min, e.g. 33" value={min} onChange={(e) => setMin(e.target.value)} />
            <input className={input} inputMode="decimal" placeholder="Max, e.g. 40" value={max} onChange={(e) => setMax(e.target.value)} />
            <input className={input} maxLength={20} placeholder="Unit, e.g. °F" value={unit} onChange={(e) => setUnit(e.target.value)} />
            <p className="col-span-3 text-xs text-gray-500">Answers outside min–max are flagged and managers are alerted right away.</p>
          </div>
        )}
        {responseType !== 'photo' && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={requirePhoto} onChange={(e) => setRequirePhoto(e.target.checked)} />
            Also require a photo (camera mission)
          </label>
        )}
        {(responseType === 'photo' || requirePhoto) && (
          <input
            className={input}
            maxLength={100}
            placeholder="What to photograph, e.g. Patient"
            value={photoLabel}
            onChange={(e) => setPhotoLabel(e.target.value)}
          />
        )}
        {(responseType === 'photo' || requirePhoto) && (
          <p className="text-xs text-gray-500">
            The phone camera opens directly. The photo and the location where it was taken are saved with the answer.
          </p>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Who?</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={chip(assignTo === 'all')} onClick={() => setAssignTo('all')}>Everyone</button>
          {teams.length > 0 && (
            <button type="button" className={chip(assignTo === 'team')} onClick={() => setAssignTo('team')}>A team</button>
          )}
          <button type="button" className={chip(assignTo === 'people')} onClick={() => setAssignTo('people')}>Specific people</button>
        </div>
        {assignTo === 'team' && (
          <div className="flex flex-wrap gap-2">
            {teams.map((t) => (
              <button type="button" key={t.id} className={chip(teamId === t.id)} onClick={() => setTeamId(t.id)}>
                {t.name} ({t.members.length})
              </button>
            ))}
          </div>
        )}
        {assignTo === 'people' && (
          <div className="flex flex-wrap gap-2">
            {team.map((t) => (
              <button
                type="button"
                key={t.id}
                className={chip(people.includes(t.id))}
                onClick={() => setPeople((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]))}
              >
                {t.full_name || 'Unnamed'}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={chip(completion === 'anyone')} onClick={() => setCompletion('anyone')}>
            One person does it for the team
          </button>
          <button type="button" className={chip(completion === 'each')} onClick={() => setCompletion('each')}>
            Each person does it
          </button>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={onlyOnShift} onChange={(e) => setOnlyOnShift(e.target.checked)} />
          Only people who are clocked in
        </label>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">When?</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={chip(repeat === 'clock_in')} onClick={() => setRepeat('clock_in')}>When they clock in</button>
          <button type="button" className={chip(repeat === 'daily')} onClick={() => setRepeat('daily')}>Repeats (recurring)</button>
          <button type="button" className={chip(repeat === 'once')} onClick={() => setRepeat('once')}>One time only</button>
        </div>
        {repeat === 'clock_in' ? (
          <>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              Must be done within
              <select className="rounded-md border border-gray-300 px-2 py-1" value={dueMinutes} onChange={(e) => setDueMinutes(Number(e.target.value))}>
                {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`}
                  </option>
                ))}
              </select>
              of clocking in
            </label>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, i) => (
                <button
                  type="button"
                  key={d}
                  className={chip(days.includes(i + 1))}
                  onClick={() => setDays((ds) => (ds.includes(i + 1) ? ds.filter((x) => x !== i + 1) : [...ds, i + 1]))}
                >
                  {d}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-500">
              Each person gets it the moment they clock in on the days you pick (e.g. morning fridge temperatures). If it
              isn&apos;t done in time, you get an overdue alert.
            </p>
          </>
        ) : repeat === 'daily' ? (
          <>
            <div className="flex items-center gap-2">
              <input type="time" required className={`${input} w-36`} value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              <span className="text-xs text-gray-500">({timezone.replace('_', ' ')} time)</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, i) => (
                <button
                  type="button"
                  key={d}
                  className={chip(days.includes(i + 1))}
                  onClick={() => setDays((ds) => (ds.includes(i + 1) ? ds.filter((x) => x !== i + 1) : [...ds, i + 1]))}
                >
                  {d}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-500">
              Repeats on the days you pick, at this time (e.g. a morning report every weekday at 8:00). Compare every
              day&apos;s answers in <strong>History by day</strong>.
            </p>
          </>
        ) : (
          <input type="datetime-local" required className={`${input} w-64`} value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        )}
        {repeat !== 'clock_in' && (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          Remind
          <select className="rounded-md border border-gray-300 px-2 py-1" value={remind} onChange={(e) => setRemind(Number(e.target.value))}>
            {[0, 5, 10, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m === 0 ? 'at the due time' : `${m} minutes before`}
              </option>
            ))}
          </select>
        </label>
        )}
      </fieldset>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {editing && (
        <p className="text-xs text-gray-500">Changes apply to new items from now on. Items already given out stay as they are.</p>
      )}
      <div className="flex gap-2">
        <button disabled={busy} className="flex-1 rounded-md bg-gray-900 text-sm px-4 py-2.5 font-medium text-white hover:bg-gray-800 disabled:opacity-60">
          {editing ? (busy ? 'Saving…' : 'Save changes') : busy ? 'Creating…' : 'Create task'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-md border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

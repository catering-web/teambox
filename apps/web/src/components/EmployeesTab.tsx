'use client';

import { Check } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import {
  errorMessage,
  fetchTeams,
  PUBLIC_SITE_URL,
  supabase,
  type Member,
  type MyCompany,
  type Profile,
  type Role,
  type Team,
} from '@/lib/supabase';
import { Badge } from './LiveTab';
import { FormBuilder, RegistrationAnswers } from './RegistrationAdmin';

type MemberChanges = Partial<Pick<Member, 'active' | 'role' | 'hourly_rate' | 'face_id_exempt' | 'selfie_exempt'>>;

async function fetchData(companyId: string) {
  const [members, teams] = await Promise.all([
    supabase
      .from('company_members')
      .select('*, profiles(full_name, phone)')
      .eq('company_id', companyId)
      .order('active')
      .order('created_at'),
    fetchTeams(),
  ]);
  return { members: (members.data as Member[]) ?? [], teams };
}

export default function EmployeesTab({
  me,
  company,
  onCompanyChanged,
}: {
  me: Profile;
  company: MyCompany;
  onCompanyChanged: () => void;
}) {
  const [data, setData] = useState<{ members: Member[]; teams: Team[] }>({ members: [], teams: [] });
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Member | null>(null);
  // Re-fetch whenever anyone joins, is approved, or teams change.
  const [version, load] = useChangeVersion('company_members,teams,team_members');

  useEffect(() => {
    let active = true;
    fetchData(company.id).then((d) => active && setData(d));
    return () => {
      active = false;
    };
  }, [company.id, version]);

  async function update(userId: string, changes: MemberChanges) {
    setError(null);
    const { error } = await supabase
      .from('company_members')
      .update(changes)
      .eq('company_id', company.id)
      .eq('user_id', userId);
    if (error) setError(errorMessage(error));
    load();
  }

  const { members, teams } = data;
  const pending = members.filter((m) => !m.active).length;
  const name = (m: Member) => m.profiles?.full_name || 'Unnamed';

  return (
    <div className="flex flex-col gap-5">
      <InviteBox company={company} isAdmin={me.role === 'admin'} pending={pending} onChanged={onCompanyChanged} />
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Teams</th>
              <th className="px-4 py-3 font-medium">Role</th>
              <th className="px-4 py-3 font-medium">Pay rate</th>
              <th className="px-4 py-3 font-medium" title="What this person must do to clock in and out (when turned on in Settings)">
                Clock-in check
              </th>
              <th className="px-4 py-3 font-medium">Form</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const isMe = m.user_id === me.id;
              const myTeams = teams.filter((t) => t.members.includes(m.user_id));
              return (
                <tr key={m.user_id} className="border-t border-gray-100">
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {name(m)} {isMe && <span className="text-gray-400">(you)</span>}
                    </div>
                    <div className="text-xs text-gray-500">Joined {new Date(m.created_at).toLocaleDateString()}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{myTeams.map((t) => t.name).join(', ') || '—'}</td>
                  <td className="px-4 py-3">
                    {me.role === 'admin' && !isMe ? (
                      <select
                        className="rounded-md border border-gray-300 bg-white px-2 py-1"
                        value={m.role}
                        onChange={(e) => update(m.user_id, { role: e.target.value as Role })}
                      >
                        <option value="employee">Employee</option>
                        <option value="manager">Manager</option>
                        <option value="admin">Admin</option>
                      </select>
                    ) : (
                      <span className="capitalize">{m.role}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {isMe && me.role !== 'admin' ? (
                      <span>{m.hourly_rate != null ? `$${m.hourly_rate}/h` : '—'}</span>
                    ) : (
                      <RateInput
                        key={`${m.user_id}:${m.hourly_rate}`}
                        value={m.hourly_rate}
                        onSave={(rate) => update(m.user_id, { hourly_rate: rate })}
                      />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      className="rounded-md border border-gray-300 bg-white px-2 py-1"
                      value={`${m.face_id_exempt ? 0 : 1}${m.selfie_exempt ? 0 : 1}`}
                      onChange={(e) =>
                        update(m.user_id, { face_id_exempt: e.target.value[0] === '0', selfie_exempt: e.target.value[1] === '0' })
                      }
                    >
                      <option value="11">Face ID + selfie</option>
                      <option value="10">Face ID only</option>
                      <option value="01">Selfie only</option>
                      <option value="00">Neither (excused)</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      className="whitespace-nowrap text-sm text-gray-700 underline-offset-2 hover:text-gray-900 hover:underline"
                      onClick={() => setViewing(m)}
                    >
                      {m.form_completed_at ? "View answers" : "Not filled in"}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    {m.active ? <Badge color="green">Active</Badge> : <Badge color="yellow">Waiting</Badge>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!isMe &&
                      (m.active ? (
                        <button className="rounded-lg px-3 py-1.5 text-red-600 hover:bg-red-50" onClick={() => update(m.user_id, { active: false })}>
                          Deactivate
                        </button>
                      ) : (
                        <button
                          className="rounded-md bg-gray-900 text-sm px-3 py-1.5 font-medium text-white hover:bg-gray-800"
                          onClick={() => {
                            if (
                              company.form_questions > 0 &&
                              !m.form_completed_at &&
                              !confirm(
                                `${name(m)} hasn't filled in the registration form yet. Approve anyway? (If they're an employee, the app will still ask them to fill it in.)`,
                              )
                            )
                              return;
                            update(m.user_id, { active: true });
                          }}
                        >
                          Approve
                        </button>
                      ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">
        Role, pay rate and approval are separate for each company. Pay rates are used for labor cost in Timesheets and
        the P&amp;L API; each shift keeps the rate it was worked at, so changing a rate only affects future shifts.
      </p>

      <TeamsSection teams={teams} members={members.filter((m) => m.active)} onChanged={load} />

      {me.role === "admin" && <FormBuilder />}
      {viewing && (
        <RegistrationAnswers userId={viewing.user_id} name={name(viewing)} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

/** Company code + invite link for adding new employees. */
function InviteBox({
  company,
  isAdmin,
  pending,
  onChanged,
}: {
  company: MyCompany;
  isAdmin: boolean;
  pending: number;
  onChanged: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-700 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold text-gray-900">Registration link for new employees</span>
        {pending > 0 && <Badge color="yellow">{pending} waiting for approval</Badge>}
      </div>
      <p>
        Send this link to new employees (text, WhatsApp, email). It opens a sign-up page for {company.name}, then the{' '}
        registration form below. They appear in the list as{' '}
        <strong>Waiting</strong> until you approve them. They can also type the company code when signing up. Phone app: <a href={`${PUBLIC_SITE_URL}/get-app`} className="font-medium text-gray-900 underline underline-offset-2">{PUBLIC_SITE_URL.replace('https://', '')}/get-app</a>
      </p>
      {company.join_code && (
        <JoinLinkRow code={company.join_code} company={company.name} kind="employee" isAdmin={isAdmin} onChanged={onChanged} />
      )}
      {isAdmin && company.manager_join_code && (
        <div className="mt-2 flex flex-col gap-2 border-t border-gray-100 pt-4">
          <span className="font-semibold text-gray-900">Manager registration link</span>
          <p>
            Only admins see this. Whoever signs up with it joins <strong>{company.name}</strong> as a{' '}
            <strong>manager</strong> (Live map, timesheets, approving employees). Only an admin can approve them.
          </p>
          <JoinLinkRow code={company.manager_join_code} company={company.name} kind="manager" isAdmin onChanged={onChanged} />
        </div>
      )}
    </div>
  );
}

function JoinLinkRow({
  code,
  company,
  kind,
  isAdmin,
  onChanged,
}: {
  code: string;
  company: string;
  kind: 'employee' | 'manager';
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const link = `${PUBLIC_SITE_URL}/?join=${code}`;

  async function copy() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function share() {
    if (navigator.share) {
      await navigator
        .share({ title: `Register at ${company}`, text: `Register as a new ${kind} at ${company}:`, url: link })
        .catch(() => {});
    } else {
      copy();
    }
  }

  async function newCode() {
    if (!confirm(`Make a new ${kind} code? The old code and link will stop working.`)) return;
    await supabase.rpc('reset_join_code', { p_manager: kind === 'manager' });
    onChanged();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="rounded-md border border-gray-200 bg-gray-50 px-3 py-1.5 font-mono text-base tracking-widest text-gray-900">
        {code}
      </code>
      <button className="rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-800" onClick={share}>
        Share {kind === 'manager' ? 'manager' : 'registration'} link
      </button>
      <button className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-gray-50" onClick={copy}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {isAdmin && (
        <button className="text-sm text-gray-500 underline-offset-2 hover:text-gray-900 hover:underline" onClick={newCode}>
          New code
        </button>
      )}
    </div>
  );
}

function TeamsSection({ teams, members, onChanged }: { teams: Team[]; members: Member[]; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { error } = await supabase.from('teams').insert({ name: name.trim() });
    if (error) return setError(error.code === '23505' ? 'A team with that name already exists.' : errorMessage(error));
    setName('');
    onChanged();
  }

  async function toggle(team: Team, userId: string) {
    setError(null);
    const { error } = team.members.includes(userId)
      ? await supabase.from('team_members').delete().eq('team_id', team.id).eq('user_id', userId)
      : await supabase.from('team_members').insert({ team_id: team.id, user_id: userId });
    if (error) setError(errorMessage(error));
    onChanged();
  }

  async function rename(team: Team) {
    const next = prompt('Team name', team.name)?.trim();
    if (!next || next === team.name) return;
    const { error } = await supabase.from('teams').update({ name: next }).eq('id', team.id);
    if (error) setError(errorMessage(error));
    onChanged();
  }

  async function remove(team: Team) {
    if (!confirm(`Delete the team "${team.name}" and its team chat?`)) return;
    await supabase.from('teams').delete().eq('id', team.id);
    onChanged();
  }

  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-500 hover:bg-gray-50'}`;

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold">Teams</h2>
        <p className="text-sm text-gray-600">
          Group people (e.g. Kitchen, Nursing, Drivers). Each team gets its own group chat, and you can assign tasks
          to a team and filter Live and Timesheets by team. Tap a name to add or remove them.
        </p>
      </div>
      {teams.map((t) => (
        <div key={t.id} className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-white p-4">
          <div className="flex items-center gap-2">
            <h3 className="flex-1 font-semibold">
              {t.name} <span className="font-normal text-gray-500">· {t.members.length}</span>
            </h3>
            <button className="rounded px-2 py-1 text-sm text-gray-600 hover:bg-gray-100" onClick={() => rename(t)}>
              Rename
            </button>
            <button className="rounded px-2 py-1 text-sm text-red-600 hover:bg-red-50" onClick={() => remove(t)}>
              Delete
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {members.map((m) => (
              <button key={m.user_id} className={chip(t.members.includes(m.user_id))} onClick={() => toggle(t, m.user_id)}>
                <span className="inline-flex items-center gap-1">
                  {t.members.includes(m.user_id) && <Check size={13} />}
                  {m.profiles?.full_name || 'Unnamed'}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <form onSubmit={create} className="flex gap-2">
        <input
          className="w-64 rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5"
          required
          maxLength={60}
          placeholder="New team name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800">Add team</button>
      </form>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  );
}

/** Hourly rate box that saves when you click away or press Enter. */
function RateInput({ value, onSave }: { value: number | null; onSave: (rate: number | null) => void }) {
  const [text, setText] = useState(value != null ? String(value) : '');

  function commit() {
    const trimmed = text.trim();
    const rate = trimmed === '' ? null : Math.round(Number(trimmed) * 100) / 100;
    if (rate !== null && (!Number.isFinite(rate) || rate < 0)) {
      setText(value != null ? String(value) : '');
      return;
    }
    if (rate !== value) onSave(rate);
  }

  return (
    <span className="inline-flex items-center gap-1">
      $
      <input
        className="w-20 rounded-md border border-gray-300 px-2 py-1 text-right tabular-nums"
        inputMode="decimal"
        placeholder="0.00"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <span className="text-gray-500">/h</span>
    </span>
  );
}

import { createClient } from '@supabase/supabase-js';

import { tr } from './i18n';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error(
    'Missing Supabase settings. Copy apps/web/.env.example to apps/web/.env.local and fill it in.',
  );
}

export const supabase = createClient(url, key);

/**
 * The public address of TeamBox. Links people send to others (invite links,
 * email confirmations) always use this, even when testing on a computer's
 * local copy (localhost), which nobody else could open.
 */
export const PUBLIC_SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://team-clock-80x.pages.dev').replace(/\/$/, '');

export type Role = 'admin' | 'manager' | 'employee';

/**
 * The signed-in person, as seen inside the company they're working in.
 * Role, approval, pay and excuses are per company (company_members).
 */
export type Profile = {
  id: string;
  full_name: string;
  phone: string | null;
  role: Role;
  active: boolean;
  hourly_rate: number | null;
  face_id_exempt: boolean;
  selfie_exempt: boolean;
  created_at: string;
  current_company_id: string;
  /** Notification kinds this person turned off (see AccountSettings). */
  notifications_off?: string[];
};

/** One row of my_companies(): a company I belong to. */
export type MyCompany = {
  id: string;
  name: string;
  role: Role;
  active: boolean;
  is_current: boolean;
  hourly_rate: number | null;
  face_id_exempt: boolean;
  selfie_exempt: boolean;
  join_code: string | null; // only for managers
  manager_join_code: string | null; // only for admins
  unread: number;
  form_questions: number; // questions on this company's registration form
  form_done: boolean; // I submitted it
};

export type FormField = 'short_text' | 'long_text' | 'number' | 'date' | 'yes_no' | 'choice' | 'phone' | 'email' | 'photo';

export const FORM_FIELDS: Record<FormField, string> = {
  short_text: 'Short answer',
  long_text: 'Paragraph',
  number: 'Number',
  date: 'Date',
  yes_no: 'Yes / No',
  choice: 'Multiple choice',
  phone: 'Phone number',
  email: 'Email',
  photo: 'Photo or document',
};

export type FormQuestion = {
  id: string;
  label: string;
  help: string | null;
  field: FormField;
  options: string[];
  required: boolean;
  position: number;
  active: boolean;
  // Spanish versions (optional; blank = show English).
  label_es?: string | null;
  help_es?: string | null;
  options_es?: string[];
};

export type FormAnswer = { question_id: string; user_id: string; value: string | null; updated_at: string };

/** A person in the current company (Employees tab). */
export type Member = {
  company_id: string;
  user_id: string;
  role: Role;
  active: boolean;
  hourly_rate: number | null;
  face_id_exempt: boolean;
  selfie_exempt: boolean;
  created_at: string;
  form_completed_at: string | null;
  profiles: { full_name: string; phone: string | null } | null;
};

export type Team = { id: string; name: string; members: string[] };

/** Teams of the current company with their member ids. */
export async function fetchTeams(): Promise<Team[]> {
  const [teams, members] = await Promise.all([
    supabase.from('teams').select('id, name').order('name'),
    supabase.from('team_members').select('team_id, user_id'),
  ]);
  return ((teams.data as { id: string; name: string }[]) ?? []).map((t) => ({
    ...t,
    members: (members.data ?? []).filter((m) => m.team_id === t.id).map((m) => m.user_id),
  }));
}

export type TeamMember = { id: string; full_name: string; role: Role };

export type CompanySettings = {
  timezone: string;
  require_selfie: boolean;
  require_face_id: boolean;
  /** passkey = Face ID / fingerprint through a passkey; phone = the phone's own fingerprint / face unlock (app). */
  face_id_method?: 'passkey' | 'phone';
  /** Pause the shift (not paid) while no location comes in. */
  pause_when_no_location?: boolean;
  max_shift_hours: number | null;
  location_timeout_minutes: number | null;
  outside_fence_minutes: number | null;
  task_overdue_minutes: number;
  late_clock_in_minutes?: number | null;
};

export async function fetchSettings(): Promise<CompanySettings | null> {
  // Only the current company's row is visible.
  const { data } = await supabase.from('company_settings').select('*').maybeSingle();
  return (data as CompanySettings | null) ?? null;
}

export type ResponseType = 'check' | 'number' | 'photo' | 'text';

export type Task = {
  id: string;
  title: string;
  instructions: string;
  response_type: ResponseType;
  number_min: number | null;
  number_max: number | null;
  unit: string | null;
  require_photo: boolean;
  photo_label: string | null;
  assign_all: boolean;
  team_id: string | null;
  completion: 'each' | 'anyone';
  only_on_shift: boolean;
  repeat: 'once' | 'daily' | 'clock_in';
  due_minutes?: number;
  due_at: string | null;
  due_time: string | null;
  days_of_week: number[];
  remind_minutes_before: number;
  active: boolean;
  created_at: string;
};

export type TaskOccurrence = {
  id: string;
  task_id: string;
  user_id: string | null;
  due_at: string;
  completed_at: string | null;
  completed_by: string | null;
  response_number: number | null;
  response_text: string | null;
  response_photo: string | null;
  response_lat: number | null;
  response_lng: number | null;
  out_of_range: boolean | null;
};

export type AppNotification = {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read_at: string | null;
};

export const CLOCK_OUT_REASONS: Record<string, string> = {
  employee: '',
  manager: 'Clocked out by manager',
  auto_max_hours: 'Auto: shift limit',
  auto_location_off: 'Auto: location off',
  auto_left_site: 'Auto: left job site',
};

export type Post = {
  id: string;
  author_id: string | null;
  title: string;
  body: string;
  pinned: boolean;
  created_at: string;
};

export type ConversationSummary = {
  id: string;
  is_group: boolean;
  title: string;
  member_count: number;
  last_message_at: string;
  last_message: string | null;
  unread: number;
};

export type Message = {
  id: number;
  conversation_id: string;
  sender_id: string | null;
  body: string;
  created_at: string;
};

export const money = (n: number) =>
  n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

export async function fetchTeam(): Promise<TeamMember[]> {
  const { data } = await supabase.rpc('team_directory');
  return (data as TeamMember[]) ?? [];
}

export type Site = {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  radius_m: number;
  active: boolean;
};

export type CurrentShift = {
  time_entry_id: string;
  user_id: string;
  full_name: string;
  job_site_id: string | null;
  site_name: string | null;
  clock_in_at: string;
  last_seen_at: string;
  last_lat: number | null;
  last_lng: number | null;
  last_inside: boolean;
  /** Why the location stopped (shift paused), if it did. */
  tracking_problem?: string | null;
  tracking_problem_since?: string | null;
};

/** A readable error, in the person's language when we have a translation. */
export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return tr(String((err as { message: unknown }).message));
  }
  return tr('Something went wrong. Please try again.');
}

export function formatDuration(ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

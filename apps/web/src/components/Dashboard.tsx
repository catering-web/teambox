'use client';

import type { Session } from '@supabase/supabase-js';
import {
  Building2,
  CalendarDays,
  ClipboardList,
  ListChecks,
  LogOut,
  Mail,
  MapPinned,
  Megaphone,
  MessagesSquare,
  CircleUserRound,
  Plug,
  Settings,
  Smartphone,
  Timer,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { LanguageSwitch, tr, useT } from '@/lib/i18n';
import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, supabase, type MyCompany, type Profile } from '@/lib/supabase';
import { isPhoneApp } from '@/lib/tracking';
import AccountSettings from './AccountSettings';
import AlertsWatcher from './AlertsWatcher';
import ChatTab from './ChatTab';
import ClockTab from './ClockTab';
import CompanySetup from './CompanySetup';
import CompanySwitcher from './CompanySwitcher';
import EmployeesTab from './EmployeesTab';
import IntegrationsTab from './IntegrationsTab';
import LiveTab from './LiveTab';
import Login from './Login';
import LiveClock from './LiveClock';
import SetNewPassword, { OPENED_FOR_PASSWORD_RESET } from './SetNewPassword';
import NotificationBell from './NotificationBell';
import PasskeyBanner from './PasskeyBanner';
import RegistrationForm from './RegistrationForm';
import ScheduleTab from './ScheduleTab';
import SettingsTab from './SettingsTab';
import ShiftTracker from './ShiftTracker';
import SitesTab from './SitesTab';
import TasksTab from './TasksTab';
import TimesheetsTab from './TimesheetsTab';
import UpdatesTab from './UpdatesTab';

type Audience = 'everyone' | 'manager' | 'admin';
type TabDef = { id: string; label: string; who: Audience; icon: LucideIcon; group: string; description: string };

const TABS = [
  { id: 'live', label: 'Live', who: 'manager', icon: MapPinned, group: 'Overview', description: 'Who is on the clock right now, and where.' },
  { id: 'timesheets', label: 'Timesheets', who: 'manager', icon: ClipboardList, group: 'Overview', description: 'Hours and labor cost per person. Export for payroll.' },
  { id: 'clock', label: 'My clock', who: 'everyone', icon: Timer, group: 'Workspace', description: 'Clock in and out at your job site.' },
  { id: 'schedule', label: 'Schedule', who: 'everyone', icon: CalendarDays, group: 'Workspace', description: 'Plan shifts weeks ahead, then publish them to your team.' },
  { id: 'tasks', label: 'Tasks', who: 'everyone', icon: ListChecks, group: 'Workspace', description: 'Checklists, readings and photo missions.' },
  { id: 'updates', label: 'Updates', who: 'everyone', icon: Megaphone, group: 'Workspace', description: 'Announcements for the whole company.' },
  { id: 'chat', label: 'Chat', who: 'everyone', icon: MessagesSquare, group: 'Workspace', description: 'Direct messages, groups and team chats.' },
  { id: 'employees', label: 'Employees', who: 'manager', icon: Users, group: 'Manage', description: 'Invite and approve people, set roles, pay and teams.' },
  { id: 'sites', label: 'Job sites', who: 'manager', icon: Building2, group: 'Manage', description: 'Places people can clock in, and the geofence around each.' },
  { id: 'settings', label: 'Settings', who: 'admin', icon: Settings, group: 'Admin', description: 'Company name, clock-in rules and automatic clock-out.' },
  { id: 'integrations', label: 'Integrations', who: 'admin', icon: Plug, group: 'Admin', description: 'Connect your other business software for P&L.' },
] as const satisfies readonly TabDef[];
type TabId = (typeof TABS)[number]['id'];


type Loaded = {
  userId: string;
  base: Omit<Profile, 'role' | 'active' | 'hourly_rate' | 'face_id_exempt' | 'selfie_exempt'> | null;
  companies: MyCompany[];
};

/** Invite links look like https://…/?join=ABCD1234 */
function takeJoinCodeFromUrl(): string | null {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('join');
  if (!code) return null;
  url.searchParams.delete('join');
  window.history.replaceState(null, '', url.toString());
  return code;
}

export default function Dashboard() {
  const tl = useT();
  // undefined = still checking whether someone is signed in
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tab, setTab] = useState<TabId | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Re-load live, e.g. the moment a manager approves me or I switch company.
  const [meVersion, reloadMe] = useChangeVersion('profiles,company_members,notifications');
  const [unread, setUnread] = useState({ updates: 0, chats: 0 });
  const [unreadVersion] = useChangeVersion('posts,post_reads,messages,conversation_members');

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      // A sign-in that was cancelled on the server (e.g. signed out everywhere) still looks
      // valid here for up to an hour. Check with the server, and start fresh if it's gone.
      if (data.session) {
        const { error } = await supabase.auth.getUser();
        if (error && (error.status === 401 || error.status === 403 || /session/i.test(error.message))) {
          await supabase.auth.signOut({ scope: 'local' });
          return setSession(null);
        }
      }
      setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'PASSWORD_RECOVERY') setResettingPassword(true);
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  // Opened the "reset your password" email link: ask for a new password first.
  const [resettingPassword, setResettingPassword] = useState(OPENED_FOR_PASSWORD_RESET);

  const userId = session?.user.id;

  // Signed-in person opened an invite link: ask to join that company.
  useEffect(() => {
    if (!userId) return;
    const code = takeJoinCodeFromUrl();
    if (!code) return;
    supabase.rpc('join_company', { p_code: code }).then(({ error }) => {
      setNotice(error ? errorMessage(error) : tr('Request sent. A manager of that company needs to approve you.'));
      reloadMe();
    });
  }, [userId, reloadMe]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).single(),
      supabase.rpc('my_companies'),
    ]).then(async ([p, c]) => {
      const companies = (c.data as MyCompany[]) ?? [];
      // Working in no company (or one I left) but I belong to some: pick the first.
      if (companies.length > 0 && !companies.some((x) => x.is_current)) {
        await supabase.rpc('switch_company', { p_company: companies[0].id });
        if (active) reloadMe();
        return;
      }
      if (active) setLoaded({ userId, base: p.data as Loaded['base'], companies });
    });
    return () => {
      active = false;
    };
  }, [userId, meVersion, reloadMe]);

  const current = loaded?.companies.find((c) => c.is_current) ?? null;

  useEffect(() => {
    if (!userId || !current?.active) return;
    let active = true;
    supabase.rpc('my_unread_counts').then(({ data }) => {
      const row = (data as { updates: number; chats: number }[] | null)?.[0];
      if (active && row) setUnread(row);
    });
    return () => {
      active = false;
    };
  }, [userId, current?.id, current?.active, unreadVersion, tab]);

  async function switchTo(companyId: string) {
    const { error } = await supabase.rpc('switch_company', { p_company: companyId });
    if (error) return setNotice(errorMessage(error));
    setTab(null);
    reloadMe();
  }

  const loading = session === undefined || (!!session && loaded?.userId !== userId);
  if (loading) {
    return <div className="flex flex-1 items-center justify-center text-sm text-gray-500">{tl('Loading…')}</div>;
  }
  if (!session) return <Login />;
  if (resettingPassword) return <SetNewPassword onDone={() => setResettingPassword(false)} />;
  if (!loaded?.base) {
    return <Centered title={tl('Something went wrong')} text={tl('Your account could not be loaded. Try signing out and back in.')} />;
  }

  // Not part of any company yet.
  if (!current) return <CompanySetup notice={notice} onDone={reloadMe} />;

  const switcher = <CompanySwitcher companies={loaded.companies} onSwitch={switchTo} onChanged={reloadMe} />;

  const formToDo = current.form_questions > 0 && !current.form_done;
  const email = session.user.email ?? '';
  const notificationsOff = loaded.base.notifications_off ?? [];
  const accountModal = accountOpen && (
    <AccountSettings
      email={email}
      name={loaded.base.full_name}
      notificationsOff={notificationsOff}
      isManager={current.role !== 'employee'}
      onChanged={reloadMe}
      onClose={() => setAccountOpen(false)}
    />
  );

  // Employees use the phone app only — for everything, including the registration
  // form and waiting for approval. The website is for managers and admins.
  if (current.role === 'employee' && !isPhoneApp()) {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
          {switcher}
          <LanguageSwitch className="ml-auto" />
          <button
            className="flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            onClick={() => supabase.auth.signOut({ scope: 'local' })}
          >
            <LogOut size={14} /> {tl('Sign out')}
          </button>
        </header>
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-gray-900 text-white">
              <Smartphone size={26} />
            </span>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{tl('Use the TeamBox app')}</h1>
              <p className="mt-1 text-sm text-gray-500">
                {tl('At {company}, employees clock in, see tasks and chat in the TeamBox phone app, not on the website.', {
                  company: current.name,
                })}
              </p>
              {!current.active && (
                <p className="mt-2 text-sm text-gray-500">
                  {tl('Install the app and sign in with this same account to finish signing up.')}
                </p>
              )}
            </div>
            <p className="w-full rounded-md bg-gray-50 p-3 text-sm text-gray-600">
              {tl('Already installed it? Close this browser and open the TeamBox app from your home screen.')}
            </p>
            <a
              href="/get-app"
              className="w-full rounded-md bg-gray-900 px-4 py-3 text-sm font-medium text-white hover:bg-gray-800"
            >
              {tl('Get the app')}
            </a>
            <p className="break-all text-[10px] leading-tight text-gray-300">{navigator.userAgent}</p>
            <button className="text-sm text-gray-500 hover:text-gray-900" onClick={() => setAccountOpen(true)}>
              {tl('My account: name, email, password, notifications')}
            </button>
          </div>
        </div>
        {accountModal}
      </div>
    );
  }

  // New employees must finish the registration form in the app before using TeamBox,
  // even if a manager approved them first.
  if (!current.active || (current.role === 'employee' && formToDo)) {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
          {switcher}
          <LanguageSwitch className="ml-auto" />
        </header>
        {formToDo ? (
          <div className="flex flex-1 justify-center p-4 md:p-8">
            <RegistrationForm userId={loaded.base.id} companyName={current.name} onDone={reloadMe} />
          </div>
        ) : (
          <Centered
            title={tl('Waiting for approval')}
            text={tl('Thanks! A manager at {company} needs to approve you before you can clock in. This page updates by itself once they do.', { company: current.name })}
          />
        )}
      </div>
    );
  }

  const profile: Profile = {
    ...loaded.base,
    role: current.role,
    active: current.active,
    hourly_rate: current.hourly_rate,
    face_id_exempt: current.face_id_exempt,
    selfie_exempt: current.selfie_exempt,
  };
  const isManager = profile.role === 'admin' || profile.role === 'manager';
  const isAdmin = profile.role === 'admin';
  const tabs = TABS.filter(
    (t) => t.who === 'everyone' || (t.who === 'manager' && isManager) || (t.who === 'admin' && isAdmin),
  );
  const currentTab: TabId = tab && tabs.some((t) => t.id === tab) ? tab : isManager ? 'live' : 'clock';
  const active = TABS.find((t) => t.id === currentTab)!;
  const badge = (id: TabId) => (id === 'updates' ? unread.updates : id === 'chat' ? unread.chats : 0);
  const groups = [...new Set(tabs.map((t) => t.group))];
  const name = profile.full_name || session.user.email || 'Me';
  const go = (id: TabId) => {
    setTab(id);
    setMoreOpen(false);
  };
  return (
    <div className="flex min-h-dvh flex-1">
      {isManager && <AlertsWatcher key={`alerts-${current.id}`} off={notificationsOff} onOpen={() => setTab('live')} />}
      <ShiftTracker userId={profile.id} />

      {/* Sidebar (computers and tablets) */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-gray-200 bg-white md:flex">
        <div className="border-b border-gray-200 px-3 py-3">{switcher}</div>
        <nav className="flex-1 overflow-y-auto px-2 py-3">
          {groups.map((g) => (
            <div key={g} className="mb-4">
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">{tl(g)}</div>
              {tabs
                .filter((t) => t.group === g)
                .map((t) => (
                  <NavItem key={t.id} tab={t} active={currentTab === t.id} badge={badge(t.id)} onClick={() => go(t.id)} />
                ))}
            </div>
          ))}
        </nav>
        <a
          href="/get-app"
          className="mx-2 mb-2 flex items-center gap-3 rounded-md px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 hover:text-gray-900"
        >
          <Smartphone size={17} strokeWidth={1.8} className="text-gray-400" /> {tl('Get the phone app')}
        </a>
        <div className="mx-2 mb-2 flex items-center justify-between px-3 text-sm text-gray-600">
          {tl('Language')}
          <LanguageSwitch />
        </div>
        <div className="flex items-center gap-2 border-t border-gray-200 px-3 py-3">
          <button
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left hover:bg-gray-50"
            title="My account"
            onClick={() => setAccountOpen(true)}
          >
            <Avatar name={name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{name}</span>
              <span className="block truncate text-xs text-gray-500">{email}</span>
            </span>
          </button>
          <button
            className="rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            title={tl('Sign out')}
            onClick={() => supabase.auth.signOut({ scope: 'local' })}
          >
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 border-b border-gray-200 bg-white/90 pt-[env(safe-area-inset-top)] backdrop-blur">
          <div className="flex items-center gap-3 px-4 py-3 md:px-8">
            <div className="md:hidden">{switcher}</div>
            <h1 className="hidden text-lg font-semibold tracking-tight md:block">{tl(active.label)}</h1>
            <div className="ml-auto flex items-center gap-2">
              <LiveClock key={`clock-${current.id}`} />
              <NotificationBell
                key={`bell-${current.id}`}
                popups={!notificationsOff.includes('popups')}
                onOpenLink={(link) => {
                  if (TABS.some((t) => t.id === link)) go(link as TabId);
                }}
              />
            </div>
          </div>
        </header>
        <PasskeyBanner />
        {notice && (
          <div className="border-b border-blue-200 bg-blue-50 px-4 py-2 text-center text-sm text-blue-900">
            {notice}{' '}
            <button className="font-medium underline" onClick={() => setNotice(null)}>
              {tl('Dismiss')}
            </button>
          </div>
        )}

        {/* key = company: everything below reloads when you switch company */}
        <main key={`main-${current.id}`} className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-6">
          <div className="mb-5 md:hidden">
            <h1 className="text-xl font-semibold tracking-tight">{tl(active.label)}</h1>
          </div>
          <p className="-mt-3 mb-6 hidden text-sm text-gray-500 md:block">{tl(active.description)}</p>
          {currentTab === 'clock' && (
            <ClockTab
              userId={profile.id}
              faceIdExempt={profile.face_id_exempt}
              selfieExempt={profile.selfie_exempt}
              onOpenTasks={() => go('tasks')}
            />
          )}
          {currentTab === 'live' && <LiveTab />}
          {currentTab === 'schedule' && <ScheduleTab me={profile} isManager={isManager} />}
          {currentTab === 'timesheets' && <TimesheetsTab />}
          {currentTab === 'sites' && <SitesTab />}
          {currentTab === 'employees' && <EmployeesTab me={profile} company={current} onCompanyChanged={reloadMe} />}
          {currentTab === 'updates' && <UpdatesTab me={profile} isManager={isManager} />}
          {currentTab === 'chat' && <ChatTab me={profile} isManager={isManager} />}
          {currentTab === 'integrations' && <IntegrationsTab />}
          {currentTab === 'tasks' && <TasksTab me={profile} isManager={isManager} />}
          {currentTab === 'settings' && <SettingsTab company={current} onCompanyChanged={reloadMe} />}
        </main>
      </div>

      {/* Bottom bar (phones): a slider with every section — swipe sideways for more */}
      <PhoneSlider activeId={currentTab}>
        {tabs.map((t) => (
          <PhoneTab
            key={t.id}
            icon={t.icon}
            label={tl(t.label)}
            active={currentTab === t.id}
            badge={badge(t.id)}
            onClick={() => go(t.id)}
          />
        ))}
        <PhoneTab icon={CircleUserRound} label={tl('Account')} active={false} badge={0} onClick={() => setMoreOpen(true)} />
      </PhoneSlider>

      {moreOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white px-3 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center px-3">
              <span className="flex-1 text-sm font-semibold">{tl('Account')}</span>
              <button className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100" onClick={() => setMoreOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="flex items-center gap-3 px-3 py-2">
              <Avatar name={name} />
              <div className="min-w-0 flex-1 truncate text-sm font-medium">{name}</div>
              <button
                className="flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700"
                onClick={() => supabase.auth.signOut({ scope: 'local' })}
              >
                <LogOut size={14} /> {tl('Sign out')}
              </button>
            </div>
            <button
              className="mt-1 flex w-full items-center gap-3 rounded-md px-3 py-3 text-left text-sm text-gray-700 hover:bg-gray-50"
              onClick={() => {
                setMoreOpen(false);
                setAccountOpen(true);
              }}
            >
              <Mail size={17} className="text-gray-400" /> {tl('My account: name, email, password, notifications')}
            </button>
            {!isPhoneApp() && (
              <a
                href="/get-app"
                className="flex items-center gap-3 rounded-md px-3 py-3 text-sm text-gray-700 hover:bg-gray-50"
              >
                <Smartphone size={17} className="text-gray-400" /> {tl('Get the phone app')}
              </a>
            )}
            {(
              <div className="flex items-center justify-between px-3 py-3 text-sm text-gray-700">
                {tl('Language')}
                <LanguageSwitch />
              </div>
            )}
          </div>
        </div>
      )}
      {accountModal}
    </div>
  );
}

function NavItem({
  tab,
  active,
  badge,
  onClick,
  large,
}: {
  tab: TabDef;
  active: boolean;
  badge: number;
  onClick: () => void;
  large?: boolean;
}) {
  const Icon = tab.icon;
  const t = useT();
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-md px-3 text-left text-sm ${large ? 'py-3' : 'py-2'} ${
        active ? 'bg-gray-100 font-medium text-gray-900' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
      }`}
    >
      <Icon size={17} strokeWidth={active ? 2.2 : 1.8} className={active ? 'text-gray-900' : 'text-gray-400'} />
      <span className="flex-1">{t(tab.label)}</span>
      {badge > 0 && <span className="rounded-full bg-gray-900 px-1.5 text-[11px] font-semibold leading-5 text-white">{badge}</span>}
    </button>
  );
}

/** Horizontally scrolling bottom bar; keeps the open section in view and fades the edges when there is more. */
function PhoneSlider({ activeId, children }: { activeId: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  // Keep the open section in view.
  useEffect(() => {
    const el = ref.current;
    const item = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && item) {
      el.scrollTo({ left: item.offsetLeft - (el.clientWidth - item.offsetWidth) / 2, behavior: 'smooth' });
    }
    const t = setTimeout(measure, 350);
    return () => clearTimeout(t);
  }, [activeId, measure]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      <div
        ref={ref}
        onScroll={measure}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {edges.left && <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-white" />}
      {edges.right && <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white" />}
    </nav>
  );
}

function PhoneTab({
  icon: Icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  badge: number;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`relative flex w-[19vw] min-w-[68px] max-w-[88px] shrink-0 snap-start flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[11px] font-medium ${
        active ? 'text-gray-900' : 'text-gray-400'
      }`}
    >
      {active && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-gray-900" />}
      <Icon size={21} strokeWidth={active ? 2.2 : 1.8} />
      {label}
      {badge > 0 && (
        <span className="absolute left-1/2 top-1 ml-2 rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
          {badge}
        </span>
      )}
    </button>
  );
}

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-900 text-xs font-semibold text-white">
      {initials || '?'}
    </span>
  );
}

function Centered({ title, text }: { title: string; text: string }) {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="max-w-md text-sm text-gray-600">{text}</p>
      <button
        className="mt-2 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50"
        onClick={() => supabase.auth.signOut({ scope: 'local' })}
      >
        {t('Sign out')}
      </button>
    </div>
  );
}

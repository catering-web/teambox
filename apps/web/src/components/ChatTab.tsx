'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

import { tr, useT } from '@/lib/i18n';
import { useChangeVersion } from '@/lib/realtime';

const roleLabel = (r: string) => (r === 'admin' ? 'Admin' : r === 'manager' ? 'Manager' : 'Employee');
import {
  errorMessage,
  fetchTeam,
  supabase,
  type ConversationSummary,
  type Message,
  type Profile,
  type TeamMember,
} from '@/lib/supabase';

async function fetchConversations(): Promise<ConversationSummary[]> {
  const { data } = await supabase.rpc('my_conversations');
  return (data as ConversationSummary[]) ?? [];
}

function timeLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function ChatTab({ me, isManager }: { me: Profile; isManager: boolean }) {
  const t = useT();
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [picker, setPicker] = useState<'direct' | 'group' | null>(null);
  const [version, refresh] = useChangeVersion('messages,conversations,conversation_members');

  useEffect(() => {
    let active = true;
    fetchConversations().then((c) => active && setConversations(c));
    return () => {
      active = false;
    };
  }, [version]);

  useEffect(() => {
    let active = true;
    fetchTeam().then((t) => active && setTeam(t));
    return () => {
      active = false;
    };
  }, []);

  const names = useMemo(() => new Map(team.map((t) => [t.id, t.full_name || 'Unnamed'])), [team]);
  const current = conversations?.find((c) => c.id === selected) ?? null;

  async function startDirect(userId: string) {
    const { data, error } = await supabase.rpc('start_direct_chat', { p_other_user: userId });
    if (error) {
      alert(errorMessage(error));
      return;
    }
    setPicker(null);
    setSelected(data as string);
    refresh();
  }

  async function createGroup(name: string, memberIds: string[]) {
    const { data, error } = await supabase.rpc('create_group_chat', { p_name: name, p_member_ids: memberIds });
    if (error) {
      alert(errorMessage(error));
      return;
    }
    setPicker(null);
    setSelected(data as string);
    refresh();
  }

  return (
    <div className="grid h-[calc(100vh-150px)] min-h-[480px] grid-cols-1 overflow-hidden rounded-lg border border-gray-200 bg-white md:grid-cols-[300px_1fr]">
      {/* Conversation list (hidden on phones while a chat is open) */}
      <aside className={`flex min-h-0 flex-col border-gray-200 md:border-r ${selected ? 'hidden md:flex' : 'flex'}`}>
        <div className="flex gap-2 border-b border-gray-200 p-3">
          <button
            className="flex-1 rounded-md bg-gray-900 text-sm px-3 py-2 text-sm font-medium text-white hover:bg-gray-800"
            onClick={() => setPicker('direct')}
          >
            {t('New message')}
          </button>
          {isManager && (
            <button
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50"
              onClick={() => setPicker('group')}
            >
              {t('New group')}
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {conversations === null && <p className="p-4 text-sm text-gray-500">{t('Loading…')}</p>}
          {conversations?.length === 0 && (
            <p className="p-4 text-sm text-gray-500">{t('No conversations yet. Tap New message to start one.')}</p>
          )}
          {conversations?.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelected(c.id)}
              className={`flex w-full flex-col gap-0.5 border-b border-gray-100 px-4 py-3 text-left hover:bg-gray-50 ${
                selected === c.id ? 'bg-blue-50' : ''
              }`}
            >
              <span className="flex items-center gap-2">
                <span className={`flex-1 truncate ${c.unread ? 'font-semibold' : 'font-medium'}`}>
                  {c.is_group ? `# ${c.title}` : c.title}
                </span>
                <span className="text-xs text-gray-400">{timeLabel(c.last_message_at)}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="flex-1 truncate text-sm text-gray-500">{c.last_message ?? t('No messages yet')}</span>
                {c.unread > 0 && (
                  <span className="rounded-full bg-gray-900 px-2 py-0.5 text-xs font-semibold text-white">{c.unread}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Open conversation */}
      <section className={`min-h-0 flex-col ${selected ? 'flex' : 'hidden md:flex'}`}>
        {current ? (
          <Conversation
            key={current.id}
            conversation={current}
            me={me}
            names={names}
            team={team}
            isManager={isManager}
            onBack={() => setSelected(null)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-gray-500">
            {t('Pick a conversation, or start a new one.')}
          </div>
        )}
      </section>

      {picker && (
        <PeoplePicker
          mode={picker}
          team={team.filter((t) => t.id !== me.id)}
          onClose={() => setPicker(null)}
          onDirect={startDirect}
          onGroup={createGroup}
        />
      )}
    </div>
  );
}

function Conversation({
  conversation,
  me,
  names,
  team,
  isManager,
  onBack,
}: {
  conversation: ConversationSummary;
  me: Profile;
  names: Map<string, string>;
  team: TeamMember[];
  isManager: boolean;
  onBack: () => void;
}) {
  const t = useT();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [members, setMembers] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [adding, setAdding] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const id = conversation.id;

  // Load history, then append new messages the moment they arrive.
  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from('messages').select('*').eq('conversation_id', id).order('created_at', { ascending: false }).limit(200),
      supabase.from('conversation_members').select('user_id').eq('conversation_id', id),
    ]).then(([m, mem]) => {
      if (!active) return;
      setMessages(((m.data as Message[]) ?? []).reverse());
      setMembers((mem.data ?? []).map((r) => r.user_id as string));
    });
    supabase.rpc('mark_conversation_read', { p_conversation_id: id });

    const channel = supabase
      .channel(`chat:${id}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` },
        (payload) => {
          const msg = payload.new as Message;
          setMessages((prev) => (prev && !prev.some((p) => p.id === msg.id) ? [...prev, msg] : prev));
          if (msg.sender_id !== me.id) supabase.rpc('mark_conversation_read', { p_conversation_id: id });
        },
      )
      .subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [id, me.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const { data, error } = await supabase
      .from('messages')
      .insert({ conversation_id: id, sender_id: me.id, body })
      .select()
      .single();
    setSending(false);
    if (error) {
      alert(errorMessage(error));
      return;
    }
    setText('');
    const msg = data as Message;
    setMessages((prev) => (prev && !prev.some((p) => p.id === msg.id) ? [...prev, msg] : prev));
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const memberNames = members.map((m) => (m === me.id ? t('You') : names.get(m) ?? t('Former team member')));

  return (
    <>
      <header className="flex items-center gap-3 border-b border-gray-200 px-4 py-3">
        <button className="rounded px-2 py-1 text-blue-600 hover:bg-blue-50 md:hidden" onClick={onBack}>
          ← {t('Back')}
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{conversation.is_group ? `# ${conversation.title}` : conversation.title}</div>
          {conversation.is_group && <div className="truncate text-xs text-gray-500">{memberNames.join(', ')}</div>}
        </div>
        {conversation.is_group && isManager && (
          <button className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50" onClick={() => setAdding(true)}>
            {t('Add people')}
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50 px-4 py-4">
        {messages === null && <p className="text-center text-sm text-gray-500">{t('Loading…')}</p>}
        {messages?.length === 0 && <p className="text-center text-sm text-gray-500">{t('No messages yet. Say hello!')}</p>}
        <div className="flex flex-col gap-2">
          {messages?.map((m, i) => {
            const mine = m.sender_id === me.id;
            const showName = conversation.is_group && !mine && messages[i - 1]?.sender_id !== m.sender_id;
            return (
              <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                {showName && <span className="mb-0.5 ml-1 text-xs text-gray-500">{names.get(m.sender_id ?? '') ?? t('Former team member')}</span>}
                <div
                  className={`max-w-[80%] whitespace-pre-wrap break-words rounded-xl px-3.5 py-2 ${
                    mine ? 'bg-gray-900 text-white' : 'border border-gray-200 bg-white text-gray-900'
                  }`}
                >
                  {m.body}
                </div>
                <span className="mx-1 mt-0.5 text-[11px] text-gray-400">{timeLabel(m.created_at)}</span>
              </div>
            );
          })}
        </div>
        <div ref={bottomRef} />
      </div>

      <form onSubmit={send} className="flex items-end gap-2 border-t border-gray-200 p-3">
        <textarea
          rows={1}
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5"
          placeholder={t('Type a message')}
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="rounded-md bg-gray-900 text-sm px-4 py-2.5 font-medium text-white hover:bg-gray-800 disabled:opacity-50"
        >
          {t('Send')}
        </button>
      </form>

      {adding && (
        <PeoplePicker
          mode="add"
          team={team.filter((t) => !members.includes(t.id))}
          onClose={() => setAdding(false)}
          onAdd={async (ids) => {
            const { error } = await supabase.rpc('add_group_members', { p_conversation_id: id, p_member_ids: ids });
            if (error) alert(errorMessage(error));
            else setMembers((prev) => [...prev, ...ids]);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

function PeoplePicker({
  mode,
  team,
  onClose,
  onDirect,
  onGroup,
  onAdd,
}: {
  mode: 'direct' | 'group' | 'add';
  team: TeamMember[];
  onClose: () => void;
  onDirect?: (id: string) => void;
  onGroup?: (name: string, ids: string[]) => void;
  onAdd?: (ids: string[]) => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const filtered = team.filter((t) => t.full_name.toLowerCase().includes(search.toLowerCase()));
  const multi = mode !== 'direct';

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'group') onGroup?.(name.trim(), chosen);
    if (mode === 'add') onAdd?.(chosen);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80vh] w-full max-w-sm flex-col gap-3 rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 className="text-lg font-semibold">
          {mode === 'direct' ? t('New message') : mode === 'group' ? t('New group chat') : t('Add people')}
        </h2>
        {mode === 'group' && (
          <input
            className="rounded-lg border border-gray-300 px-3 py-2"
            placeholder="Group name, e.g. Kitchen team"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        <input
          className="rounded-lg border border-gray-300 px-3 py-2"
          placeholder={t('Search people')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus={mode !== 'group'}
        />
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-gray-200">
          {filtered.length === 0 && <p className="p-3 text-sm text-gray-500">{t('No one found.')}</p>}
          {filtered.map((p) =>
            multi ? (
              <label key={p.id} className="flex cursor-pointer items-center gap-3 border-b border-gray-100 px-3 py-2 last:border-0 hover:bg-gray-50">
                <input
                  type="checkbox"
                  checked={chosen.includes(p.id)}
                  onChange={(e) => setChosen((c) => (e.target.checked ? [...c, p.id] : c.filter((x) => x !== p.id)))}
                />
                <span className="flex-1">{p.full_name || 'Unnamed'}</span>
                <span className="text-xs capitalize text-gray-400">{tr(roleLabel(p.role))}</span>
              </label>
            ) : (
              <button
                type="button"
                key={p.id}
                onClick={() => onDirect?.(p.id)}
                className="flex w-full items-center gap-3 border-b border-gray-100 px-3 py-2.5 text-left last:border-0 hover:bg-gray-50"
              >
                <span className="flex-1">{p.full_name || 'Unnamed'}</span>
                <span className="text-xs capitalize text-gray-400">{tr(roleLabel(p.role))}</span>
              </button>
            ),
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 px-4 py-2 hover:bg-gray-50">
            {t('Cancel')}
          </button>
          {multi && (
            <button
              type="submit"
              disabled={chosen.length === 0}
              className="flex-1 rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-50"
            >
              {mode === 'group' ? t('Create ({count})', { count: chosen.length }) : t('Add ({count})', { count: chosen.length })}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

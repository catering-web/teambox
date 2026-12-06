'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { useT } from '@/lib/i18n';
import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, fetchTeam, supabase, type Post, type Profile, type TeamMember } from '@/lib/supabase';
import { Badge } from './LiveTab';

type FeedData = {
  posts: Post[];
  team: TeamMember[];
  reads: { post_id: string; user_id: string }[];
};

async function fetchFeed(): Promise<FeedData> {
  const [posts, team] = await Promise.all([
    supabase.from('posts').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(100),
    fetchTeam(),
  ]);
  const ids = ((posts.data as Post[]) ?? []).map((p) => p.id);
  // Managers get everyone's reads (for "read by" counts); employees only their own.
  const reads = ids.length
    ? await supabase.from('post_reads').select('post_id, user_id').in('post_id', ids)
    : { data: [] };
  return { posts: (posts.data as Post[]) ?? [], team, reads: reads.data ?? [] };
}

export default function UpdatesTab({ me, isManager }: { me: Profile; isManager: boolean }) {
  const t = useT();
  const [data, setData] = useState<FeedData | null>(null);
  const [version, refresh] = useChangeVersion('posts,post_reads');
  // Posts that were unread when this screen opened stay highlighted as "New".
  const [newIds, setNewIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    fetchFeed().then((d) => {
      if (!active) return;
      setData(d);
      const readByMe = new Set(d.reads.filter((r) => r.user_id === me.id).map((r) => r.post_id));
      const unread = d.posts.filter((p) => !readByMe.has(p.id) && p.author_id !== me.id).map((p) => p.id);
      if (unread.length) {
        setNewIds((prev) => new Set([...prev, ...unread]));
        supabase.rpc('mark_posts_read', { p_post_ids: unread });
      }
    });
    return () => {
      active = false;
    };
  }, [version, me.id]);

  const names = useMemo(() => new Map((data?.team ?? []).map((t) => [t.id, t.full_name || 'Unnamed'])), [data]);

  if (!data) return <p className="py-12 text-center text-gray-500">{t('Loading…')}</p>;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      {isManager && <Composer onPosted={refresh} />}

      {data.posts.length === 0 && (
        <p className="rounded-lg border border-gray-200 bg-white p-8 text-center text-gray-500">
          {t('No updates yet.')}{isManager && ' ' + t('Post the first one above.')}
        </p>
      )}

      {data.posts.map((post) => {
        const readers = data.reads.filter((r) => r.post_id === post.id && r.user_id !== post.author_id);
        const audience = data.team.filter((t) => t.id !== post.author_id);
        const unreadNames = audience.filter((t) => !readers.some((r) => r.user_id === t.id)).map((t) => t.full_name || 'Unnamed');
        return (
          <article
            key={post.id}
            className={`rounded-lg border bg-white p-5 ${newIds.has(post.id) ? 'border-blue-300 ring-2 ring-blue-100' : 'border-gray-200'}`}
          >
            <div className="mb-1 flex flex-wrap items-center gap-2">
              {post.pinned && <Badge color="yellow">{t('Pinned')}</Badge>}
              {newIds.has(post.id) && <Badge color="green">{t('New')}</Badge>}
              <h2 className="text-lg font-semibold">{post.title}</h2>
            </div>
            <div className="mb-3 text-xs text-gray-500">
              {names.get(post.author_id ?? '') ?? t('Former team member')} ·{' '}
              {new Date(post.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
            </div>
            {post.body && <p className="whitespace-pre-wrap text-gray-800">{post.body}</p>}

            {isManager && (
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 text-sm">
                <span className="text-gray-600" title={unreadNames.length ? `Not read yet: ${unreadNames.join(', ')}` : ''}>
                  Read by {readers.length} of {audience.length}
                  {unreadNames.length > 0 && unreadNames.length <= 5 && (
                    <span className="text-gray-400"> · waiting on {unreadNames.join(', ')}</span>
                  )}
                </span>
                <span className="ml-auto flex gap-1">
                  <button
                    className="rounded px-2 py-1 text-gray-600 hover:bg-gray-100"
                    onClick={async () => {
                      await supabase.from('posts').update({ pinned: !post.pinned }).eq('id', post.id);
                      refresh();
                    }}
                  >
                    {post.pinned ? 'Unpin' : 'Pin'}
                  </button>
                  <button
                    className="rounded px-2 py-1 text-red-600 hover:bg-red-50"
                    onClick={async () => {
                      if (!confirm(`Delete "${post.title}"?`)) return;
                      await supabase.from('posts').delete().eq('id', post.id);
                      refresh();
                    }}
                  >
                    Delete
                  </button>
                </span>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function Composer({ onPosted }: { onPosted: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('posts').insert({
      title: title.trim(),
      body: body.trim(),
      pinned,
      author_id: auth.user?.id,
    });
    setBusy(false);
    if (error) {
      setError(errorMessage(error));
      return;
    }
    setTitle('');
    setBody('');
    setPinned(false);
    onPosted();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5">
      <h2 className="font-semibold">Post an update to the team</h2>
      <input
        className="rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5"
        placeholder="Title, e.g. Schedule change for Friday"
        required
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="min-h-24 rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5"
        placeholder="Details (optional)"
        maxLength={10000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
          Pin to top
        </label>
        <button
          type="submit"
          disabled={busy}
          className="ml-auto rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-60"
        >
          {busy ? 'Posting…' : 'Post update'}
        </button>
      </div>
    </form>
  );
}

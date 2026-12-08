'use client';

/** On the clock screen: "You have N tasks to do" (e.g. start-of-shift temperature checks), with a button to open them. */
import { ListChecks } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useT } from '@/lib/i18n';
import { useChangeVersion } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';

export default function OpenTasksBanner({ userId, onOpen }: { userId: string; onOpen: () => void }) {
  const t = useT();
  const [count, setCount] = useState(0);
  const [version] = useChangeVersion('task_occurrences');

  useEffect(() => {
    let active = true;
    supabase
      .from('task_occurrences')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('completed_at', null)
      .gt('due_at', new Date(Date.now() - 24 * 3600_000).toISOString())
      .lte('due_at', new Date(Date.now() + 24 * 3600_000).toISOString())
      .then(({ count }) => {
        if (active) setCount(count ?? 0);
      });
    return () => {
      active = false;
    };
  }, [userId, version]);

  if (count === 0) return null;
  return (
    <button
      onClick={onOpen}
      className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-left shadow-sm hover:bg-amber-100"
    >
      <ListChecks size={22} className="shrink-0 text-amber-700" />
      <span className="flex-1">
        <span className="block font-semibold text-amber-900">
          {count === 1 ? t('You have 1 task to do') : t('You have {count} tasks to do', { count })}
        </span>
        <span className="block text-sm text-amber-800">{t('Tap to open your tasks.')}</span>
      </span>
    </button>
  );
}

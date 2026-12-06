'use client';

import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useT } from '@/lib/i18n';
import { useTableChanges } from '@/lib/realtime';
import { supabase, type AppNotification } from '@/lib/supabase';

async function fetchNotifications(): Promise<AppNotification[]> {
  const { data } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(30);
  return (data as AppNotification[]) ?? [];
}

/** Bell with unread count; new notifications also show as a desktop alert if allowed. */
export default function NotificationBell({ onOpenLink, popups = true }: { onOpenLink: (link: string) => void; popups?: boolean }) {
  const t = useT();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<number> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const load = () =>
    fetchNotifications().then((list) => {
      // Desktop alert for anything new since the page opened (only while the tab is in the background).
      if (popups && seen.current && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        for (const n of list) {
          if (!seen.current.has(n.id) && !n.read_at) new Notification(n.title, { body: n.body ?? undefined, tag: `n${n.id}` });
        }
      }
      seen.current = new Set(list.map((n) => n.id));
      setItems(list);
    });

  useEffect(() => {
    let active = true;
    fetchNotifications().then((list) => {
      if (!active) return;
      seen.current = new Set(list.map((n) => n.id));
      setItems(list);
    });
    return () => {
      active = false;
    };
  }, []);

  useTableChanges('notifications', load);

  // Close when clicking outside.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const unread = items.filter((n) => !n.read_at).length;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      await supabase.rpc('mark_notifications_read', { p_ids: null });
      load();
    }
  }

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={toggle}
        className="relative rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
        aria-label={t('Notifications')}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 max-h-[70vh] w-80 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center border-b border-gray-100 px-4 py-2">
            <span className="flex-1 font-semibold">{t('Notifications')}</span>
            {typeof Notification !== 'undefined' && Notification.permission === 'default' && (
              <button className="text-xs text-blue-600 hover:underline" onClick={() => Notification.requestPermission()}>
                {t('Turn on desktop alerts')}
              </button>
            )}
          </div>
          {items.length === 0 && <p className="p-4 text-sm text-gray-500">{t('Nothing yet.')}</p>}
          {items.map((n) => (
            <button
              key={n.id}
              className={`flex w-full flex-col gap-0.5 border-b border-gray-50 px-4 py-3 text-left hover:bg-gray-50 ${!n.read_at ? 'bg-gray-50' : ''}`}
              onClick={() => {
                setOpen(false);
                if (n.link) onOpenLink(n.link);
              }}
            >
              <span className="text-sm font-medium">{t(n.title)}</span>
              {n.body && <span className="text-xs text-gray-600">{t(n.body)}</span>}
              <span className="text-[11px] text-gray-400">
                {new Date(n.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

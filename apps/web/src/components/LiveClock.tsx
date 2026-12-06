'use client';

/** The current time in the company's time zone (shown in the top bar). */
import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useLang } from '@/lib/i18n';
import { useChangeVersion, useNow } from '@/lib/realtime';
import { fetchSettings } from '@/lib/supabase';

/** `big`: a large clock card for the home screen; otherwise a small badge for the top bar. */
export default function LiveClock({ big = false }: { big?: boolean }) {
  const lang = useLang();
  const now = useNow(1000);
  const [version] = useChangeVersion('company_settings');
  const [zone, setZone] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchSettings().then((s) => {
      if (active) setZone(s?.timezone ?? null);
    });
    return () => {
      active = false;
    };
  }, [version]);

  if (!zone) return null;
  const locale = lang === 'es' ? 'es-AR' : 'en-US';
  let time: string;
  let day: string;
  try {
    time = new Date(now).toLocaleTimeString(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' });
    day = new Date(now).toLocaleDateString(locale, { timeZone: zone, month: 'short', day: 'numeric' });
  } catch {
    return null; // unknown time zone name
  }
  const city = zone.split('/').pop()!.replace(/_/g, ' ');

  if (big) {
    const longDay = new Date(now).toLocaleDateString(locale, { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    return (
      <div className="rounded-xl border border-gray-200 bg-white px-6 py-4 text-center shadow-sm" title={zone}>
        <div className="text-4xl font-semibold tracking-tight tabular-nums">{time}</div>
        <div className="mt-1 text-sm capitalize text-gray-600">{longDay}</div>
        <div className="mt-0.5 flex items-center justify-center gap-1 text-xs text-gray-400">
          <Clock size={12} /> {city}
        </div>
      </div>
    );
  }

  return (
    // Phones show the big clock on the home screen instead (no room in the top bar).
    <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-md bg-gray-50 px-2.5 py-1 text-sm md:flex" title={zone}>
      <Clock size={15} className="text-gray-400" />
      <span className="font-semibold tabular-nums">{time}</span>
      <span className="text-gray-500">{day}</span>
      <span className="hidden text-gray-500 sm:inline">· {city}</span>
    </div>
  );
}

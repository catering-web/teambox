'use client';

/** Keeps the location going for my open shift, whichever screen is open. */
import { useEffect } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import { trackShift } from '@/lib/shift-tracker';
import { supabase } from '@/lib/supabase';

export default function ShiftTracker({ userId }: { userId: string }) {
  const [version] = useChangeVersion('time_entries');

  useEffect(() => {
    let active = true;
    supabase
      .from('time_entries')
      .select('id')
      .eq('user_id', userId)
      .is('clock_out_at', null)
      .maybeSingle()
      .then(({ data, error }) => {
        if (active && !error) trackShift(data?.id ?? null);
      });
    return () => {
      active = false;
    };
  }, [userId, version]);

  // Signed out or switched account: stop.
  useEffect(() => () => trackShift(null), [userId]);

  return null;
}

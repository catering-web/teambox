'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { supabase } from './supabase';

/**
 * Calls `onChange` (debounced) whenever rows change in any of the given tables.
 * `tables` is a comma-separated list, e.g. "time_entries,profiles".
 * The database only sends changes the signed-in user is allowed to see.
 */
export function useTableChanges(tables: string, onChange: () => void, filter?: string) {
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => callback.current(), 400);
    };
    const channel = supabase.channel(`changes:${tables}:${filter ?? ''}:${Math.random().toString(36).slice(2)}`);
    for (const table of tables.split(',')) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, fire);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [tables, filter]);
}

/** The current time, refreshed every `everyMs` (for "overdue" / "x minutes ago" labels). */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** A counter that goes up whenever the given tables change — use it as an effect dependency to re-fetch. */
export function useChangeVersion(tables: string): [number, () => void] {
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  useTableChanges(tables, bump);
  return [version, bump];
}

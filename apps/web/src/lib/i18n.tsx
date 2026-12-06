'use client';

/**
 * English / Spanish for everything employees see.
 *
 *   const t = useT();
 *   t('Clock in')                       -> "Fichar entrada" in Spanish
 *   t('Due {time}', { time: '8:00' })   -> placeholders in {braces}
 *
 * The English text is the key; Spanish lives in ./i18n-es.ts. Text without a
 * translation simply shows in English. The choice is saved on this device and
 * starts in Spanish when the phone itself is set to Spanish.
 */
import { useCallback, useSyncExternalStore } from 'react';

import { ES, ES_PREFIXES } from './i18n-es';

export type Lang = 'en' | 'es';
const KEY = 'teambox-lang';
const listeners = new Set<() => void>();
let current: Lang | null = null;

export function getLang(): Lang {
  if (current) return current;
  if (typeof window === 'undefined') return 'en';
  const saved = localStorage.getItem(KEY);
  current = saved === 'es' || saved === 'en' ? saved : navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en';
  document.documentElement.lang = current;
  return current;
}

export function setLang(lang: Lang) {
  current = lang;
  localStorage.setItem(KEY, lang);
  document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, () => 'en');
}

type Vars = Record<string, string | number>;

function fill(text: string, vars?: Vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text;
}

/** Translate outside React (helpers, error messages). */
export function tr(text: string, vars?: Vars): string {
  return translate(getLang(), text, vars);
}

function translate(lang: Lang, text: string, vars?: Vars): string {
  if (lang !== 'es') return fill(text, vars);
  const exact = ES[text];
  if (exact) return fill(exact, vars);
  // Messages that start with a fixed part, e.g. "Please answer: Date of birth".
  for (const [en, es] of ES_PREFIXES) {
    if (text.startsWith(en)) return fill(es + text.slice(en.length), vars);
  }
  return fill(text, vars);
}

export function useT() {
  // Uses React's view of the language, so the first render matches the page sent by the server.
  const lang = useLang();
  return useCallback((text: string, vars?: Vars) => translate(lang, text, vars), [lang]);
}

/** "English | Español" switch. */
export function LanguageSwitch({ className = '' }: { className?: string }) {
  const lang = useLang();
  const btn = (l: Lang, label: string) => (
    <button
      type="button"
      onClick={() => setLang(l)}
      aria-pressed={lang === l}
      className={`rounded px-2.5 py-1 text-xs font-medium ${lang === l ? 'bg-gray-900 text-white' : 'text-gray-500 hover:text-gray-900'}`}
    >
      {label}
    </button>
  );
  return (
    <div className={`inline-flex rounded-md bg-gray-100 p-0.5 ${className}`} role="group" aria-label="Language / Idioma">
      {btn('en', 'English')}
      {btn('es', 'Español')}
    </div>
  );
}

'use client';

/**
 * Public page (…/get-app) for installing TeamBox on a phone.
 * Android: download the app file. iPhone: add the website to the home screen.
 */
import { Box, Download, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';

import { LanguageSwitch, useT } from '@/lib/i18n';

type Platform = 'android' | 'iphone' | 'other';

export const APP_VERSION = '1.2';

/** Turns **words** into bold text (so translations can keep emphasis). */
function rich(text: string) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

export default function GetApp() {
  const t = useT();
  const [platform, setPlatform] = useState<Platform>('other');

  useEffect(() => {
    const timer = setTimeout(() => {
      const ua = navigator.userAgent;
      setPlatform(/android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'iphone' : 'other');
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="flex flex-1 justify-center bg-white px-5 py-10 md:bg-transparent">
      <main className="flex w-full max-w-md flex-col gap-6">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gray-900 text-white">
            <Box size={24} />
          </span>
          <div className="flex-1">
            <h1 className="text-xl font-semibold tracking-tight">{t('Get TeamBox')}</h1>
            <p className="text-sm text-gray-500">{t('Clock in, schedules, tasks and team chat on your phone.')}</p>
          </div>
        </div>
        <LanguageSwitch className="self-start" />

        {platform !== 'iphone' && (
          <section
            className={`flex flex-col gap-4 rounded-xl border bg-white p-5 shadow-sm ${platform === 'android' ? 'border-gray-900' : 'border-gray-200'}`}
          >
            <div className="flex items-center gap-2">
              <Smartphone size={18} />
              <h2 className="font-semibold">Android</h2>
              <span className="ml-auto text-xs text-gray-400">{t('Version {version}', { version: APP_VERSION })}</span>
            </div>
            <a
              href="/files/TeamBox.apk"
              download="TeamBox.apk"
              className="flex items-center justify-center gap-2 rounded-md bg-gray-900 px-4 py-3 text-sm font-medium text-white hover:bg-gray-800"
            >
              <Download size={16} /> {t('Download the app')}
            </a>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-gray-700">
              <li>{rich(t('Tap **Download the app**, then open the downloaded file (TeamBox.apk).'))}</li>
              <li>
                {rich(
                  t('If your phone asks, allow your browser to **install unknown apps** (Settings → this browser → Allow), then go back and tap **Install**.'),
                )}
              </li>
              <li>{rich(t('Open **TeamBox** and sign in, or create your account with your company’s link.'))}</li>
              <li>
                {rich(t('When asked, allow **location**, **camera** and **notifications**. Location is only used while you’re clocked in.'))}
              </li>
            </ol>
            <p className="text-xs text-gray-500">
              {t('The app keeps your location updated even with the phone locked, so you won’t be clocked out by mistake.')}
            </p>
          </section>
        )}

        {platform !== 'android' && (
          <section
            className={`flex flex-col gap-4 rounded-xl border bg-white p-5 shadow-sm ${platform === 'iphone' ? 'border-gray-900' : 'border-gray-200'}`}
          >
            <div className="flex items-center gap-2">
              <Smartphone size={18} />
              <h2 className="font-semibold">iPhone</h2>
            </div>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-gray-700">
              <li>{rich(t('Open this page in **Safari**.'))}</li>
              <li>{rich(t('Tap the **Share** button at the bottom.'))}</li>
              <li>{rich(t('Choose **Add to Home Screen**, then **Add**.'))}</li>
              <li>{rich(t('Open **TeamBox** from your home screen and sign in.'))}</li>
            </ol>
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {rich(t('For **managers**. Employees clock in with the phone app; an iPhone version is coming. Until then, iPhone employees should ask their manager.'))}
            </p>
          </section>
        )}

        {platform === 'android' && (
          <button className="text-sm text-gray-500 hover:text-gray-900" onClick={() => setPlatform('iphone')}>
            {t('Have an iPhone? Show the steps')}
          </button>
        )}
        {platform === 'iphone' && (
          <button className="text-sm text-gray-500 hover:text-gray-900" onClick={() => setPlatform('android')}>
            {t('Have an Android phone? Show the steps')}
          </button>
        )}

        <Link href="/" className="text-center text-sm text-gray-500 hover:text-gray-900">
          {t('Or continue in the browser →')}
        </Link>
      </main>
    </div>
  );
}

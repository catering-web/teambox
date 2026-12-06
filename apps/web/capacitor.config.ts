import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Phone app (Android now, iPhone later).
 *
 * The app opens the live website, so every website update reaches the app
 * instantly with no new app version. The app adds what a browser can't do:
 * location tracking while the phone is locked (see src/lib/tracking.ts).
 */
const config: CapacitorConfig = {
  appId: 'com.teamclock.app',
  appName: 'TeamBox',
  webDir: 'out',
  // Lets the website tell it is inside the app (see isPhoneApp in src/lib/tracking.ts).
  appendUserAgent: 'TeamBoxApp',
  server: {
    url: 'https://team-clock-80x.pages.dev',
    androidScheme: 'https',
    // Shown instead of a browser error when the site can't load (no internet).
    // It retries by itself and has a "Try again" button. File: public/offline.html
    errorPath: 'offline.html',
  },
  android: {
    // Keep the website's own look; no gray flash while loading.
    backgroundColor: '#f8f8f9',
  },
};

export default config;

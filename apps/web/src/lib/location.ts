'use client';

import { errorMessage } from './supabase';

/** One accurate location reading from the phone. */
export function getPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('This browser cannot share location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 0,
    });
  });
}

export function locationErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as GeolocationPositionError).code;
    if (code === 1) return 'Location is blocked. Click the location icon in the address bar, choose Allow, then try again.';
    if (code === 2) return 'Your location could not be found. Turn on location services / Wi-Fi and try again.';
    if (code === 3) return 'Finding your location took too long. Try again.';
  }
  return errorMessage(err);
}

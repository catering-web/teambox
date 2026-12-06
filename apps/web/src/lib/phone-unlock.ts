'use client';

/**
 * Clock-in check with the phone's own fingerprint / face unlock (Android app 1.2+).
 * If the phone has no fingerprint or face set up, its PIN / pattern is used.
 * After it passes, the server is told, and allows clocking in/out for 5 minutes.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

import { FaceIdError } from './faceid';
import { tr } from './i18n';
import { supabase } from './supabase';

type BiometricPlugin = {
  isAvailable(o?: { useFallback?: boolean }): Promise<{ isAvailable: boolean; deviceIsSecure?: boolean; errorCode?: number }>;
  verifyIdentity(o: {
    reason?: string;
    title?: string;
    subtitle?: string;
    negativeButtonText?: string;
    maxAttempts?: number;
    allowedBiometryTypes?: number[];
  }): Promise<void>;
};

// BiometryType.DEVICE_CREDENTIAL in the plugin (PIN / pattern / password).
const DEVICE_CREDENTIAL = 7;

let plugin: BiometricPlugin | null = null;
const getPlugin = () => (plugin ??= registerPlugin<BiometricPlugin>('NativeBiometric'));

/** True when this copy of the app can do the phone's own check (app 1.2+). */
export function phoneUnlockSupported() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeBiometric');
}

export async function confirmPhoneUnlock(): Promise<void> {
  if (!phoneUnlockSupported()) {
    throw new FaceIdError(tr('Update the TeamBox app to clock in with your fingerprint. Open the app download page and install the newest version.'));
  }
  const geo = getPlugin();
  const bio = await geo.isAvailable({ useFallback: false }).catch(() => ({ isAvailable: false }));
  const pin = bio.isAvailable ? null : await geo.isAvailable({ useFallback: true }).catch(() => ({ isAvailable: false }));
  if (!bio.isAvailable && !pin?.isAvailable) {
    throw new FaceIdError(
      tr('This phone has no fingerprint, face unlock or screen lock set up. Set one up in the phone settings, or ask a manager to excuse you.'),
    );
  }
  try {
    await geo.verifyIdentity({
      title: tr('Confirm it’s you'),
      subtitle: tr('To clock in or out'),
      negativeButtonText: tr('Cancel'),
      maxAttempts: 5,
      ...(bio.isAvailable ? {} : { allowedBiometryTypes: [DEVICE_CREDENTIAL] }),
    });
  } catch (e) {
    const msg = (e as { message?: string }).message ?? '';
    throw new FaceIdError(tr('Fingerprint check didn’t finish. Tap the button and try again.') + (msg ? ` (${msg})` : ''));
  }
  const { error } = await supabase.rpc('confirm_phone_unlock');
  if (error) throw error;
}

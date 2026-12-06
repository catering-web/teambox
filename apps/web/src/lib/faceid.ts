'use client';

/**
 * Face ID / fingerprint check right before clocking in or out.
 * Uses the phone's passkey; the server then sees a fresh passkey sign-in
 * (less than 5 minutes old) on the login token and allows the clock action.
 *
 * iPhones only allow Face ID and the camera directly after a tap, so each of
 * these must be started from its own button press.
 */
import { supabase } from './supabase';

export const PASSKEY_KEY = 'teamclock-passkey';

export function passkeysSupported() {
  return typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;
}

type AnyError = { name?: string; message: string; code?: string; cause?: unknown };
const causeOf = (e: AnyError) => (e.cause && typeof e.cause === 'object' ? (e.cause as { name?: string; message?: string }) : undefined);

/** The person closed the Face ID sheet (or the phone refused it). */
export function isCancel(error: AnyError) {
  return (
    error.name === 'NotAllowedError' ||
    causeOf(error)?.name === 'NotAllowedError' ||
    error.code === 'ERROR_CEREMONY_ABORTED'
  );
}

/** Short technical detail so problems can be diagnosed from a screenshot. */
export function errorDetail(error: AnyError) {
  const cause = causeOf(error);
  return [cause?.name ?? error.name, error.code, cause?.message ?? error.message].filter(Boolean).join(' · ');
}

export class FaceIdError extends Error {
  constructor(
    message: string,
    public needsSetup = false,
  ) {
    super(message);
  }
}

/** Resolves when the person passed Face ID; throws a FaceIdError otherwise. */
export async function confirmFaceId(userId: string): Promise<void> {
  if (!passkeysSupported()) {
    throw new FaceIdError(
      'This phone or browser can’t do Face ID / fingerprint. Ask a manager to excuse you in the Employees tab.',
    );
  }

  const { data, error } = await supabase.auth.signInWithPasskey();
  if (error) {
    const e = error as AnyError;
    if (e.code === 'webauthn_credential_not_found') {
      throw new FaceIdError('Face ID isn’t set up for you on this phone yet.', true);
    }
    if (isCancel(e)) {
      throw new FaceIdError(
        `Face ID didn’t finish. Tap the button and try again. If it keeps happening, tap “Set up Face ID on this phone”. (${errorDetail(e)})`,
        true,
      );
    }
    throw new FaceIdError(`Face ID check failed: ${errorDetail(e)}`);
  }

  if (data?.user?.id !== userId) {
    // Someone else's passkey was used on this phone — never clock in as them.
    await supabase.auth.signOut({ scope: 'local' });
    throw new FaceIdError('That Face ID belongs to a different account. You have been signed out; sign in again.');
  }
  localStorage.setItem(PASSKEY_KEY, 'done');
}

/** Creates a passkey for the signed-in person on this phone. Call from a button tap. */
export async function setUpFaceId(): Promise<void> {
  const { error } = await supabase.auth.registerPasskey();
  if (error) {
    const e = error as AnyError;
    if (e.code !== 'webauthn_credential_exists') {
      throw new FaceIdError(isCancel(e) ? `Face ID setup didn’t finish. (${errorDetail(e)})` : `Face ID setup failed: ${errorDetail(e)}`);
    }
  }
  localStorage.setItem(PASSKEY_KEY, 'done');
}

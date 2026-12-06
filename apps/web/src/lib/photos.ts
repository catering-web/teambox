'use client';

import { supabase } from './supabase';

const BUCKET = 'shift-photos';

/** Shrinks a camera photo to at most 1024 px and re-encodes it as JPEG (~100–200 KB). */
async function compress(file: File, maxSize = 1024): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process the photo'))), 'image/jpeg', 0.8),
  );
}

/**
 * Uploads a photo into the signed-in user's private folder and returns its storage path.
 * kind: 'clock-in' | 'clock-out' | 'task'
 */
export async function uploadPhoto(userId: string, kind: string, file: File): Promise<string> {
  const blob = await compress(file);
  const path = `${userId}/${kind}/${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return path;
}

/** Temporary (1 hour) viewing links for private photos. */
export async function photoUrls(paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => !!p))];
  if (unique.length === 0) return new Map();
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(unique, 3600);
  return new Map(
    (data ?? []).filter((d) => d.signedUrl && d.path).map((d): [string, string] => [d.path as string, d.signedUrl as string]),
  );
}

/** Opens the phone camera (front camera for selfies) and resolves with the photo, or null if cancelled. */
export function takePhoto(facing: 'user' | 'environment'): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', facing);
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

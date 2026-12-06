/**
 * Background location tracking — runs ONLY while the employee is clocked in.
 *
 * This file must be imported once at app start-up (see src/app/_layout.tsx)
 * so the background task is defined before the OS wakes the app.
 *
 * Note: background tracking needs a "development build" or a real build.
 * It does not run inside the Expo Go app.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Linking, Platform } from 'react-native';

import { supabase } from './supabase';

export const LOCATION_TASK = 'shift-location-tracking';
const QUEUE_KEY = 'pending-location-points';
const MAX_QUEUED_POINTS = 2000;

type Point = { lat: number; lng: number; accuracy: number | null; recorded_at: string };

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
  LOCATION_TASK,
  async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const points: Point[] = data.locations.map((l) => ({
      lat: l.coords.latitude,
      lng: l.coords.longitude,
      accuracy: l.coords.accuracy ?? null,
      recorded_at: new Date(l.timestamp).toISOString(),
    }));
    await uploadPoints(points);
  },
);

/** Sends points to the server; keeps them on the phone if there's no signal. */
export async function uploadPoints(newPoints: Point[] = []): Promise<void> {
  const queued: Point[] = JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) ?? '[]');
  const all = [...queued, ...newPoints].slice(-MAX_QUEUED_POINTS);
  if (all.length === 0) return;

  const { error } = await supabase.rpc('record_locations', { p_points: all });
  if (error) {
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(all));
  } else {
    await AsyncStorage.removeItem(QUEUE_KEY);
  }
}

export type PermissionResult = 'background' | 'foreground-only' | 'denied';

/** Asks for location permission, explaining background access where needed. */
export async function requestLocationPermissions(): Promise<PermissionResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'denied';

  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'background' : 'foreground-only';
}

export function openAppSettings() {
  if (Platform.OS === 'ios') {
    Linking.openURL('app-settings:');
  } else {
    Linking.openSettings();
  }
}

export async function getCurrentPosition() {
  return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
}

/** Starts background tracking for the current shift. Returns false if it couldn't. */
export async function startShiftTracking(): Promise<boolean> {
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') return false;
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) return true;

    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.Balanced, // good battery/accuracy balance
      distanceInterval: 50, // meters moved before a new point
      timeInterval: 5 * 60 * 1000, // Android: at most every 5 minutes when still
      deferredUpdatesInterval: 5 * 60 * 1000, // batch uploads to save battery
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true, // iOS blue pill: employee can see tracking is on
      foregroundService: {
        notificationTitle: 'You are clocked in',
        notificationBody: 'Your location is shared with your manager until you clock out.',
      },
    });
    return true;
  } catch {
    // Most often: running inside Expo Go, which can't do background tracking.
    return false;
  }
}

export async function stopShiftTracking(): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    }
  } catch {
    // Nothing was running.
  }
  await uploadPoints().catch(() => {});
}

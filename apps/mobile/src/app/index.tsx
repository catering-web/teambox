import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/lib/auth';
import { errorMessage, supabase, type Profile, type TimeEntry } from '@/lib/supabase';
import {
  getCurrentPosition,
  openAppSettings,
  requestLocationPermissions,
  startShiftTracking,
  stopShiftTracking,
  uploadPoints,
} from '@/lib/tracking';

type OpenShift = TimeEntry & { job_sites: { name: string } | null };

function formatDuration(fromIso: string, now: number) {
  const mins = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 60000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

export default function HomeScreen() {
  const { session } = useAuth();
  const userId = session?.user.id;

  const [profile, setProfile] = useState<Profile | null>(null);
  const [shift, setShift] = useState<OpenShift | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [trackingWarning, setTrackingWarning] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    if (!userId) return;
    const [p, s] = await Promise.all([
      supabase.from('profiles').select('id, full_name, role, active').eq('id', userId).single(),
      supabase
        .from('time_entries')
        .select('id, user_id, job_site_id, clock_in_at, clock_out_at, job_sites(name)')
        .eq('user_id', userId)
        .is('clock_out_at', null)
        .maybeSingle(),
    ]);
    if (p.data) setProfile(p.data as Profile);
    setShift((s.data as OpenShift | null) ?? null);
    setLoading(false);

    // If the app was restarted mid-shift, make sure tracking is running again.
    if (s.data) {
      const ok = await startShiftTracking();
      setTrackingWarning(ok ? null : trackingOffMessage);
      uploadPoints().catch(() => {});
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  // Tick the shift timer once a minute.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  async function clockIn() {
    setBusy(true);
    try {
      const permission = await requestLocationPermissions();
      if (permission === 'denied') {
        Alert.alert(
          'Location needed',
          'Team Clock needs your location to confirm you are at a job site.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: openAppSettings },
          ],
        );
        return;
      }

      const pos = await getCurrentPosition();
      const { error } = await supabase.rpc('clock_in', {
        p_lat: pos.coords.latitude,
        p_lng: pos.coords.longitude,
        p_accuracy_m: pos.coords.accuracy ?? null,
      });
      if (error) throw error;

      const tracking = await startShiftTracking();
      setTrackingWarning(tracking ? null : trackingOffMessage);
      await load();
    } catch (err) {
      Alert.alert('Could not clock in', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function clockOut() {
    setBusy(true);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      try {
        const pos = await getCurrentPosition();
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } catch {
        // Clocking out still works without a location.
      }
      await stopShiftTracking();
      const { error } = await supabase.rpc('clock_out', { p_lat: lat, p_lng: lng });
      if (error) throw error;
      setTrackingWarning(null);
      await load();
    } catch (err) {
      Alert.alert('Could not clock out', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (shift) {
      Alert.alert('Still clocked in', 'Clock out before signing out.');
      return;
    }
    await supabase.auth.signOut();
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const firstName = profile?.full_name?.split(' ')[0] || 'there';

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
      >
        <Text style={styles.hello}>Hi {firstName}</Text>

        {profile && !profile.active ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Waiting for approval</Text>
            <Text style={styles.cardBody}>
              Your manager needs to approve your account before you can clock in. Pull down to
              refresh.
            </Text>
          </View>
        ) : shift ? (
          <View style={[styles.card, styles.onClock]}>
            <Text style={styles.status}>On the clock</Text>
            <Text style={styles.timer}>{formatDuration(shift.clock_in_at, now)}</Text>
            <Text style={styles.cardBody}>
              {shift.job_sites?.name ?? 'Job site'} · since{' '}
              {new Date(shift.clock_in_at).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </Text>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.status}>Off the clock</Text>
            <Text style={styles.cardBody}>
              Go to your job site and tap Clock In. Your location is only shared while you are
              clocked in.
            </Text>
          </View>
        )}

        {trackingWarning && <Text style={styles.warning}>{trackingWarning}</Text>}

        {profile?.active && (
          <Pressable
            style={[styles.bigButton, shift ? styles.outButton : styles.inButton]}
            onPress={shift ? clockOut : clockIn}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color="#fff" size="large" />
            ) : (
              <Text style={styles.bigButtonText}>{shift ? 'Clock Out' : 'Clock In'}</Text>
            )}
          </Pressable>
        )}

        <Pressable onPress={signOut}>
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const trackingOffMessage =
  'Background location is off, so your manager only sees where you clocked in. ' +
  'To fix it, set location access for Team Clock to "Always" in your phone settings.';

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f6f8fa' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { padding: 24, gap: 20, flexGrow: 1 },
  hello: { fontSize: 28, fontWeight: '700', marginTop: 12 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    gap: 6,
    borderWidth: 1,
    borderColor: '#d0d7de',
  },
  onClock: { borderColor: '#1a7f37', backgroundColor: '#f0fff4' },
  cardTitle: { fontSize: 18, fontWeight: '600' },
  cardBody: { fontSize: 15, color: '#57606a' },
  status: { fontSize: 15, fontWeight: '600', color: '#57606a', textTransform: 'uppercase' },
  timer: { fontSize: 44, fontWeight: '700' },
  warning: {
    backgroundColor: '#fff8c5',
    borderColor: '#d4a72c',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    color: '#633c01',
  },
  bigButton: {
    height: 160,
    borderRadius: 80,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  inButton: { backgroundColor: '#1a7f37' },
  outButton: { backgroundColor: '#cf222e' },
  bigButtonText: { color: '#fff', fontSize: 30, fontWeight: '700' },
  link: { color: '#1f6feb', textAlign: 'center', fontSize: 15, marginTop: 'auto', padding: 12 },
});

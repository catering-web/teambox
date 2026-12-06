(async () => {
  // Reads back what the server received for my open shift: every location point, with time and in/out of fence.
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = { apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn', Authorization: `Bearer ${session.access_token}` };
  const [entry] = await (
    await fetch(`${base}/rest/v1/time_entries?select=id,clock_in_at&user_id=eq.${session.user.id}&clock_out_at=is.null`, { headers })
  ).json();
  if (!entry) return 'No open shift';
  const pings = await (
    await fetch(`${base}/rest/v1/location_pings?select=recorded_at,created_at,lat,inside_site&time_entry_id=eq.${entry.id}&order=recorded_at`, { headers })
  ).json();
  const t = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return {
    shift: entry.id,
    points: pings.map((p) => `${t(p.recorded_at)} lat ${p.lat.toFixed(5)} ${p.inside_site ? 'inside' : 'OUTSIDE'} (received ${t(p.created_at)})`),
  };
})()

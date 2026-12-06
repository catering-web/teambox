(async () => {
  // Reads the exits the server recorded for my open shift.
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = { apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn', Authorization: `Bearer ${session.access_token}` };
  const [entry] = await (
    await fetch(`${base}/rest/v1/time_entries?select=id&user_id=eq.${session.user.id}&clock_out_at=is.null`, { headers })
  ).json();
  if (!entry) return 'No open shift';
  const exits = await (await fetch(`${base}/rest/v1/site_exits?select=left_at,returned_at,max_distance_m&time_entry_id=eq.${entry.id}`, { headers })).json();
  const pings = await (await fetch(`${base}/rest/v1/location_pings?select=id&time_entry_id=eq.${entry.id}`, { headers })).json();
  return { shift: entry.id, points: pings.length, exits };
})()

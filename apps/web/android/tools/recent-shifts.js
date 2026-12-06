(async () => {
  // Recent shifts in the current company: when location points came in, and how each shift ended.
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = { apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn', Authorization: `Bearer ${session.access_token}` };
  const since = new Date(Date.now() - 4 * 86400000).toISOString();
  const entries = await (await fetch(`${base}/rest/v1/time_entries?select=id,user_id,clock_in_at,clock_out_at,clock_out_reason,clock_out_lat,profiles(full_name)&clock_in_at=gte.${since}&order=clock_in_at`, { headers })).json();
  if (!Array.isArray(entries)) return entries;
  const t = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
  const out = [];
  for (const e of entries) {
    const pings = await (await fetch(`${base}/rest/v1/location_pings?select=recorded_at,created_at&time_entry_id=eq.${e.id}&order=recorded_at`, { headers })).json();
    const gaps = [];
    for (let i = 1; i < pings.length; i++) {
      const g = new Date(pings[i].recorded_at) - new Date(pings[i - 1].recorded_at);
      if (g > 5 * 60000) gaps.push(`${t(pings[i - 1].recorded_at)}->${t(pings[i].recorded_at)}`);
    }
    out.push(`${e.profiles?.full_name} | in ${t(e.clock_in_at)} | out ${t(e.clock_out_at)} ${e.clock_out_reason ?? ''} outLoc:${e.clock_out_lat != null} | ${pings.length} pts, first ${t(pings[0]?.recorded_at)}, last ${t(pings.at(-1)?.recorded_at)} | gaps: ${gaps.join(', ')}`);
  }
  return out;
})()

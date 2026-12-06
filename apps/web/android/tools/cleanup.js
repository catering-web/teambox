(async () => {
  // Test cleanup: clock out, delete the test shift (its location points go with it), turn Face ID back on.
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = {
    apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn',
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
  };
  const [open] = await (
    await fetch(`${base}/rest/v1/time_entries?select=id&user_id=eq.${session.user.id}&clock_out_at=is.null`, { headers })
  ).json();
  const shiftId = open?.id;
  const out = await fetch(`${base}/rest/v1/rpc/clock_out`, { method: 'POST', headers, body: JSON.stringify({ p_lat: 25.7824509, p_lng: -80.1413105 }) });
  const del = await fetch(`${base}/rest/v1/time_entries?id=eq.${shiftId}`, { method: 'DELETE', headers: { ...headers, Prefer: 'return=representation' } });
  const deleted = await del.json();
  const companies = await (await fetch(`${base}/rest/v1/rpc/my_companies`, { method: 'POST', headers, body: '{}' })).json();
  const company = companies.find((c) => c.is_current);
  const fix = await fetch(`${base}/rest/v1/company_members?company_id=eq.${company.id}&user_id=eq.${session.user.id}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({ face_id_exempt: false }),
  });
  const after = await fix.json();
  return { clockOut: out.status, deletedShifts: deleted.length, faceIdRequiredAgain: after[0]?.face_id_exempt === false };
})()

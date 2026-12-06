(async () => {
  // Undo the test change in Bubbys house: Face ID required again. Then return to the company I was in.
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = {
    apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn',
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
  };
  const rpc = async (fn, body) => fetch(`${base}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const companies = await (await rpc('my_companies', {})).json();
  const current = companies.find((c) => c.is_current);
  const bubbys = companies.find((c) => c.name.startsWith('Bubbys'));
  await rpc('switch_company', { p_company: bubbys.id });
  const fix = await fetch(`${base}/rest/v1/company_members?company_id=eq.${bubbys.id}&user_id=eq.${session.user.id}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({ face_id_exempt: false }),
  });
  const row = (await fix.json())[0];
  await rpc('switch_company', { p_company: current.id });
  return { bubbysFaceIdRequired: row?.face_id_exempt === false, backTo: current.name };
})()

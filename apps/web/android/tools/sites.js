(async () => {
  // Read the current company's job sites the same way the app does (signed-in session in this page).
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const apikey = 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn';
  const r = await fetch(`${base}/rest/v1/job_sites?select=name,lat,lng,radius_m,active`, {
    headers: { apikey, Authorization: `Bearer ${session.access_token}` },
  });
  const me = await fetch(`${base}/rest/v1/rpc/my_companies`, {
    method: 'POST',
    headers: { apikey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const companies = (await me.json()).map((c) => ({ name: c.name, current: c.is_current, faceIdExempt: c.face_id_exempt, selfieExempt: c.selfie_exempt }));
  return { sites: await r.json(), companies, hasPasskeyApi: !!window.PublicKeyCredential, native: !!window.Capacitor?.isNativePlatform?.() };
})()

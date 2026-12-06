(async () => {
  // Test helper: temporarily excuse my Face ID in the current company, open My clock, press Clock in.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
  const session = JSON.parse(localStorage.getItem(key));
  const base = 'https://heriuvavbcrkxazzmzpl.supabase.co';
  const headers = {
    apikey: 'sb_publishable_goGyih29qdFhyr0r00u7sw_SICHJIIn',
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
  };
  const companies = await (await fetch(`${base}/rest/v1/rpc/my_companies`, { method: 'POST', headers, body: '{}' })).json();
  const company = companies.find((c) => c.is_current);
  const patch = await fetch(`${base}/rest/v1/company_members?company_id=eq.${company.id}&user_id=eq.${session.user.id}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({ face_id_exempt: true }),
  });
  await wait(4000); // the app reloads my settings live
  const nav = [...document.querySelectorAll('nav button')].find((b) => b.innerText.includes('My clock'));
  nav?.click();
  await wait(4000);
  const btn = [...document.querySelectorAll('main button')].find((b) => /clock in/i.test(b.innerText));
  btn?.click();
  await wait(20000);
  return { company: company.name, patched: patch.status, clicked: !!btn, screen: document.querySelector('main')?.innerText.slice(0, 400) };
})()

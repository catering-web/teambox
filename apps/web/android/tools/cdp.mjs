// Runs JavaScript inside the app's web page on the emulator (debug builds only) and prints the result.
// Usage: node tools/cdp.mjs <file-with-js-expression>
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const adb = `${process.env.LOCALAPPDATA}\\Android\\Sdk\\platform-tools\\adb.exe`;
// The app's current process id, so we attach to its page (not a stale one from an earlier run).
const pid = execFileSync(adb, ['shell', 'pidof', 'com.teamclock.app']).toString().trim().split(/\s+/)[0];
const sockets = execFileSync(adb, ['shell', 'cat', '/proc/net/unix']).toString();
const name = pid && sockets.includes(`webview_devtools_remote_${pid}`) ? `webview_devtools_remote_${pid}` : null;
if (!name) throw new Error('App web page not found - is the app open?');

try { execFileSync(adb, ['forward', '--remove', 'tcp:9333'], { stdio: 'ignore' }); } catch {}
execFileSync(adb, ['forward', 'tcp:9333', `localabstract:${name}`]);
const pages = await (await fetch('http://127.0.0.1:9333/json')).json();
const page = pages.find((p) => p.type === 'page' && p.url.startsWith('https://team-clock'));
if (!page) throw new Error(`No app page. Pages: ${pages.map((p) => `${p.type} ${p.url}`).join(', ')}`);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
const expression = readFileSync(process.argv[2], 'utf8');
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
const msg = await new Promise((r) => ws.addEventListener('message', (e) => r(JSON.parse(e.data))));
console.log('RESULT:', JSON.stringify(msg.result?.result?.value ?? msg.result?.exceptionDetails?.exception?.description ?? msg));
ws.close();

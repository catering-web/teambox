// Lists every text passed to t()/tl()/tr() (plus menu labels) and which ones lack a Spanish translation.
// Run: node scripts/i18n-keys.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const keys = new Set();
function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(f)) {
      const s = readFileSync(p, 'utf8');
      for (const m of s.matchAll(/\b(?:t|tl|tr)\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
    }
  }
}
walk('src');
const dash = readFileSync('src/components/Dashboard.tsx', 'utf8');
for (const m of dash.matchAll(/(?:label|description|group): '([^']+)'/g)) keys.add(m[1]);

const { ES } = await import(new URL('../src/lib/i18n-es.ts', import.meta.url));
const missing = [...keys].filter((k) => !(k in ES)).sort();
console.log(`${keys.size} texts, ${missing.length} without Spanish:`);
console.log(missing.join('\n'));

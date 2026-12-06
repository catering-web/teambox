// Applies exact text swaps to a file: node scripts/swap.mjs <file> <swaps.json>
// swaps.json = [["from", "to"], ...]. Every "from" must appear; misses are reported and nothing is written.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, swapsFile] = process.argv.slice(2);
let text = readFileSync(file, 'utf8');
const swaps = JSON.parse(readFileSync(swapsFile, 'utf8'));
const missing = [];
for (const [from, to] of swaps) {
  if (!text.includes(from)) missing.push(from);
  else text = text.split(from).join(to);
}
if (missing.length) {
  console.error(`NOT FOUND in ${file}:\n` + missing.map((m) => `  ${JSON.stringify(m)}`).join('\n'));
  process.exit(1);
}
writeFileSync(file, text);
console.log(`OK ${file}: ${swaps.length} swaps`);

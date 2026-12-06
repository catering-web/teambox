// Generates every app icon from one design: a white box mark on a dark tile.
// Run: node scripts/make-icons.mjs   (re-run after changing the design)
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const DARK = '#111827';
// Lucide "box" icon, drawn on a 24×24 grid.
const MARK = `
  <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>
  <path d="m3.3 7 8.7 5 8.7-5"/>
  <path d="M12 22V12"/>`;

/** Square icon. `scale` = how much of the tile the mark fills; `radius` = corner rounding (0 for iOS, which rounds itself). */
function svg({ size, scale = 0.56, radius = 0, background = DARK }) {
  const mark = size * scale;
  const offset = (size - mark) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${background ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${background}"/>` : ''}
    <g transform="translate(${offset} ${offset}) scale(${mark / 24})" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${MARK}</g>
  </svg>`;
}

const png = (file, opts) => sharp(Buffer.from(svg(opts))).png().toFile(file);

mkdirSync('public/icons', { recursive: true });
await Promise.all([
  png('public/icons/apple-touch-icon.png', { size: 180 }), // iPhone "Add to Home Screen"
  png('public/icons/icon-192.png', { size: 192, radius: 40 }),
  png('public/icons/icon-512.png', { size: 512, radius: 108 }),
  png('public/icons/icon-maskable-512.png', { size: 512, scale: 0.44 }), // Android crops these to circles/squircles
  png('public/icons/favicon-32.png', { size: 32, radius: 7, scale: 0.62 }),
]);
writeFileSync('public/icons/icon.svg', svg({ size: 512, radius: 108 }));

// Android app launcher icons (legacy + adaptive foreground).
const res = 'android/app/src/main/res';
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, d] of Object.entries(densities)) {
  const dir = `${res}/mipmap-${name}`;
  mkdirSync(dir, { recursive: true });
  await png(`${dir}/ic_launcher.png`, { size: 48 * d, radius: 10 * d });
  await png(`${dir}/ic_launcher_round.png`, { size: 48 * d, radius: 24 * d });
  // Adaptive icon foreground: 108dp canvas, mark inside the 66dp safe zone, transparent background.
  await png(`${dir}/ic_launcher_foreground.png`, { size: 108 * d, scale: 0.4, background: null });
}
writeFileSync(
  `${res}/values/ic_launcher_background.xml`,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${DARK}</color>\n</resources>\n`,
);
console.log('ICONS-DONE');

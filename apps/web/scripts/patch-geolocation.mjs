// Puts TeamBox's changed copy of the location add-on's Android code in place
// (adds battery-saving power modes: interval, GPS vs Wi-Fi/cell, setPowerMode).
// Runs after every npm install. Made for @capacitor-community/background-geolocation 1.3.2.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const pkg = 'node_modules/@capacitor-community/background-geolocation';
if (!existsSync(pkg)) process.exit(0);
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (version !== '1.3.2') {
  console.warn(`patch-geolocation: add-on is ${version}, patch was made for 1.3.2. Check patches/background-geolocation.`);
  process.exit(0);
}
const dest = join(pkg, 'android/src/main/java/com/equimaps/capacitor_background_geolocation');
for (const f of ['BackgroundGeolocation.java', 'BackgroundGeolocationService.java']) {
  copyFileSync(join('patches/background-geolocation', f), join(dest, f));
}
console.log('patch-geolocation: power modes added to the location add-on');

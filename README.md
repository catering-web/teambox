# TeamBox — HR platform with geofencing

| Folder | What it is |
|---|---|
| `apps/mobile` | Employee phone app (Expo / React Native): sign in, Clock In / Clock Out, background location while on shift |
| `apps/web` | Manager dashboard (Next.js): live map, timesheets + CSV export, job sites (geofences), employee approval |
| `supabase/migrations` | Database: tables, geofence checks, security rules |

## How it works

- **Job sites** are circles on a map (center + radius). Managers draw them in the dashboard.
- **Clock in** only works when the phone is inside a job site's circle. The check runs on the
  server, so it can't be faked by editing the app.
- **While clocked in**, the phone sends its location in the background (every ~5 minutes or 50 m
  of movement). The dashboard flags anyone who leaves their site or stops reporting.
- **Off the clock, nothing is tracked.** Tracking starts at clock-in and stops at clock-out.
- **New employees** create an account in the app and wait for a manager to approve them.
  The very first account ever created becomes the admin.

---

## First-time setup

### 1. Create the Supabase project
1. Go to supabase.com → **New project**. Pick the region closest to you and save the database
   password somewhere safe (a password manager).
2. When it's ready, open **SQL Editor → New query**, paste the whole of
   `supabase/migrations/20261125000000_init.sql`, and click **Run**.
3. Open **Project Settings → API Keys** and copy the **Project URL** and the **publishable key**.
   Do **not** use the secret / service_role key anywhere in these apps.

### 2. Connect the apps
Copy each example file to `.env.local` and paste in the two values:

- `apps/web/.env.example` → `apps/web/.env.local`
- `apps/mobile/.env.example` → `apps/mobile/.env.local`

### 3. Run the manager dashboard
```powershell
cd apps/web
npm run dev
```
Open http://localhost:3000, click **Create an account**. This first account becomes the admin.
(If Supabase asks you to confirm your email, click the link in the email first.)

Then go to **Job sites** and add your locations.

### 4. Run the phone app
```powershell
cd apps/mobile
npx expo start
```
Scan the QR code with the **Expo Go** app on your phone. Create an employee account, approve it in
the dashboard's **Employees** tab, then go to a job site and tap **Clock In**.

> **Expo Go limitation:** clock in/out and the geofence check work in Expo Go, but
> **background tracking does not**. To test background tracking, make a development build:
> `npx eas-cli@latest build --profile development --platform android` (free Expo account needed).

---

## Things to know

- **Email confirmation:** Supabase requires new users to confirm their email by default. For a
  private company app you can turn this off under **Authentication → Sign In / Providers → Email**.
- **Maps** use OpenStreetMap: free, no API key. Fine for one company's dashboard.
- **Backups:** the free Supabase plan has no automatic backups. Set up the scheduled backup
  (next step on the to-do list) before relying on this for payroll.
- **Legal:** tell employees in writing that location is recorded while clocked in (required in
  New York and some other states) and keep their acknowledgment.

## Checks
```powershell
cd apps/web;    npx tsc --noEmit; npm run lint; npm run build
cd apps/mobile; npx tsc --noEmit; npx expo-doctor
```

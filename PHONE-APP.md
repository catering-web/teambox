# TeamBox phone app

The phone app is the website inside a real app, plus things a browser can't do:

| | Website on a phone | Phone app |
|---|---|---|
| Clock in/out, selfies, tasks, chat | Yes | Yes |
| Location while the phone is **locked** or the app is in the background | No (page must stay open) | **Yes** (a small "Clocked in" notification shows while tracking) |
| Updates | Instant | Instant too: the app loads the live website, so you never need to re-install for changes |

The app project is in `apps/web/android`. Its settings are in `apps/web/capacitor.config.ts`.

---

## Android: build and install (about 30 minutes the first time)

### 1. Install Android Studio (one time)

1. Download it from **https://developer.android.com/studio** and run the installer. Keep the default options.
2. Open Android Studio and follow the **Setup Wizard** with the **Standard** settings. It downloads the Android SDK, which takes about 10 minutes.
3. The wizard asks you to **accept Google's license agreements**. You need to accept them yourself.

### 2. Open the app project

Run this in a terminal in the project folder:

```powershell
cd "C:\Users\LEC Catering\Documents\HR project\apps\web"; npx cap open android
```

Android Studio opens the project. The first time, it spends a few minutes on "Gradle sync" at the bottom of the window. Wait until that finishes.

### 3. Put it on your Android phone

1. On the phone, turn on **Developer options**: Settings → About phone → tap **Build number** 7 times.
2. Then go to Settings → System → Developer options and turn on **USB debugging**.
3. Plug the phone into the computer with a USB cable and tap **Allow** on the phone.
4. In Android Studio, pick your phone at the top, then press the green **▶ Run** button.

The **TeamBox** app installs and opens on the phone.

### 4. Face ID / fingerprint inside the app (done)

The website publishes `/.well-known/assetlinks.json`, which tells Android that the TeamBox app (signed with your key) may use the website's passkeys. Google has confirmed the link.

### 5. Give the app to employees (done)

Send people **https://team-clock-80x.pages.dev/get-app**.
- **Android:** they tap **Download the app**, allow "install unknown apps" once, and install. It's free, with no Play Store needed.
- **iPhone:** the page shows how to **Add to Home Screen** from Safari.

The sign-in page, the sidebar ("Get the phone app") and the registration box in **Employees** all link to it.

### Your signing key: back it up

The app is signed with your own key, stored in **`C:\Users\LEC Catering\TeamBox-signing\`** (the key file and its password).
- **Copy this folder somewhere safe**, such as a USB stick or a private cloud folder.
- Android only installs updates signed with the **same key**. If the key is lost, every employee has to uninstall and reinstall the app.
- Never send it to anyone or put it on the website.

### Releasing an update

Most changes don't need a new app: the app shows the live website, so website updates reach everyone instantly. You only need a new app version when the **app itself** changes, such as permissions, the icon or native features:
1. In `android/app/build.gradle`, raise `versionCode` by 1 and update `versionName` (for example `1.1`). Also update `APP_VERSION` in `src/components/GetApp.tsx`.
2. From `apps/web`, run `.\android\build-release.ps1`. It builds the signed app into `public/files/TeamBox.apk`.
3. Build and upload the website as usual. The new app is then on the download page, and people install it over the old one.

**Google Play (optional, later):** a one-time $25 developer account, for automatic updates. Claude can prepare the Play listing when you want it.

---

## iPhone

The iPhone app is built from the same project. It needs:

- An **Apple Developer account** ($99 a year).
- A **Mac** to build it, **or** a cloud build service such as Ionic Appflow or Codemagic. These build iPhone apps without a Mac; Codemagic has a free tier.

When you're ready, ask Claude to "set up the iPhone app". It adds the iOS project with the same background location and camera permissions.

---

## How it works (for reference)

- `capacitor.config.ts` → `server.url` points at the live site, so website deploys update the app instantly.
- `src/lib/tracking.ts` → in the app, it uses the native background-location plugin (`@capacitor-community/background-geolocation`). In a browser, it uses the browser's location.
- `android/app/src/main/AndroidManifest.xml` → camera and location permissions.
- `android/app/src/main/java/.../MainActivity.java` → turns on passkeys inside the app.

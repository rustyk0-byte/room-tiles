# Room Tiles app (Android)

The Room Tiles dashboard as an app of its own, built with
[Capacitor](https://capacitorjs.com/). It works with Home Assistant (with
the Room Tiles integration installed) and, on Android, with Google Home.
Not released yet: these are test builds. It needs Android 10 or newer;
Google Home also needs full Android (not Go edition) with Google Play - see
[Supported devices](../docs/SUPPORTED.md#android-phones-and-tablets-room-tiles-app).

The app's page is the dashboard from `frontend/` plus `src/main.ts` (the
phone's side: sign-in storage, the browser tab for Home Assistant's login,
the screen settings). The Android project is in `android/`.

## Build it on GitHub (no tools needed)

1. Fork the repository.
2. In your fork's **Actions** tab, run **App (Android)**.
3. Download `room-tiles-android` from the finished run. It holds
   `app-debug.apk`.

Two optional repository secrets (Settings › Secrets and variables ›
Actions):

- `ANDROID_DEBUG_KEYSTORE` - one test key for every build, so a new build
  installs over the last one. Without it each build has a new key, and
  Android only installs it after the old app is uninstalled. To make one:

  ```sh
  keytool -genkeypair -keystore debug.keystore -alias androiddebugkey \
    -storepass android -keypass android -keyalg RSA -validity 10950 \
    -dname "CN=Android Debug,O=Android,C=US"
  base64 < debug.keystore | tr -d '\n' | gh secret set ANDROID_DEBUG_KEYSTORE --repo <you>/room-tiles
  ```

- `HOME_APIS_SDK_TOKEN` - Google Home in the app (see
  [Google Home](#google-home) below). Without it the app is built without
  Google Home.

## Build it on your computer

You need Node.js 22, Python 3 with Pillow (`pip install pillow`), JDK 21
and the Android SDK. Android Studio brings the SDK; its own Java may be a
newer version, so install JDK 21 too and point `JAVA_HOME` at it.

```sh
# the dashboard and its pictures
(cd frontend && npm install)
python assets/build_web.py custom_components/room_tiles/frontend

# the app's page
cd app
npm install
node ../frontend/build-app.mjs www --entry src/main.ts
npx cap sync android

# the app
cd android
./gradlew assembleDebug
```

The app is `android/app/build/outputs/apk/debug/app-debug.apk`. Or open
`app/android` in Android Studio and press Run.

To include "Try the demo", first make the demo home (it runs the real
integration in Home Assistant's test harness), then add `--demo` to the
page's build:

```sh
pip install -r requirements_test.txt pillow
DEMO_OUT=demo-data python -m pytest -q tools/demo/make_demo.py -p no:cacheprovider
cd app && node ../frontend/build-app.mjs www --entry src/main.ts --demo ../demo-data
```

## Put it on a tablet or phone

Turn on **Developer options › USB debugging** (or **Wireless debugging**)
on the device, then:

```sh
adb install -r app-debug.apk
```

Or copy the APK to the device and open it (Android asks to allow installs
from that app once).

## Several homes

One device can open several homes, Home Assistant and Google homes side by
side: **Settings › Homes** lists them. Tap one to open it, or add another
(another Home Assistant, or another of your Google account's homes). With
two or more, the room list ends with **Other homes**, one tap away. Remove
takes a home off this device only: a Home Assistant is signed out; a Google
home's setup on the device is deleted (a copy in Google Drive stays).

## Google Home

Google Home in the app uses Google's
[Home APIs](https://developers.home.google.com/apis/android/overview). Two
things are needed, both from Google and both free:

**1. Google's SDK, to build.** Google doesn't publish it to a public
repository, and it may not be shared: each developer downloads it.

1. Sign in at
   [Google Home Developers](https://developers.home.google.com/apis/android/sdk)
   and download the Android SDK (a zip).
2. Unpack it into `app/home-apis-sdk/`, so that folder starts with `com/`.
   The Android build finds it there (or wherever `HOME_APIS_SDK` points).

For builds on GitHub, keep it in a **private** repository named
`<you>/room-tiles-home-apis-sdk`:

1. Pack the `com/` folder (the javadoc files can be left out):
   `tar -czf home-apis-sdk-<version>-build.tar.gz com`, and add that file to
   the repository.
2. Make a fine-grained personal access token with access to only that
   repository and **Contents: Read-only**.
3. Save it as the secret `HOME_APIS_SDK_TOKEN` in your fork of room-tiles.

**2. A Google Cloud project, to sign in.** Google lets an app see a home only
when the app is registered:

1. In the [Google Cloud console](https://console.cloud.google.com/), make a
   project.
2. **OAuth consent screen:** External, in Testing. Under Audience, add the
   Google accounts you test with as test users (only they can sign in
   before Google reviews the app).
3. **Credentials › Create credentials › OAuth client ID:** type Android,
   package name `com.roomtiles.app`, and the SHA-1 of the key your builds
   are signed with:

   ```sh
   keytool -list -v -keystore debug.keystore -storepass android | grep SHA1
   ```

   (Android Studio's own test key: `./gradlew signingReport` in
   `app/android`.)

The app needs nothing else: Google recognizes it by its package name and
key. On the device, Google Play services must be up to date, and the
Google account must have a home in the Google Home app.

A Google home's Room Tiles setup (rooms, boards, tile list, lights
buttons) is kept on the device, in a file in the app's private folder.

When many devices are in other rooms at once - what linking a service again
in the Google Home app does (its devices come back as new, all in one room) -
the app lists them before it opens the home, each with the room it's in now
and the room it was in: **Put back** moves the checked ones to their rooms in
Google Home again; **Keep the new rooms** leaves them all. One or two moved
devices are taken as moved on purpose. A copy from **Back up and restore**
keeps each device's room too: after restoring it, the list shows every device
that's in another room than in the copy (a room deleted and made again with
the same name counts as the same room).

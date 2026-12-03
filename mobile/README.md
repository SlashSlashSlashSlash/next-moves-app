# Next Moves for Android

A thin Android app (WebView) that connects to a running Next Moves server. The Rust/C ML core is
Windows-only, so it keeps running on your PC; the phone is the window into it.

## Use it

1. On the PC, build once (`npm run build`), then start the server so other devices can reach it:
   `npx next start -p 3000 -H 0.0.0.0`
   (Allow Node.js through Windows Firewall for private networks when prompted.)
2. Find the PC's LAN address (`ipconfig`, e.g. `192.168.1.50`).
3. Install `NextMoves-android.apk` from the Releases page (allow "install unknown apps").
4. On first launch enter `http://192.168.1.50:3000`. Back at the root screen offers **Change server**.

## Build locally

Needs JDK 17, the Android SDK, and Gradle 8.9:

    cd mobile/android
    gradle assembleRelease

Output: `app/build/outputs/apk/release/app-release.apk` (signed with the debug key, fine for sideloading).

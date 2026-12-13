# Android APK preview

This branch builds an installable Android debug APK that opens the existing Company Expenses web application inside Capacitor.

## Preview target

The APK currently opens the feature-branch Vercel Preview deployment:

- https://company-expenses-86fgubye2-essi5.vercel.app

It does not point at Production. Do not distribute this APK as the production app.

## Offline behavior

- Invoice draft persistence is provided by the web application's IndexedDB implementation.
- The APK is a native WebView shell around the hosted Next.js application; it is not a self-contained offline copy of the server.
- First launch, login, server APIs, final document creation, and synchronization require connectivity.
- An already loaded/cached application may restore locally saved drafts offline. A clean install or a cold start without a cached web shell is not guaranteed to open the full invoice editor offline.
- Image upload still requires connectivity. The current invoice builder does not provide a complete offline attachment queue.

## Build

GitHub Actions workflow Android APK (Preview) is manual-only and creates a debug-signed APK artifact named company-expenses-android-preview for 14 days.

No Production deployment, D1 migration, Supabase mutation, or merge is part of this workflow.

## Before production release

1. Complete account-switch/logout privacy review for local drafts.
2. Add and test a durable offline application shell and offline attachment queue if required.
3. Replace the preview URL with the approved Production URL.
4. Configure a protected Android release signing key and build a release APK/AAB.
5. Test login, back navigation, offline cold start, draft recovery, sync, and duplicate prevention on physical Android devices.

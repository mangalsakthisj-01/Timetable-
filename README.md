# Private Day — Mangal's mobile + web planner

A mobile-first Progressive Web App (PWA) for planning every day of a month in 24-hour time. It also runs as a normal website on desktop browsers.

## Features

- Month calendar with activity indicators and day selection.
- 24-hour daily timeline, date picker, free-time and planned-time summaries.
- Create, edit, complete and delete time slots.
- Per-activity reminder ON/OFF control.
- Category and priority tags, private notes, overlap warnings and monthly insights.
- Generic browser notifications while the app is open and its reminder checker is running.
- AES-256-GCM encryption using a key derived from your PIN with PBKDF2-SHA256 (310,000 iterations).
- Encrypted local storage using IndexedDB, encrypted backup and restore.
- Installable PWA with cached app shell for offline use after first successful HTTPS load.

## Privacy and offline limits

This is a local-first app. Your plan is encrypted in the browser before being saved to IndexedDB. No planner content is sent to a server. Data is stored separately by each browser/device; this package does not synchronize between devices.

The PIN is not stored in source code or in the database. It is used to derive the encryption key when you unlock the app. If you forget your PIN, your encrypted plan cannot be recovered. Export an encrypted backup and store it safely. A four-digit PIN such as `0112` is weak and can be guessed; use a longer unique PIN if possible.

After the app is loaded online and its service worker has cached the app files, the timetable can be opened and edited offline. The app's reminder checker runs every 15 seconds while the app is open. Android may suspend a web app in the background, so this version does not guarantee reminders after the app is closed. Reliable offline alarms while fully closed require a native Android app with local alarm scheduling.

## Deploy on Android

Follow [`OFFLINE_DEPLOYMENT_GUIDE.md`](OFFLINE_DEPLOYMENT_GUIDE.md) for mobile-only GitHub Pages setup, installation, offline testing, backup, and reminder limitations.

## Important browser storage notes

- Do not clear browser site data unless you have an exported backup.
- Do not use Incognito/Private mode for your real schedule; its storage may disappear.
- A different phone, browser or browser profile starts with a separate empty vault.
- If you clear site storage, only an encrypted backup can restore your plan.
- The public GitHub Pages repository contains app code only; never commit private schedule exports or passwords.

## Technology

Plain HTML, CSS and JavaScript; Web Crypto API; IndexedDB; Service Worker; Web App Manifest. No third-party backend, analytics, login service or external database.

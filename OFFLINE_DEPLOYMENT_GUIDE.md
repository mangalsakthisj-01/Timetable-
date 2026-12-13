# Private Day — Android deployment and offline guide

This is a static Progressive Web App (PWA). Your planner data is encrypted in the browser on this device and saved in IndexedDB. It is not uploaded to GitHub or a remote database.

## What works offline

After the website has loaded once over HTTPS and the service worker has installed, the app shell is cached on the phone. The installed app can then open without internet, and you can view, create, edit, complete, and delete timetable activities. Data remains on the same browser/device profile.

## What does not work reliably offline

The reminder checker runs in the app page while the planner is open. This build does not schedule operating-system alarms. If Android closes or suspends the app, reminder checks may stop. It does not guarantee reminders when the app is fully closed. True closed-app offline alarms require a native Android app using the Android alarm APIs.

## Publish from an Android phone

1. Download `mangal_private_day_planner_pwa.zip` and extract it using your phone's Files app.
2. Open the extracted `mangal_private_planner_pwa` folder. Its contents should include `index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, `icon.svg`, `icon-192.png`, and `icon-512.png`.
3. In Chrome, open https://github.com and sign in or create an account.
4. Tap the `+` menu and choose **New repository**.
5. Name it `private-day-planner`. Choose **Public** if you use GitHub Free; GitHub Pages for GitHub Free requires a public repository. Do not upload planner exports, passwords, PINs, or private timetable data.
6. Create the repository. On its Code page, choose **Add file → Upload files**. If the phone layout hides this, use Chrome's menu and enable **Desktop site**.
7. Upload the files from inside the extracted `mangal_private_planner_pwa` folder directly into the repository root. Do not upload only the ZIP file and do not create an extra nested folder. `index.html` must be visible at the root of the `main` branch.
8. Scroll down and tap **Commit changes**.
9. Open the repository's **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**. Select branch `main` and folder `/(root)`, then Save.
10. Wait until Pages shows the published site link. It will look like `https://YOUR-USERNAME.github.io/private-day-planner/`.
11. Open that link in Android Chrome while online. Wait until the page has fully loaded. Reload once while still online so the service worker can control the page and finish caching the app shell.
12. Open the app's **Privacy & settings** and export an encrypted backup after creating your vault and sample schedule.
13. Install it: Chrome menu `⋮` → **Install app** (or **Add to Home screen**) → Install. Chrome's web-app install instructions are here: https://support.google.com/chrome/answer/9658361
14. Launch **Private Day** from the phone's home screen. On first setup enter owner name `Mangal`, PIN `0112`, and confirm it. This PIN is typed by you; it is not embedded into the app source. A longer PIN is safer.
15. While online, open **Privacy & settings → Enable notifications** and grant permission.

## Test offline before trusting it

1. With internet on, open the installed app and unlock it.
2. Add a temporary activity called `Offline test` for today and save it.
3. Close the app, switch on Airplane mode, then launch Private Day from the home-screen icon.
4. Unlock it and confirm the test activity is still visible. Try editing it and saving the change.
5. If the app does not open offline, turn internet back on, open the published URL in Chrome, wait for the app to load, reload once, then repeat the test.
6. Delete the temporary test activity when finished.

## Data safety

- Keep the repo free of actual schedules and backup files. GitHub Pages sites are publicly accessible; only the application source belongs there.
- Your schedule stays inside this browser/device profile. It does not sync to another phone or browser.
- Never clear Chrome site data for the app. Do not use Incognito mode.
- Export an encrypted backup regularly and store it somewhere private. The backup needs the same PIN to restore.
- If you forget the PIN, the app cannot recover the encrypted schedule. Keep your PIN and backups safe.
- `0112` is a very weak four-digit PIN. Anyone who obtains the encrypted database/backup can try guessing a four-digit PIN offline. Prefer a longer unique numeric PIN.

## Important reminders note

Individual reminder switches work when the app's reminder checker is running. This version checks every 15 seconds in the open app. Android may suspend background web pages, so reminders are not guaranteed with the app closed, and airplane mode does not provide a server push channel. For reliable alarms while closed and offline, use a native Android app with locally scheduled alarms.

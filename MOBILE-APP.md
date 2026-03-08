# MGDelivery Android App (Capacitor)

## What is already done
- Capacitor initialized.
- Android project created in `/android`.
- Web assets copied to `/web` and synced to Android assets.

## Important before building
The mobile app runs inside WebView (`capacitor://localhost`), so API calls must target your online backend URL.

Update this constant in `app.js`:

```js
const API_BASE_URL =
  window.location.protocol === "capacitor:"
    ? "https://YOUR-BACKEND-DOMAIN.com"
    : "";
```

Replace `https://YOUR-BACKEND-DOMAIN.com` with your real deployed backend base URL.

## Build workflow
1. Prepare mobile web assets:

```powershell
npm run mobile:prepare
```

2. Copy/sync to Android project:

```powershell
npm run mobile:copy
npm run mobile:sync
```

3. Open Android Studio:

```powershell
npm run mobile:open
```

4. In Android Studio:
- Wait for Gradle sync.
- Run on emulator/device, or:
- `Build > Build Bundle(s) / APK(s) > Build APK(s)`

APK output path usually:
`android/app/build/outputs/apk/debug/app-debug.apk`

## Notes
- Backend must be online and reachable over HTTPS.
- Email OTP continues to work from backend SMTP settings in `.env` on your server.

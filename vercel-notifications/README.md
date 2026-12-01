# MeetAgain Notifications Backend (Vercel)

Minimal single-endpoint Vercel backend for `#63` (Event Change Notification) that keeps MeetAgain on the free Firebase Spark plan.

## Deploy on Vercel (Free, No Card Required)

1. Push your branch to GitHub.
2. In [Vercel](https://vercel.com), click **Add New → Project** and import your `MeetAgain` repo.
3. Set **Root Directory** to `vercel-notifications`.
4. Add one Environment Variable:
   - **Name:** `FIREBASE_SERVICE_ACCOUNT_JSON`
   - **Value:** Paste the full JSON contents of a Firebase Service Account key (Firebase Console → Project Settings → Service accounts → **Generate new private key**).
5. Click **Deploy**, copy your `https://<project>.vercel.app` URL, and set it in the app's `.env`:
   ```env
   EXPO_PUBLIC_NOTIFICATIONS_API_URL=https://<your-project>.vercel.app
   ```

## Smoke Testing

- **Opt-out & Authorization Check:**
  - Call `POST https://<your-project>.vercel.app/api/events/update` with a non-creator's Firebase ID token → returns `403`.
  - Disable **All Notifications** on User B, edit an event's time as User A → `notifications/{id}` records `pushStatus: "skipped"` and no Expo push is sent to User B.
- **Two-iPhone Lock-Screen Check:**
  1. Sign in as User A on iPhone 1 and User B on iPhone 2 (with notifications enabled).
  2. Force-quit MeetAgain on iPhone 2 and lock its screen.
  3. Edit the event's date, time, or location on iPhone 1 and save.
  4. Confirm iPhone 2 lights up with the alert, tap it, and confirm MeetAgain opens directly to that event's details screen.

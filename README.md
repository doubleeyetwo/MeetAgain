# MeetAgain

MeetAgain is a social event-planning mobile app built with **Expo**, **React Native**, **TypeScript**, and **Firebase (Spark plan)**. It helps friends coordinate hangouts without back-and-forth scheduling chaos by combining shared calendar availability, nearby venue picks, group chats, polls, push notifications, and event memories.

---

## Features

- **Smart Event Planning & Availability Heatmap**
  - Start from quick templates (*Dinner*, *Movie Night*, *Hiking*, *Beach Day*, *Game Night*, *Study Session*, *Shopping*, *Campfire*) or create custom events.
  - Pick individual friends or existing group chats (with group avatars).
  - View a 3-month color-coded availability calendar heatmap built from participants' Google Calendar snapshots, plus drag-to-pick time ranges, custom reminder offsets, and shared item/task checklists.
  - Edit event details, dates/times, locations, reminders, and planning checklists on upcoming events.
- **Nearby Location Suggestions (Google Places API New)**
  - Recommends high-rated nearby places tailored to the chosen template or category, with a 7-day on-device cache (`AsyncStorage`) and built-in manual address entry fallback.
- **Home Feed & MeetNow**
  - Swipeable pager between **Home**, **Calendar**, and **Notifications**.
  - **MeetNow** live availability toggle (up to 5 hours) showing which friends are free right now.
  - Upcoming event cards with attendee counts, quick RSVP thumbs, and tap-through details.
- **Direct Messages, Group Chats & Polls**
  - Real-time 1-on-1 DMs and group chats with photo attachments, inline event cards, and timed group polls with live vote counts.
  - Group overview pages showing member management, group settings/photos, and group-specific upcoming event cards.
- **Google Calendar Integration**
  - Free client-side Google Calendar import with per-user privacy controls (`busy-only` vs. `details`), manual refresh, and automatic refresh on app open/resume (no Firebase Blaze plan or custom backend required).
- **Notifications & Reminders**
  - Direct Expo Push notifications for direct messages, group messages, friend requests, event invites, schedule/location updates, cancellations, and checklist assignments.
  - In-app notification history with swipe-to-dismiss and notification deep-linking, automatic foreground banner suppression while actively viewing that chat, and on-device scheduled event reminders.
- **Friends, Profiles & Past Memories**
  - Exact-username friend search, pending/accepted friend request management, and server-verified friend counts.
  - Profile and friend profile views featuring past-event photo memory tiles, plus minimal-damage account deletion that clears personal data while preserving shared group/event history for other participants.

---

## Tech Stack

- **App Framework:** Expo (`~58.1`), React Native (`0.88`), React (`19.3`), TypeScript (`~6.0`)
- **Navigation:** React Navigation v7 (`@react-navigation/native`, `@react-navigation/native-stack`, `@react-navigation/bottom-tabs`)
- **Backend & Auth:** Firebase Authentication & Cloud Firestore (Spark plan) via `firebase` (`^12.19`)
- **Device & Platform APIs:** `expo-notifications`, `expo-location`, `expo-image-picker`, `expo-image-manipulator`, `expo-auth-session`, `@react-native-async-storage/async-storage`
- **External APIs:** Google Calendar REST API, Google Places API (New), Expo Push API

---

## Project Structure

```text
MeetAgain/
├── App.tsx                  # Root providers, deep linking, notification handler & foreground suppression
├── app.json                 # Expo config (iOS bundle ID com.fivestack.meetagain, Android com.meetagain.app)
├── eas.json                 # EAS build/submit profiles
├── firestore.rules          # Cloud Firestore security rules across all collections
├── assets/                  # App icon and notification icon assets
├── docs/
│   ├── code-walkthrough.md  # Architecture and feature walkthrough notes
│   └── friend-counts.md     # Friend count transaction and backfill documentation
├── scripts/                 # Node test harnesses (friend-counts, messages/polls, home, events, calendar)
├── tests/                   # Firestore security rules test suites
└── src/
    ├── components/          # Shared UI components (tab bar, buttons, headers, photo grids, dropdowns)
    ├── config/              # Firebase initialization and environment helpers
    ├── data/                # Shared Firestore collection names
    ├── features/
    │   ├── auth/            # Sign-in, sign-up, Google OAuth, profile setup, photo compression
    │   ├── calendar/        # Google Calendar import, snapshots, and privacy settings
    │   ├── events/          # Event creation flow, heatmap calendar, Places picks, RSVP & detail editing
    │   ├── friends/         # Username search, requests, friendships, and friend counts
    │   ├── home/            # Home screen, MeetNow bar, upcoming event cards, swipeable pager
    │   ├── messages/        # Group chats, DMs, polls, photo messages, group overview/settings
    │   ├── notifications/   # Expo Push dispatch, notification history, deep linking, local reminders
    │   └── profile/         # Profile & settings screens, past events, minimal-damage account deletion
    ├── navigation/          # AuthNavigator, MainTabs, AppNavigator, and route parameter types
    ├── theme/               # Colors, gradients, spacing, radii, typography, and fonts
    ├── types/               # Shared Firestore/domain models
    └── utils/               # Shared formatting and date utilities
```

---

## Getting Started

### 1. Prerequisites

- **Node.js** & **npm** (`node --version`, `npm --version`)
- A **Firebase** project (Spark plan) with Authentication (Email/Password and optionally Google) and Cloud Firestore enabled
- **Expo Go** (for quick UI testing) or an **EAS development / TestFlight build** (required for Google Sign-In and native push notifications)

### 2. Clone and Install Dependencies

```bash
git clone <your-repo-url>
cd MeetAgain
npm install
```

### 3. Configure Environment Variables

Copy [`.env.example`](.env.example) to `.env` (never commit `.env` — it is ignored by `.gitignore`):

```bash
cp .env.example .env
```

Fill in the keys in `.env`:

- **Firebase Web App Config** *(Firebase Console → Project Settings → General → Your apps)*:
  - `EXPO_PUBLIC_FIREBASE_API_KEY`
  - `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`
  - `EXPO_PUBLIC_FIREBASE_PROJECT_ID`
  - `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET`
  - `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
  - `EXPO_PUBLIC_FIREBASE_APP_ID`
- **Google OAuth Client IDs** *(public client IDs only — keep client secrets out of `.env`)*:
  - `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
  - `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (matches bundle ID `com.fivestack.meetagain`)
  - `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` (matches package `com.meetagain.app`)
- **Google Places API (New)**:
  - `EXPO_PUBLIC_GOOGLE_PLACES_API_KEY`
  - `EXPO_PUBLIC_ENABLE_PLACE_SUGGESTIONS=true` *(set to `false` for manual-address-only testing without Places API requests)*

### 4. Publish Firestore Security Rules

Deploy or paste [`firestore.rules`](firestore.rules) in your Firebase Console (**Firestore Database → Rules**) whenever rules change so friend requests, group chats, event editing, notification history, and account deletion work on live devices.

See [`docs/friend-counts.md`](docs/friend-counts.md) and [`docs/code-walkthrough.md`](docs/code-walkthrough.md) for deeper backend notes.

### 5. Run the App

```bash
npm start          # Start Expo dev server (npx expo start)
npm run ios        # Run native iOS build
npm run android    # Run native Android build
npm run web        # Run in web browser
```

> **Expo Go vs. Native Builds:** Email/password sign-in works in Expo Go, while **Google Sign-In**, **Google Calendar OAuth**, and **native remote push notifications** require a development or production/TestFlight native build.

---

## Verification & Tests

Run TypeScript checks and unit tests with:

```bash
npm run typecheck  # Runs tsc --noEmit
npm test           # Runs Node test runner on src/**/*.test.ts
```

Additional feature-specific test harnesses live in `scripts/` (for example `node scripts/friend-counts/transactions.test.cjs`) and Firestore rules suites live in `tests/`.

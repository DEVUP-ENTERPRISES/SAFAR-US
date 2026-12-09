# CatoDrive mobile: architecture and team guide

Read this before your first pull request. It says where code goes, what may import what, how a screen moves to Swift or Kotlin later, and how a build reaches the stores. The rules marked **(CI)** are checked on every push. A pull request that breaks one cannot merge.

## 1. What we ship

| App | Folder | Store ID | Who uses it |
|---|---|---|---|
| CatoDrive | `apps/customer` | `com.catodrive.app` | Guests: search, book (through Wheelbase), trips, messages, account |
| CatoDrive Partner | `apps/partner` | `com.catodrive.partner` | Hosts, captains, Asset Partners, corporate admins, each in its own workspace |

Both apps are React Native on Expo (one codebase each for iOS and Android). They are thin clients: **every business rule, price, permission and state change lives on the backend** (`backend/`, `https://api.catodrive.com/api/v1`). The apps display data and send actions. They never decide money, eligibility or status on their own.

Bookings go through the **Wheelbase Partner API**: the app gets a quote, places the booking, and opens Wheelbase checkout in the in-app browser. Protection, payment, the rental agreement and the license check happen on Wheelbase.

## 2. Folder map

```
mobile/
  apps/
    customer/            guest app
      app.config.js      app identity (name, bundle id, permission texts); everything else comes from packages/core/app-config.js
      eas.json           build profiles: development, preview, production
      src/app/           screens, one file per route (Expo Router: the file path is the URL)
      src/features/      app-only components and hooks, grouped by feature
    partner/             partner app, same layout
  packages/
    ui/                  design system: tokens, Text, Button, Card, Screen, sheets, charts. No data, no API.
    core/                shared by both apps: auth, API client, push, uploads, links, shared screens (help, support, sign-in, delete account)
      src/web/           GENERATED copy of website logic (API clients, types, rules). Never edit; see section 4.
      app-config.js      shared Expo config: permissions, plugins, OTA updates
  native/                hand-written Swift and Kotlin modules (empty until a hot path needs one); see native/README.md
  tools/
    sync-web.js          copies website logic into packages/core/src/web
    check-boundaries.js  enforces section 3
  V1-SCOPE.md            every website page and its app screen, with status
  STORE-LISTING.md       store text and data-safety answers
```

`apps/*/ios` and `apps/*/android` do not exist in git. `expo prebuild` generates them from `app.config.js` at build time, and they are git-ignored. Never edit them; native code goes in `native/`.

## 3. Layers: what may import what (CI)

```
apps/customer   apps/partner      screens and app-only features
       \           /
       packages/core               shared logic and shared screens
             |
       packages/ui                 design system only
```

- `packages/ui` imports nothing from `core` or an app.
- `packages/core` imports nothing from an app (no `@/` imports).
- The two apps never import each other. If both need something, move it to `packages/core`.
- `@catodrive/core` exposes only its index, `web/*` and `app-config` (its `package.json` `exports`). Anything else is private.
- **Hot-path modules** (section 5): other code imports the module's `index.ts` only, and the module imports no other feature.

Run `npm run check:boundaries` locally. `npm run check` runs every gate.

## 4. Same rules as the website: `sync-web`

The website (`frontend/src`) is the source of truth for API clients, types, booking states, money wording and validation. `npm run sync:api` copies the listed files into `packages/core/src/web`. Apps import them as `@catodrive/core/web/...`.

- **Never edit `packages/core/src/web`.** Change the file in `frontend/src`, then run `npm run sync:api`. **(CI)** `npm run check:api` fails when the copies drift.
- A file can be synced only if it does not touch the DOM or Next.js. If a useful function sits in a component file, move it into a plain `.ts` file on the website first (as was done with `insurance/money-entry.ts`), then add it to `ENTRIES` in `tools/sync-web.js`.
- Every app screen copies a website page: same flow, same rules, same copy. `V1-SCOPE.md` tracks the mapping. Update it in the same pull request.

## 5. The native path: hot-path modules

React Native covers almost every screen. A few flows are where top consumer apps go fully native, because they depend on maps, the camera or payments. We keep those isolated from day one, so any one of them can be rebuilt in Swift and Kotlin without touching the rest of the app.

| Hot path | Today | Folder | Why it may go native |
|---|---|---|---|
| Booking checkout | `features/wheelbase` (customer) and `app/vehicles/[id]/book.tsx` | `apps/customer/src/features/wheelbase` | Payment sheet, Apple Pay and Google Pay, conversion |
| Live trip tracking | `TrackingCard`, `location-streaming` | `packages/core` | Background location, smooth native map |
| License and selfie capture | `app/account/verify-identity.tsx` | customer app | Camera quality, edge detection |

How a hot path moves to native:
1. Write the TypeScript contract in `native/<module>/index.ts` and get it reviewed.
2. Build the Swift and Kotlin sides in the same pull request (`native/README.md`).
3. Put the native version behind an admin-controlled switch (platform config). Never hard-code the switch.
4. Ship to the `preview` channel, compare crash rate and conversion with the React Native version, then turn it on for everyone.
5. Delete the React Native version only after the native one has run in production for a full release cycle.

Add a new hot path to the `HOT_PATHS` list in `tools/check-boundaries.js` and to the table above.

## 6. Where new code goes

| You are adding… | Put it in |
|---|---|
| A new screen | `apps/<app>/src/app/<route>.tsx` (the route is the file path) |
| A component one app uses | `apps/<app>/src/features/<feature>/` |
| A component or screen both apps use | `packages/core/src/components` or `src/screens`, exported from `packages/core/src/index.ts` |
| A visual building block with no data | `packages/ui/src/components`, exported from `packages/ui/src/index.ts` |
| An API call, type or business wording | On the website (`frontend/src/features/...`), then `npm run sync:api` |
| A price, fee, hour or threshold | The backend's platform config, edited in admin. Never a constant in the app. |
| Swift or Kotlin | `native/<module>/` |

## 7. Screens: the quality bar

- **Design system only.** Colors, spacing, radius and type come from `packages/ui/src/theme/tokens.ts`, which mirrors the website's tokens. No hex values in screens.
- **Four states on every screen that loads data:** a `Skeleton` shaped like the content, an `EmptyState` with one action, an `ErrorState` with Retry, then the content. A failed load must never look like an empty list.
- **Native feel:** `Button` and pressable `Card` spring on press and give haptics. Use them rather than raw `Pressable`. Minimum touch target is 48 dp.
- **Copy:** US English, plain sentences, no internal error text (no routes, provider names or stack traces). Never mention third-party marketplace ratings.
- **Accessibility:** a label on every icon-only button, `accessibilityRole` on custom controls, and text that stays readable at large font sizes.
- **Performance:** long lists use `FlatList`; images use `expo-image` with a cache policy; React Query keys include every filter.

## 8. Data and state

- Server data goes through **React Query** (`packages/core/src/query-client.ts`). Keys match the website's (`['booking', id]`, `['wb-live', id]`), so invalidation reads the same in both places.
- Local UI state uses `useState`. Shared client state (auth, the compare tray, the search bar) uses small **zustand** stores. No other state library.
- Tokens are stored in `expo-secure-store`. Nothing sensitive goes in AsyncStorage or logs.

## 9. Configuration and secrets

- Public build-time values: `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL`, set per profile in `eas.json`.
- Secrets (Google services file, store keys) live in EAS secrets, never in git.
- Business values (fees, windows, program switches, terms version) come from the backend's platform config at runtime, so admin changes reach the apps without a release.

## 10. Builds, releases and updates

| Profile | Output | Who gets it |
|---|---|---|
| `development` | Dev-client APK | Engineers |
| `preview` | Internal APK and iOS build, `preview` update channel | QA and the business, before release |
| `production` | AAB and iOS build, `production` channel, auto-incremented build number | Stores |

- **JS-only fixes** ship over the air with `expo-updates` (`eas update --channel production`). `runtimeVersion` follows the app version, so a build only takes updates made for its own version.
- **Native changes** (a new permission, plugin, native module or Expo SDK) need a new store build and a version bump in `app.config.js`.
- **Release order:** `preview` build, a QA pass on one real iPhone and one real Android phone (book, pay on Wheelbase, open the trip), then the `production` build, a store review and a staged rollout.

## 11. How we work

- **Branches:** small work goes to `main` after CI is green. Collaborator pull requests target `main-checkpoint-01` and reach `main` only after owner approval. `CODEOWNERS` requires review.
- **CI gates for mobile (`.github/workflows/ci.yml`, job `mobile`):** web sync, boundaries, type check for both apps, and an Android JS bundle for each app.
- **Tests never call live services:** mock Wheelbase and payments, and delete any test data you create.
- **Definition of done:** CI green; the four states present; `V1-SCOPE.md` updated; tried on a real device or emulator for anything visual; the feature logged in `E:\catodrive-family\FEATURE-SYNC.md` so the sister apps can follow.

## 12. Suggested team ownership (when the team grows)

| Squad | Owns |
|---|---|
| Guest app | `apps/customer`: search, car page, booking, trips, account |
| Partner app | `apps/partner`: host, Asset Partner and corporate workspaces |
| Platform | `packages/ui`, `packages/core`, `tools/`, CI, builds and releases |
| Native | `native/` and the hot-path modules, together with the owning app squad |

Add each squad's GitHub team to `.github/CODEOWNERS` for its folders once the teams exist.

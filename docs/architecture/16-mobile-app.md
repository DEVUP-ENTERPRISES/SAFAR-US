# 16 — Mobile apps (React Native, Expo)

The mobile apps are **React Native on Expo**, in `mobile/` (an npm workspace). An earlier draft of this page described a Flutter app; that was never built and has been replaced.

**The full guide is [`mobile/ARCHITECTURE.md`](../../mobile/ARCHITECTURE.md).** Read it before working on the apps.

In short:

- Two apps: `apps/customer` (guests, `com.catodrive.app`) and `apps/partner` (hosts, captains, Asset Partners, corporate, `com.catodrive.partner`).
- Two shared packages: `packages/ui` (design system) and `packages/core` (auth, API, push, shared screens). Website logic is copied into `packages/core/src/web` by `tools/sync-web.js` and never edited there.
- `native/` holds future Swift and Kotlin modules for the hot paths (checkout, live tracking, license capture), each behind a TypeScript contract.
- The apps are thin clients: all business rules stay on the backend; bookings go through Wheelbase.
- CI job `mobile` checks web sync, layer boundaries, type checks and an Android bundle for each app.

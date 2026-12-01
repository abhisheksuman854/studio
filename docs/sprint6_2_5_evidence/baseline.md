# Baseline Inspection — Sprint 6.2.5 (`AURAVO-PRODUCT-SPRINT-6.2.5`)

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Database Integrity (`data/studio.db`):** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations.

## 1. Inspected Files & Baseline Findings
- **`server/runtime/resource_admission.ts`:**
  - `runManagedChildProcess`: sends `SIGTERM` on timeout/cancellation and `SIGKILL` after `killGraceMs`, **but** settles synchronously immediately after sending `SIGKILL` instead of awaiting confirmed process `'close'`/`'exit'` termination (leaving a brief window where reservations or temp dirs could be released while the child is still exiting). Does not handle POSIX process-group termination (`detached: true` + `process.kill(-pid)`).
  - `measureLiveHostMetrics`: on `darwin`, computes available RAM as `(Pages free + Pages inactive + Pages speculative) * pageSize`; on Linux/Windows, falls back to `os.freemem()`. Uses `osReserveMB = 256` with `1.25` multiplier.
- **`server/test/child_supervisor.test.ts:436-453`:**
  - `22. Dummy Worker 9 (Ignores SIGTERM): escalates to SIGKILL and terminates` waits a fixed `150ms` after `supervisor.execute()` before calling `supervisor.cancel('FORCE_CANCEL')`, racing with Node ESM startup and `process.on('SIGTERM')` registration.
- **`server/providers/kinetic_portraiture.ts:555`:**
  - `renderSingleScene` exposes `{ skipAdmission?: boolean }` publicly, allowing external callers to pass `skipAdmission: true`.
- **`web/product_views.tsx` & `web/main.tsx`:**
  - `getFeatureGate(caps, featureKey)` returns `{ allowed: true, status: 'UNKNOWN' }` when `caps` is `null` or the feature is missing — failing **open** instead of failing **closed** for expensive optional features (SDXL, experimental facial animation, neural portrait animation).
  - Backend routes (`/api/characters/preview`, `/api/videos/kinetic/*`, `/api/videos/living-character/*`, `/api/motion/*`) rely on `withResourceAdmission` for RAM/disk but do not all enforce capability availability independently.

## 2. Baseline Test & TypeScript State
- **TypeScript (`npm run typecheck`):** 3 pre-existing errors (`living_character.ts:348`, `video_studio.ts:267`, `video_studio.ts:351`).
- **Core + Hardening Suites (8 files):** 105/105 passed.
- **Pre-existing Legacy Failures:** `child_supervisor.test.ts:451` (150ms race), `experiments_api.test.ts:162` (missing `persona_b_latin.png`), `kinetic_portraiture_sprint5_9.test.ts:74` & `living_character_timeline_sprint6_1.test.ts:65` (missing uncommitted `char_priya_1795024716537.png`).

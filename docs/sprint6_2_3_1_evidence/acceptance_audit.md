# Independent Acceptance Audit — Sprint 6.2.3 (`AURAVO-PRODUCT-SPRINT-6.2.3.1`)

**Verdict:** `PARTIALLY_ACCEPTED`  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Audit Mode:** Strict Read-Only (`₹0 / $0.00`)

---

## 1. Executive Verdict

Sprint 6.2.3 delivered a working Python runtime resolver (`server/runtime/python_runtime.ts`), a working capability service and `GET /api/capabilities` endpoint (`server/runtime/capability_service.ts`, `server/app.ts`), a unified `withResourceAdmission` helper (`server/runtime/resource_admission.ts`), a Dashboard capability card (`web/product_views.tsx`), and 9 new cross-machine simulation/contract tests (`server/test/cross_machine_runtime_sprint6_2_3.test.ts`).

However, independent inspection does **not** justify an unqualified `ACCEPTED` verdict. Several production execution paths bypass resource admission, `enforceHeadroom` is not enabled in production provider calls, one hardcoded developer path remains in `server/scripts/generate_sdxl_character.py:38`, and frontend studio controls in `web/main.tsx` do not yet gate actions using `/api/capabilities` (only `DashboardView` renders `RuntimeCapabilitiesCard`).

---

## 2. Findings by Section

### 2.1 Python Runtime Resolver (`server/runtime/python_runtime.ts`)
- **Confirmed:** Deterministic precedence (`AURAVO_PYTHON_BIN` → `AURAVO_VENV_DIR` / `~/.local/share/auravo/venvs/phase2a/bin/python` → project `.venv`/`venv` → platform discovery), per-provider module checks, version/arch reporting, `~` home-path redaction (`redactHomePath`), and distinguishable `AVAILABLE` / `MISSING_MODULES` / `UNAVAILABLE` states. Missing Python does not block Node startup.
- **Remaining Gaps:**
  - `server/scripts/generate_sdxl_character.py:38` still contains `default="/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache"`.
  - `server/providers/kinetic_portraiture.ts:252` retains a fallback `getPythonPath()` referencing `.local/share/auravo/venvs/phase2a/bin/python`.

### 2.2 Capability Service (`server/runtime/capability_service.ts` & `server/app.ts`)
- **Confirmed:** `GET /api/capabilities` returns structured `host` and `features` matching `AuravoCapabilities`, caches for 30s (`cached: true`), supports `?refresh=1`, bounds probe timeouts (`1.5s–2.5s`), probes MPS/CUDA via Python rather than assuming GPU from PyTorch install, redacts 503 probe failures, and honestly marks `neuralPortraitAnimation` `UNAVAILABLE_HARDWARE` / `NOT_IMPLEMENTED` and `facialAnimation` `AVAILABLE_WITH_LIMITATIONS` (experimental).
- **Minor Gaps:** `checkLocalSdxlWeights()` checks for any non-hidden file (other than `version.txt`) in the cache directory rather than validating specific SDXL model files, and sets `sdxlLicencePresent = weightsPresent` rather than checking an explicit licence manifest.

### 2.3 Production Call-Path & Resource Lifecycle Audit
- **Confirmed:** `motion_gen.ts` and `video_studio.ts` no longer call non-existent `requestReservation`/`releaseReservation`; `withResourceAdmission` calls `coordinator.acquire(...)` and releases in `finally` on success and thrown errors. `server/index.ts` wires `ResourceCoordinator` into `createApp(db, { providers: { coordinator } })`.
- **Gaps Found:**
  1. `server/providers/character_gen.ts` (`generatePortraitPreview` / `generateCharacterEntity` / `runLocalSdxl`) **does not call `withResourceAdmission` or `ResourceCoordinator`**.
  2. `server/providers/kinetic_portraiture.ts`: `composeTimeline` uses `withResourceAdmission`, **but** `renderSingleScene` (called by `POST /api/videos/kinetic/preview-scene` at `server/video_studio.ts:266`) **bypasses admission**.
  3. `server/providers/living_character.ts`: `renderSequence` uses `withResourceAdmission`, **but** `renderPreviewFrame` (called by `POST /api/videos/living-character/preview-frame` at `server/video_studio.ts:145`) **bypasses admission**.
  4. All four `withResourceAdmission(...)` call sites omit `enforceHeadroom: true`, so dynamic RAM/disk headroom checks (`TEMPORARY_RESOURCE_PRESSURE`) are **not** active in production calls.
  5. `living_character.ts` `spawn` calls do not wire timeout/cancellation signals to terminate orphaned child processes.

### 2.4 Frontend Audit (`web/product_views.tsx` & `web/main.tsx`)
- **Confirmed:** `RuntimeCapabilitiesCard` in `web/product_views.tsx` fetches `/api/capabilities` non-blockingly, displays clear badges, keeps raw diagnostics collapsed behind a `Diagnostics` toggle, and degrades gracefully on endpoint failure.
- **Gap Found:** `RuntimeCapabilitiesCard` is rendered **only in `DashboardView`**. Individual studio views in `web/main.tsx` (`Character Studio`, `Motion Studio`, `Video Studio`, and experimental Living Character controls) do **not** read `/api/capabilities` to gate or disable unsupported actions.

---

## 3. Test Reconciliation & Repository State

- **Reported 97/97 Result:** Verified accurate for the 7 executed suites (`cross_machine_runtime_sprint6_2_3` 9/9, `character_studio_sprint1` 7/7, `motion_studio_sprint2` 15/15, `video_studio_sprint3` 17/17, `product_experience_sprint4` 9/9, `kinetic_portraiture_sprint5_8` 9/9, `resource_coordinator` 26/26). `cross_machine_runtime_sprint6_2_3.test.ts` exercises real `evaluateCapabilitiesFromSnapshot`, `CapabilityService` + `/api/capabilities` HTTP server, `resolvePythonRuntime`, and `withResourceAdmission`.
- **Unrun / Failing Suites:** 22 other files in `server/test/` were not part of that 7-file run; `living_character_timeline_sprint6_1.test.ts:65` remains a pre-existing failure due to missing uncommitted fixture `data/storage/images/char_priya_1795024716537.png`.
- **TypeScript (`npm run typecheck`):** 0 new errors; 3 pre-existing errors remain in `HEAD` (`living_character.ts:372`, `video_studio.ts:267`, `video_studio.ts:351`).
- **Repository State:** `HEAD` remains `d384ae3751308b48ba732cd9aea73e03a2d25878` on `main` because all Sprint 6.2.3 work is uncommitted in the working tree (8 modified tracked files: `424 insertions(+), 220 deletions(-)`, plus untracked `server/runtime/`, `server/test/cross_machine_runtime_sprint6_2_3.test.ts`, and `docs/sprint6_2_3_evidence/`).
- **Database Integrity (`data/studio.db`):** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations.

---

## 4. Hardware Validation Status

- **Automated Simulated Hardware Profiles (A–E):** Verified via `server/test/cross_machine_runtime_sprint6_2_3.test.ts` (9/9).
- **Office MacBook Air M1 (8 GB):** Verified via live `CapabilityService`, 97/97 tests, and `vite build web`.
- **Home MacBook Pro M3 Pro (18 GB):** **`NOT_VERIFIED`** (not executed on that physical machine).

---

## 5. Prioritized Remediation Recommendations

1. **P1 (Admission Coverage):** Wire `character_gen.ts`, `kinetic_portraiture.ts:renderSingleScene`, and `living_character.ts:renderPreviewFrame` through `withResourceAdmission` with `enforceHeadroom: true` (using `CapabilityService` memory/disk metrics).
2. **P1 (Child Process Lifecycle):** Add timeout/cancellation `AbortSignal` / `SIGTERM` handling to `living_character.ts` `spawn` calls.
3. **P2 (Remaining Hardcoded Path):** Remove `/Users/abhisheksuman/...` default in `server/scripts/generate_sdxl_character.py:38` and legacy `getPythonPath()` in `kinetic_portraiture.ts:252`.
4. **P2 (Studio-Level Frontend Gating):** Pass `/api/capabilities` state into `Character Studio`, `Motion Studio`, and `Video Studio` in `web/main.tsx` so unsupported actions are gated directly in each studio.
5. **P3 (Model/Licence Verification):** Verify actual SDXL model files and licence manifest presence in `checkLocalSdxlWeights()`.

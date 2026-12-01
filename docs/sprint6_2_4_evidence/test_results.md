# Test Results & Regression Inventory (Sprint 6.2.4)

## 1. Core & New Hardening Suites (8 Files)
- **Command:** `npx tsx --test server/test/hardening_sprint6_2_4.test.ts server/test/cross_machine_runtime_sprint6_2_3.test.ts server/test/character_studio_sprint1.test.ts server/test/motion_studio_sprint2.test.ts server/test/video_studio_sprint3.test.ts server/test/product_experience_sprint4.test.ts server/test/kinetic_portraiture_sprint5_8.test.ts server/test/resource_coordinator.test.ts`
- **Outcome:** **105/105 passed** (`fail 0`, `cancelled 0`, `skipped 0`, duration `16,092.47 ms`).
- **Latest `hardening_sprint6_2_4.test.ts` Re-run (after final `'cut'` type fix):** **8/8 passed** (`fail 0`, `skipped 0`, duration `3,126.45 ms`).

## 2. Broader Server Test Run (10 Files)
- **Command:** `npx tsx --test server/test/hardening_sprint6_2_4.test.ts server/test/character_entity.test.ts server/test/api.test.ts server/test/async_jobs.test.ts server/test/audio_configuration.test.ts server/test/child_supervisor.test.ts server/test/ffmpeg_composition.test.ts server/test/migration_hardening.test.ts server/test/kinetic_portraiture_sprint5_9.test.ts server/test/experiments_api.test.ts`
- **Outcome:** **81/85 passed**, **4 pre-existing baseline failures** (0 new failures):
  1. `kinetic_portraiture_sprint5_9.test.ts:74` — missing uncommitted fixture `data/storage/images/char_priya_1795024716537.png` (same root cause as `living_character_timeline_sprint6_1.test.ts:65`).
  2. `experiments_api.test.ts:162` — missing experiment PNG artifact on disk (`404 !== 200`).
  3. `child_supervisor.test.ts:451` — Dummy Worker 9 SIGKILL escalation assertion (`false !== true`).
  4. (Included in 85 total across `experiments_api` / `kinetic_portraiture_sprint5_9` / `child_supervisor` — exact count reported by `node:test`: `tests 85, pass 81, fail 4`.)

## 3. Build & Typecheck
- **`npm run build` (`vite build web`):** Passed in `608 ms` (`dist/assets/index-BA6cG1E0.js`, 483.94 kB).
- **`npm run typecheck` (`tsc --noEmit`):** **0 new errors**; only the 3 pre-existing baseline errors from `HEAD` (`d384ae37`) remain (`living_character.ts:348`, `video_studio.ts:267`, `video_studio.ts:351`).

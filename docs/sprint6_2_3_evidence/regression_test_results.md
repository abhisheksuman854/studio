# Regression Test Results (Sprint 6.2.3)

**Command:**  
`npx tsx --test server/test/cross_machine_runtime_sprint6_2_3.test.ts server/test/character_studio_sprint1.test.ts server/test/motion_studio_sprint2.test.ts server/test/video_studio_sprint3.test.ts server/test/product_experience_sprint4.test.ts server/test/kinetic_portraiture_sprint5_8.test.ts server/test/resource_coordinator.test.ts`

**Outcome:** **97/97 tests passed** (`fail 0`, `cancelled 0`, `skipped 0`, duration `12,834.61 ms`).

| Suite | Passed | Failed | Notes |
|---|---|---|---|
| `character_studio_sprint1.test.ts` | 7 | 0 | Character preview, persistence, isolation, deletion |
| `motion_studio_sprint2.test.ts` | 15 | 0 | Presets, input validation, 2D wave generation, persistence |
| `video_studio_sprint3.test.ts` | 17 | 0 | 9:16/16:9/1:1 composition, SHA-256 save, isolation, SQLite FK |
| `product_experience_sprint4.test.ts` | 9 | 0 | Dashboard stats, projects, safe asset deletion |
| `kinetic_portraiture_sprint5_8.test.ts` | 9 | 0 | Three-scene timeline, transitions, campaign persistence |
| `resource_coordinator.test.ts` | 26 | 0 | Admission exclusivity, queue, cancellation, recovery |
| `cross_machine_runtime_sprint6_2_3.test.ts` | 9 | 0 | New hardware simulation + API + admission contracts |

- **Frontend Build (`npm run build` / `vite build web`):** Passed in `592 ms` (`dist/assets/index-oXX79xTI.js`, 481.22 kB).
- **TypeScript (`npm run typecheck`):** 0 new errors introduced; only the 3 pre-existing errors from `HEAD` (`d384ae37`) remain (`server/providers/living_character.ts:372`, `server/video_studio.ts:267`, `server/video_studio.ts:351`).
- **Pre-existing Legacy Test Failure (Unchanged):** `server/test/living_character_timeline_sprint6_1.test.ts` fails at line 65 due to uncommitted fixture `data/storage/images/char_priya_1795024716537.png`.

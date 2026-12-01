# Baseline Repository Audit — Sprint 6.2.3

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Database Integrity:** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations.

## 1. Baseline Test Results
- `character_studio_sprint1.test.ts` (7/7), `kinetic_portraiture_sprint5_8.test.ts` (9/9), `product_experience_sprint4.test.ts` (9/9), `video_studio_sprint3.test.ts` (17/17): **46/46 passed**.
- `motion_studio_sprint2.test.ts` (15/15) + `resource_coordinator.test.ts` (26/26): **41/41 passed**.
- Total verified baseline: **87/87 passed**.
- Pre-existing `tsc --noEmit` errors (3 errors in `d384ae37`): `server/providers/living_character.ts:363` (`cached`), `server/video_studio.ts:267` & `351` (`mediaType` `"image"`).
- Pre-existing missing-fixture failure: `server/test/living_character_timeline_sprint6_1.test.ts:65` (`data/storage/images/char_priya_1795024716537.png` never committed).

## 2. Verified Code-Level Gaps
1. **Hardcoded Developer Python Paths:** `server/providers/character_gen.ts:126` (`'/Users/abhisheksuman/.local/share/auravo/venvs/phase2a/bin/python'`), `living_character.ts:74-76` (`'/Users/abhisheksuman/...'`), `kinetic_portraiture.ts:251`, `motion_gen.ts:675`.
2. **ResourceCoordinator API Mismatch:** `server/coordinator/coordinator.ts` exposes `acquire(resourceType, ownerId, options)` + `release(reservationId, ownerId)` (used by `llm.ts`), whereas `motion_gen.ts` & `video_studio.ts` call non-existent `requestReservation(...)` / `releaseReservation(...)`, and `character_gen.ts`, `kinetic_portraiture.ts`, `living_character.ts` do not acquire reservations.
3. **Missing Capability Endpoint & UI Gating:** `server/app.ts:57` `/api/health` only checks `ffmpeg -version`. Neither `GET /api/capabilities` nor frontend capability gating exists.

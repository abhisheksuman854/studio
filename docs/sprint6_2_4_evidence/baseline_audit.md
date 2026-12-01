# Baseline Audit — Sprint 6.2.4

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Audit Findings Targeted for Remediation:**
1. **P1 Admission Bypasses:** `character_gen.ts` (`generatePortraitPreview`, `generateAndPersistCharacter`, `executeLocalSDXL`), `kinetic_portraiture.ts:renderSingleScene` (`POST /api/videos/kinetic/preview-scene`), and `living_character.ts:renderPreviewFrame` (`POST /api/videos/living-character/preview-frame`) bypass `withResourceAdmission`.
2. **P1 Dynamic Headroom:** Production `withResourceAdmission(...)` calls omit `enforceHeadroom: true`, and `resource_admission.ts` falls back to `os.freemem()` instead of live macOS `vm_stat` + `fs.statfsSync` disk checks.
3. **P1 Child-Process Lifecycle:** `living_character.ts` `spawn` calls lack bounded timeout, `AbortSignal` cancellation, `SIGTERM` -> `SIGKILL` escalation, and single-settlement guards.
4. **P2 Hardcoded Developer Paths:** `server/scripts/generate_sdxl_character.py:38` defaults `--cache-dir` to `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache`, and `kinetic_portraiture.ts:252` retains legacy `getPythonPath()`.
5. **P2 Studio-Level Frontend Gating:** Only `DashboardView` renders `RuntimeCapabilitiesCard`; `Character Studio`, `Motion Studio`, `Video Studio`, and `Living Character` in `web/main.tsx` do not yet gate actions using `/api/capabilities`.
6. **P2 SDXL Model & Licence Verification:** `checkLocalSdxlWeights()` in `capability_service.ts` treats any non-hidden file in cache as valid weights and equates `sdxlLicencePresent` with `weightsPresent`.

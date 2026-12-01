# Resource Admission Coverage (Sprint 6.2.4)

## 1. Production Call Paths Covered
- **`server/providers/character_gen.ts` + `server/content_engine.ts`:** `createContentEngineRouter` passes `providers?.coordinator` into `CharacterGeneratorProvider(db, coordinator)`. `runLocalSdxlWithAdmission` wraps `executeLocalSDXL` with `withResourceAdmission(this.coordinator, WORKLOAD_PROFILES.SDXL, ..., { enforceHeadroom: true })`. Reusing `options.referenceImage` in `generateAndPersistCharacter` does not double-reserve; SDXL admission/model failure in `generateAndPersistCharacter` falls back cleanly to `AURAVO_LOCAL_VECTOR_V1`, while `generatePortraitPreview` surfaces the structured error.
- **`server/providers/kinetic_portraiture.ts`:** Both `composeTimeline` and `renderSingleScene` (`POST /api/videos/kinetic/preview-scene`) use `withResourceAdmission(this.coordinator, WORKLOAD_PROFILES.KINETIC_VIDEO, ..., { enforceHeadroom: true })`. `composeTimeline` passes `{ skipAdmission: true }` to nested `this.renderSingleScene(...)` calls so there is no double-reservation.
- **`server/providers/living_character.ts`:** `renderPreviewFrame` (`POST /api/videos/living-character/preview-frame`), `renderSequence`, and `generateLivingClip` all use `withResourceAdmission(this.coordinator, WORKLOAD_PROFILES.LIVING_CHARACTER_2D, ..., { enforceHeadroom: true })`.
- **`server/providers/motion_gen.ts` & `server/providers/video_studio.ts`:** Both pass `{ enforceHeadroom: true }` to `withResourceAdmission(...)`.

## 2. Live Headroom Measurement
- `measureLiveHostMetrics()` in `server/runtime/resource_admission.ts` reads live macOS `vm_stat` (`free + inactive + speculative` pages) and `fs.statfsSync('./data/storage')` free disk space (with `osReserveMB = 256` safety buffer and `1.25` peak multiplier) instead of cached snapshots.

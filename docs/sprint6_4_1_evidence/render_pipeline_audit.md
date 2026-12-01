# Auravo Studio — Sprint 6.4.1 Phase B: Production Render Pipeline Audit

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.1`  
**Audit Date:** `2026-12-01`  
**Audited Commit:** `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666` (`HEAD`)

---

## 1. End-to-End Trace of Production Video Studio Export Path

When a creator opens Video Studio (`web/video_studio.tsx`) and clicks **`Render & Export MP4`**:

| Stage | Component / File | Verified Behavior | Audit Status |
| :--- | :--- | :--- | :--- |
| **1. Frontend Export Action** | `web/video_studio.tsx` (`handleRenderAndExport`, lines 403–477) | Checks `kineticGate.allowed && videoGate.allowed` & `projectMode === 'character'`. Guards duplicate clicks via `isBusyRendering`. Drives `renderJobStatus` (`preparing -> rendering -> finalizing -> completed\|failed`). Sends `POST /api/videos/kinetic/compose-timeline` then `POST /api/videos/kinetic/export`. Minor issue: line 841 reads `exportedVideo?.videoUrl` whereas `/export` returns `{ ok, video: { videoUrl } }`, relying on `composedResult?.videoUrl` fallback. | `PARTIALLY_VERIFIED` |
| **2. API Request Validation** | `server/video_studio.ts` (`POST /kinetic/compose-timeline` L282, `POST /kinetic/export` L363) | Validates payload via `zod` (`scenes` `.min(1).max(5)`, aspect ratios `'9:16' \| '16:9' \| '1:1'`, canvas styles). Checks authenticated session via `auth` middleware & `uid(req)`. | `VERIFIED` |
| **3. Project & Scene Retrieval** | `server/app.ts` (`/api/projects` CRUD L146–174), `web/video_studio.tsx` (`openProjectRecord` L217) | Persists `projectMode`, `aspectRatio`, `canvasStyle`, `audioTrack`, `audioVolume`, and `scenes` in SQLite `projects.metadata`. Survives full page reload (`Page.reload`). | `VERIFIED` |
| **4. Character & Asset Resolution** | `server/providers/kinetic_portraiture.ts` (`composeTimeline` L762–771, `resolveDiskPath` L256–273) | Verifies character exists & belongs to `userId` (`ownerId`). Resolves `referenceImage` URL cleanly to disk (`data/storage/images/...`). | `VERIFIED` |
| **5. Render Job Creation** | `server/video_studio.ts` (synchronous HTTP composition + export endpoints) | Unlike `server/jobs.ts` (used by `ScriptStudio` background pipeline), Video Studio executes FFmpeg synchronously over HTTP and only responds `200`/`201` once `composeTimeline` + `validateComposedVideo` + `/export` SHA-256 verification succeed. | `VERIFIED` |
| **6. Resource Reservation** | `server/runtime/resource_admission.ts` (`withResourceAdmission` L134–224) + `server/coordinator/coordinator.ts` | `composeTimeline` & `renderSingleScene` both call `withResourceAdmission(this.coordinator, WORKLOAD_PROFILES.KINETIC_VIDEO, ownerId, ..., { enforceHeadroom: true })`. Checks hardware RAM floor (4096 MB), RAM headroom (896 MB), disk headroom (1024 MB), and acquires `CPU_VIDEO_RENDER` reservation from `ResourceCoordinator` (persisted in `resource_reservations`). | `VERIFIED` |
| **7. FFmpeg Invocation & Child Supervision** | `server/providers/kinetic_portraiture.ts` (L636, L707, L900, L904, L914) & `server/providers/video_studio.ts` (L369, L497, L501, L512) | **DEFECT FOUND:** While `LivingCharacterProvider` was upgraded in Sprint 6.2.5 to use `runManagedChildProcess`, both `KineticPortraitureProvider` and `VideoStudioProvider` still invoke `ffmpeg` and Python overlay scripts using raw `execFileAsync` **without a timeout** (`timeoutMs`) and **without** `runManagedChildProcess` (`SIGTERM -> SIGKILL -> confirmed close`). Additionally, `composeTimeline` (L774–779) overrides `< 3` scenes with `getDefaultThreeScenes()` and truncates `> 3` scenes with `.slice(0, 3)`, even though `web/video_studio.tsx` starts with 2 scenes and supports 1–5 scenes. | `FAILED` |
| **8. Temporary Output Generation** | `server/providers/kinetic_portraiture.ts` (L615, L782–821, L961–967) | Writes temporary overlay PNGs and per-scene `scene_*.mp4` files inside `./data/storage/videos/` and unlinks them in `finally` blocks. | `VERIFIED` |
| **9. Final Output Handling & Validation** | `server/providers/video_studio.ts` (`validateComposedVideo` L166–247), `server/video_studio.ts` (`/kinetic/export` L420–495) | Runs `ffprobe` to verify existence, >1 KB size, video stream, expected `width`/`height`, `durationSec`, `fps`, `audio` (if requested), computes SHA-256, and verifies SHA-256 on disk before inserting into `character_videos` and updating `projects` to `COMPLETED`. | `VERIFIED` |
| **10. Job Completion / Failure Response** | `server/video_studio.ts` & `web/video_studio.tsx` | Returns HTTP `200`/`201` with probed metadata only after output file + SHA-256 verification. Errors return HTTP `400`/`404`/`500` and transition UI `renderJobStatus` to `'failed'`. | `VERIFIED` |
| **11. Reservation Release** | `server/runtime/resource_admission.ts` (`withResourceAdmission` L207–223) | `finally` releases reservation after work promise settles (unless `TERMINATION_UNCONFIRMED`). Because FFmpeg did not use `runManagedChildProcess`, an abrupt kill/timeout couldn't guarantee `TERMINATION_UNCONFIRMED` withholding until fixed. | `PARTIALLY_VERIFIED` |
| **12. Output File Retrieval** | `server/app.ts` (`handleSecureMediaAsset` L60–110) | Serves `/api/media/videos/:filename` cleanly with authenticated session check, tenant isolation, and path traversal guard; browser `<video controls src=...>` & `<a download>` retrieve the real MP4. | `VERIFIED` |

---

## 2. Differences Between Test Helpers and Production Export Path

1. **Audio Fallback Masked in `kinetic_portraiture_sprint5_8/5_9.test.ts`:** Tests pass `audioTrack: 'auravo_ambient_lounge'` which is missing from `data/storage/audio/`; `kinetic_portraiture.ts:838-843` silently falls back to the first `.mp3` in `data/storage/audio/` (`Best_Hindi_Love_Song...mp3`), rather than failing or using silent audio.
2. **Stale Fixture in `video_studio_sprint3.test.ts`:** Tests 6–16 in `server/test/video_studio_sprint3.test.ts` check `if (!hasRealAnim) return;` for `demo_aria_wave_sprint2_1.mp4` (absent on disk), causing those 11 subtests to return early as `PASS` without executing `VideoStudioProvider.composeVideo()`.
3. **Browser vs API:** `web/dist` was stale (`Nov 20`) after the Dec 1 pull until `npm run build` regenerated `web/dist/assets/index-sLFPpyfU.js`.

---

## 3. Targeted Defects Queued for Phase H Remediation

1. **Process Supervision & Bounded Timeout in `KineticPortraitureProvider` and `VideoStudioProvider`:** Route FFmpeg & Python child executions through `runManagedChildProcess` with bounded `timeoutMs`, `SIGTERM -> SIGKILL` escalation, confirmed `'close'` wait, and non-zero exit rejection.
2. **1–5 Scene Composition Support in `KineticPortraitureProvider.composeTimeline`:** Remove the hardcoded `< 3` override and `.slice(0, 3)` truncation so any `1..5` scenes configured in `web/video_studio.tsx` compose sequentially in exact scene order with transitions.
3. **Frontend Export URL Consistency (`web/video_studio.tsx`):** Prefer `exportedVideo?.video?.videoUrl || exportedVideo?.videoUrl || composedResult?.videoUrl` cleanly.

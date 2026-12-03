# Auravo Studio — Current State

**Last Updated:** `2026-12-02` (Sprint 7.3.1)

## 1. Implemented & Verified (Unit / Integration / Build Tested)

- **Authentication & Tenant Isolation** (`server/app.ts`, `server/authz.ts`, `server/admin_routes.ts`, `server/crud.ts`, `018_rbac_and_audit.sql`): Cookie-based `sid` sessions, RBAC (`ROOT_ADMIN`, `SYSTEM_ADMIN`, `TENANT_ADMIN`, `NORMAL_USER`), fail-closed Root Admin bootstrap (`scripts/bootstrap_root_admin.ts`), sanitized workspace `/api/capabilities`, `/api/admin/*` permission enforcement, `rbac_audit_logs`, and separated Creative Workspace vs Admin Console UI (`web/admin_console.tsx`). *(Automated RBAC/isolation tests pass; live Chrome screenshots pending Chrome DevTools connection.)*
- **SQLite Persistence & Migrations** (`server/db.ts`, `server/migrations/001`–`016`): Transactional migration runner with foreign keys enabled.
- **ResourceCoordinator & Ollama Lifecycle** (`server/coordinator/`): Strict mutual exclusion (`LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`), FIFO queue, fail-closed recovery, and Ollama residency verification/unloading.
- **Capability Detection & Fail-Closed Gating** (`server/runtime/capability_service.ts`, `model_manifest.ts`, `resource_admission.ts`): Hardware/RAM/disk/FFmpeg/Python/MPS probes and `localSdxlPortraitGeneration` gating.
- **Character Studio** (`web/character_studio.tsx`, `server/content_engine.ts`, `server/providers/character_gen.ts`): Character creation, library search/filter/compare/edit/delete, vector fallback (`AURAVO_LOCAL_VECTOR_V1`), and preview flow.
- **Connected Creative Workflow (`Sprint 7.3 / 7.3.1`)** (`server/runtime/connected_project.ts`, `server/connected_routes.ts`, `web/connected_workspace.tsx`): End-to-end project-centred workflow (`Brief -> Narration & Script -> Scenes & Story -> Characters -> Motion & Shots -> Video Prep`) backed by shared `projects` persistence, server-computed stage states (`NOT_STARTED`, `IN_PROGRESS`, `READY_FOR_REVIEW`, `APPROVED`, `PREPARATION_ONLY`), full downstream stale-state propagation with `POST /reconcile` (preserving user edits), optimistic concurrency (`revision` + `409 CONFLICT_STALE_REVISION`), atomic project + owned narration deletion (preserving shared characters), Character Library assignment/creation, motion preparation, and idempotent Video Studio preparation.
- **Adaptive Studio Foundation & Capability-Aware Planner (`Sprint 7.0 / 7.0.1`)** (`server/runtime/adaptive_planner.ts`, `server/runtime/project_portability.ts`, `server/adaptive_routes.ts`, `web/adaptive_studio.tsx`): Capability-driven profile classification (`ESSENTIAL`, `LIGHTWEIGHT`, `BALANCED`, `ADVANCED`) without arbitrary RAM thresholds, independent 8-operation readiness matrix (`project_editing`, `project_export`, `storyboard`, `narration_script`, `narration_audio`, `character_portrait_image`, `motion_generation`, `video_rendering`), low-disk save/export protection (`507 INSUFFICIENT_STORAGE`), `auravo.project.package/v1` portable project export/import (logical asset references only; cross-device worker execution remains future work).
- **Content & Narration Studio (`Sprint 7.1 / 7.1.1 / 7.1.2 / 7.1.2.1`)** (`web/narration_studio.tsx`, `server/narration_studio.ts`, `server/providers/narration_service.ts`, `server/providers/piper_tts.ts`, `017_narration_projects.sql`): Relevance-gated RAG context retrieval (`RELEVANT` / `LOW_RELEVANCE` / `NO_RELEVANT_CONTEXT`), local Ollama (`qwen2.5:1.5b`) script generation with deterministic fallback, separated content/formatting vs strict duration compliance validation, explicit script-approval gate, offline Piper TTS (`en_US-ljspeech-medium` Public Domain & `bn_BD-google-medium` CC BY-SA 4.0 / CMU), FFmpeg WAV/MP3/SRT post-production, saved project reopen/playback, and Video Studio handoff.
- **ComfyUI Application-Side Integration** (`server/providers/comfyui_adapter.ts`, `comfyui_workflows.ts`, `comfyui_image_job_service.ts`, `016_comfyui_jobs.sql`):
  - Loopback-only HTTP adapter (`Comfy-Org/ComfyUI >= 0.3.0` contract).
  - Allowlisted, versioned, SHA-256-fingerprinted workflow templates (`sdxl_portrait_v1`, `sdxl_lightning_portrait_v1`, `sdxl_ipadapter_plus_face_v1`).
  - Durable SQLite job state (`QUEUED`, `PREPARING`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`), restart recovery (`INTERRUPTED_BY_RESTART`), duplicate-submission idempotency, scoped cancellation with post-cancel `/queue` verification, and structural PNG/JPEG/WebP output validation.
  - Tested on Office Mac using fake transports (`108` passed, `0` failed, `1` opt-in live Ollama test skipped).
- **Video & Motion Studios (Tier 1 Core)** (`server/video_studio.ts`, `server/motion_studio.ts`, `kinetic_portraiture.ts`): Deterministic FFmpeg `1080x1920` multi-scene composition, MP4 export, and project persistence.

## 2. Implemented — Awaiting Home-Mac Validation

- **Real ComfyUI SDXL Inference (`Sprint 6.6.0`):** Application-side code is ready, but real ComfyUI installation, SHA-256 weight verification, `1024x1024` MPS latency/memory benchmarking, and portrait identity consistency (`IP-Adapter-Plus-Face` without InsightFace) are **not yet validated** on the 18 GB Home M3 Pro.
- **Portable Projects & Cross-Device Handoff (`Sprint 7.4`):** Implemented `auravo.project.package/v2` (with `v1` import compatibility, gzip `.auravo-pkg.json.gz` bundling, SHA-256 + magic-byte + symlink + decompression-bomb guards, pre-import inspection, duplicate/revision conflict detection, destination capability reassessment, and explicit `ResourceCoordinator`-locked deferred task resumption + restart recovery) and verified via automated + same-machine Office-Mac round-trip tests. Physical transfer & deferred SDXL resumption on the 18 GB Home M3 Pro remain **pending Home-Mac validation**.

## 3. Experimental / Deprecated

- **2D Facial & Body Warp Prototypes** (`server/scripts/generate_facial_motion.py`, `generate_motion.py`): Deprecated for photorealistic quality following Sprint 6.1.4 visual evaluation.
- **Legacy Remote GPU Worker & Colab/Kaggle Notebooks** (`ai_worker/`, `scripts/colab_dance_diffusion_server.*`, `scripts/Auravo_Studio_Dance_Worker_*.ipynb`): Legacy external T4 tunnel workflow; superseded by local-first Tier 1/Tier 2 architecture.

## 4. Approved Future Direction (Not Yet Implemented)

- **Adaptive Studio (`Sprint 7.0+`):** Profile-based execution (`Essential`, `Lightweight`, `Balanced`, `Advanced`), Lightweight Story Studio, scene/storyboard planning, and deferred generation — documented in [`docs/ADAPTIVE_STUDIO.md`](./ADAPTIVE_STUDIO.md).

## 5. Machine Responsibilities & Known Baseline Notes

- **Office Mac (M1, 8 GB):** Tier 1 core development, fake-transport testing, Vite builds. No model downloads or neural inference.
- **Home Mac (M3 Pro, 18 GB):** Live ComfyUI + SDXL inference and visual acceptance (follow [`docs/sprint6_5_5_evidence/home_mac_handoff.md`](./sprint6_5_5_evidence/home_mac_handoff.md)).
- **Pre-existing `tsc --noEmit` Baseline:** 3 pre-existing type errors exist in untouched files (`server/providers/living_character.ts:348`, `server/video_studio.ts:267`, `server/video_studio.ts:351`).
- **Pre-existing `experiments_api.test.ts:160`:** Fails with `404` on Office Mac because `phase2b_2/persona_b_latin.png` (`1,340,421` bytes) is an optional Home-Mac experiment artifact not present on the 8 GB Office Mac.

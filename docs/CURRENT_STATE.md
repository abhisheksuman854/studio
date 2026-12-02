# Auravo Studio — Current State

**Last Updated:** `2026-12-02` (Sprint 6.6.1 Phase B)

## 1. Implemented & Verified (Unit / Integration / Build Tested)

- **Authentication & Tenant Isolation** (`server/app.ts`, `server/crud.ts`): Cookie-based `sid` sessions, single-owner registration, per-tenant ownership checks on brands, characters, animations, videos, projects, ComfyUI jobs, and `/api/media/*` assets.
- **SQLite Persistence & Migrations** (`server/db.ts`, `server/migrations/001`–`016`): Transactional migration runner with foreign keys enabled.
- **ResourceCoordinator & Ollama Lifecycle** (`server/coordinator/`): Strict mutual exclusion (`LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`), FIFO queue, fail-closed recovery, and Ollama residency verification/unloading.
- **Capability Detection & Fail-Closed Gating** (`server/runtime/capability_service.ts`, `model_manifest.ts`, `resource_admission.ts`): Hardware/RAM/disk/FFmpeg/Python/MPS probes and `localSdxlPortraitGeneration` gating.
- **Character Studio** (`web/character_studio.tsx`, `server/content_engine.ts`, `server/providers/character_gen.ts`): Character creation, library search/filter/compare/edit/delete, vector fallback (`AURAVO_LOCAL_VECTOR_V1`), and preview flow.
- **ComfyUI Application-Side Integration** (`server/providers/comfyui_adapter.ts`, `comfyui_workflows.ts`, `comfyui_image_job_service.ts`, `016_comfyui_jobs.sql`):
  - Loopback-only HTTP adapter (`Comfy-Org/ComfyUI >= 0.3.0` contract).
  - Allowlisted, versioned, SHA-256-fingerprinted workflow templates (`sdxl_portrait_v1`, `sdxl_lightning_portrait_v1`, `sdxl_ipadapter_plus_face_v1`).
  - Durable SQLite job state (`QUEUED`, `PREPARING`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`), restart recovery (`INTERRUPTED_BY_RESTART`), duplicate-submission idempotency, scoped cancellation with post-cancel `/queue` verification, and structural PNG/JPEG/WebP output validation.
  - Tested on Office Mac using fake transports (`108` passed, `0` failed, `1` opt-in live Ollama test skipped).
- **Video & Motion Studios (Tier 1 Core)** (`server/video_studio.ts`, `server/motion_studio.ts`, `kinetic_portraiture.ts`): Deterministic FFmpeg `1080x1920` multi-scene composition, MP4 export, and project persistence.

## 2. Implemented — Awaiting Home-Mac Validation

- **Real ComfyUI SDXL Inference (`Sprint 6.6.0`):** Application-side code is ready, but real ComfyUI installation, SHA-256 weight verification, `1024x1024` MPS latency/memory benchmarking, and portrait identity consistency (`IP-Adapter-Plus-Face` without InsightFace) are **not yet validated** on the 18 GB Home M3 Pro.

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

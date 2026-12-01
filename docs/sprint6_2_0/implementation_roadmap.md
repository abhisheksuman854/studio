# Prioritised Implementation Roadmap

This roadmap prioritises **delivering one convincing animated fictional character** at `$0.00` monetary cost before expanding to multiple characters or presets, without depending on unapproved model downloads.

---

## Phase 1: Architecture Consolidation & 2D Deformation Deprecation
- **Objective:** Stop spending cycles on `grid_sample` pixel-warping, introduce the `AnimationProvider` contract, and implement the SHA-256-bound Portrait Suitability Gate (adapted from Repo A).
- **Existing Components Reused:** `server/providers/character_gen.ts`, `server/providers/video_studio.ts`, `server/providers/tts.ts`, `web/main.tsx`, `web/product_views.tsx`.
- **Components to Build:**
  - `server/providers/animation_provider.ts` (unified capability & hardware-declaration interface).
  - `character_animation_reviews` SQLite migration (binding `characterId`, `portraitSha256`, `providerId`, `modelRevision`, `previewSha256`, `acceptedAt`).
  - Consolidate `dance_motion.ts` and `face_animator.ts` fallback camera presets into `kinetic_portraiture.ts` / `video_studio.ts`.
- **External Dependencies / Model Requirements:** None.
- **Licensing / Hardware Blockers:** None.
- **Acceptance Evidence:** Typecheck + unit tests proving unsuitable/unreviewed portraits cannot bypass the suitability gate; clean `static_kinetic` Video Studio render.
- **Estimated Complexity:** Medium (3–5 days).
- **Dependencies:** None (Entry Phase).

---

## Phase 2: Bounded M3 Pro Lightweight Neural Portrait Feasibility Spike
- **Objective:** Evaluate whether a **non-diffusion, lightweight (<1.5 GB weights, <4 GB peak memory) neural portrait engine** (specifically **LivePortrait** via PyTorch MPS/ONNX or **SadTalker** MPS) can animate **one single character (`Aria Dev`)** convincingly on the M3 Pro 18GB at `$0.00`.
- **Existing Components Reused:** `server/providers/character_gen.ts` (`Aria Dev` portrait), `server/providers/tts.ts`, `server/providers/animation_provider.ts`.
- **Components to Build:** Isolated benchmark script (only after explicit user approval of model weights & licence check).
- **External Dependencies / Model Requirements:** Requires explicit weight-licence audit (e.g., LivePortrait MIT code + InsightFace/RetinaFace commercial weight verification) and user approval before any download.
- **Licensing Blockers:** Must verify face-detector/landmark weights do not carry non-commercial restrictions before adoption.
- **Hardware Blockers:** Must fit within `<= 6 GB` unified memory peak and complete a 3-second clip in `< 60 seconds` on M3 Pro 18GB without swap thrashing.
- **Acceptance Evidence:** One 3-second `Aria Dev` MP4 visually inspected for natural eye blinks, head rotation, and lip movement without 2D rubber distortion, plus `memory_profiler` / MPS peak memory log.
- **Estimated Complexity:** Medium-High (4–6 days).
- **Dependencies:** Depends on Phase 1 provider abstraction + explicit model download approval.

---

## Phase 3: Engine-Agnostic Story & Scene Timeline Schema
- **Objective:** Introduce a structured scene/timeline JSON representation (inspired by Repo A `generationApproval.ts` and Repo C `synctoon`) separating script, emotion, gaze, duration, and transitions from the rendering backend.
- **Existing Components Reused:** `server/providers/video_studio.ts`, `server/providers/kinetic_portraiture.ts`, `web/product_views.tsx`.
- **Components to Build:** Structured `SceneTimeline` schema, optimistic revision locking, and multi-scene FFmpeg assembly.
- **External Dependencies / Model Requirements:** None.
- **Acceptance Evidence:** End-to-end multi-scene tutorial/story MP4 exported from a single structured timeline JSON.
- **Estimated Complexity:** Medium (4–5 days).
- **Dependencies:** Phase 1.

---

## Phase 4: Optional Bring-Your-Own-GPU (`EchoMimicV3` Apache-2.0) Adapter
- **Objective:** For users who connect an external free/owned CUDA GPU (e.g., 12 GB+ NVIDIA GPU), provide an adapter for **`EchoMimicV3`** (`Apache-2.0` code & weights) implementing the Phase 1 `AnimationProvider` contract.
- **Existing Components Reused:** `server/providers/neural_dance.ts` async job/streaming pattern + Phase 1 Suitability Gate.
- **Licensing / Hardware Blockers:** Requires external NVIDIA CUDA >= 12.1 (12 GB+ VRAM); never assumed for local M3 Pro execution.
- **Estimated Complexity:** Medium (3–4 days).
- **Dependencies:** Phase 1 & Phase 2.

# Recommended Implementation Roadmap — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`  
**Condition:** Zero implementation performed in Sprint 6.4.2. Each future sprint below must pass an explicit gate before spending disk, RAM, or engineering effort on the next stage.

---

## Phase Overview (Zero-Cost Incremental Staging)

| Phase | Proposed Sprint | Target Scope | Primary Machine | Exit / Acceptance Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0 (Prerequisites)** | **Sprint 6.5.0** — Local Provenance & Capability Cleanup | Fix missing `LICENSE.md` in local `SDXL-Lightning` / `SDXL Base 1.0` cache; align `capability_service.ts` manifests; free disk check on M1; preserve Tier 1 stability. | Home M3 Pro 18 GB (+ M1 8 GB Tier 1 verification) | `/api/capabilities` cleanly reports `AVAILABLE` for cached SDXL-Lightning on M3 Pro & `UNAVAILABLE_HARDWARE` on M1; all existing unit/export tests pass (`0` regressions). |
| **Phase 1 (Core Headless Worker)** | **Sprint 6.5.1** — Loopback ComfyUI Adapter & Portrait Consistency | Isolated `ComfyUI` subprocess (`127.0.0.1:8188`, `--disable-api-nodes`, no Manager); `FLUX.1 [schnell]` Q4 GGUF + `T5-XXL` Q4 + `h94/IP-Adapter-Plus-Face` (`Apache-2.0`, OpenCLIP); serialize via `ResourceCoordinator`. | Home M3 Pro 18 GB (141.5 GiB free disk) | Generate 3 consistent multi-scene keyframes of one fictional character (`Priya`/`Ananya`-style) at `< 30s`/image within 18 GB unified memory (`0` OOM, `< 500 MB` swap); verified no InsightFace weights present. |
| **Phase 2 (Indic & Multilingual Voice)** | **Sprint 6.5.2** — Zero-Cost Local Multilingual TTS (`EN` + `HI` + `BN`) | Benchmark and wire `Kokoro-82M` (`EN/HI`) + `ai4bharat/indic-parler-tts` (`BN/HI/EN`) behind `AudioProvider` under `AUDIO_PROCESSING` reservation, keeping macOS `say` as offline fallback. | Home M3 Pro 18 GB (and `Kokoro-82M` spike on M1 8 GB if disk freed) | Native `.wav`/`.mp3` spoken audio generated offline in **English**, **Hindi**, and **Bengali** with clean Devanagari/Bengali pronunciation and Audio+Video muxing verified in `Video Studio`. |
| **Phase 3 (Bounded AI Video Spike)** | **Sprint 6.5.3** — Bounded ComfyUI Motion Evaluation (`Wan2.1-1.3B` vs `AnimateDiff-SD1.5`) | Test 16–33 frame `480p`/`512x512` generation with `Wan2.1-T2V-1.3B` / `Wan2.1-Fun-1.3B-InP` (`Apache-2.0`) and `AnimateDiff-SD1.5 + DWPose` (`Apache-2.0`); integrate passing clips cleanly as Video Studio scene clips. | Home M3 Pro 18 GB **ONLY** | Strict pass/fail visual & latency gate: measure wall-clock seconds/clip, peak RSS/swap, and character identity drift. **If > 5 min/2s clip or severe face drift, reject local 3D video diffusion cleanly** and route clips via Tier 1 Kinetic + Phase 1 multi-pose keyframes. |
| **Phase 4 (Optional Future Living Portrait)** | **Sprint 6.5.4+** — Non-InsightFace Portrait Animation Spike (`Conditional`) | *Only if Phase 1+3 justify it:* evaluate clean-room `MediaPipe` (`Apache-2.0`) + `LivePortrait` MIT weights (removing InsightFace cleanly) OR defer neural talking-head acting until optional CUDA hardware is available. | >= 18 GB M-series (or external Linux CUDA if acquired later) | Legal clearance (`0` InsightFace files) + measurable blink/mouth visual acceptance gate (no repetition of 2D `grid_sample` failures). |

---

## Explicit "Do NOT Build / Do NOT Pursue" List

1. **DO NOT resume tuning `server/scripts/generate_motion.py` or `generate_facial_motion.py` (2D `grid_sample`)**: Proven architecturally incapable of natural blinks or mouth opening (Sprints 6.1.4, 6.2.0, 6.2.2). Retain read-only legacy compatibility only.
2. **DO NOT attempt `Wan2.1-I2V-14B`, `HunyuanVideo 13B`, `LTX-2 22B`, or `SDXL + AnimateDiff` on M3 Pro 18 GB**: Unified memory physics prohibit `>= 14B` video diffusion locally (`NOT_SUPPORTED`).
3. **DO NOT copy code from `ajoesoft/ai0-video-creator` (`BSL 1.1`) or `Rajabeta-ai/katha-reels` (Unlicensed / Paid APIs)**: Strictly off-limits for commercial Auravo code.
4. **DO NOT adopt `InstantID`, `PuLID`, `IP-Adapter-FaceID`, `LivePortrait` default (`InsightFace`), `SadTalker` (`BFM`), `FLUX.1-dev`, or `Coqui XTTS-v2`**: Non-commercial weight restrictions invalidate commercial product legality.
5. **DO NOT drop 8 GB M1 support silently**: Maintain crisp Tier 1 capability separation (`UNAVAILABLE_HARDWARE` badges via `/api/capabilities`) so Office M1 stays fast and reliable for Video Studio composition, Projects, and Kinetic Portraiture.

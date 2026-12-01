# Implementation Roadmap (Sprint 6.2.2)

## Phase 1 — Cross-Machine Foundation (Next Recommended Sprint, Tier 1 Safe)
1. **Runtime Capability Endpoint (`GET /api/capabilities`):** Probe OS, RAM, swap/disk headroom, FFmpeg, Python, PyTorch MPS/CUDA, and local model presence without loading weights.
2. **Unify `ResourceCoordinator` Wiring:** Fix `motion_gen.ts` and `video_studio.ts` to call `coordinator.acquire(...)` (instead of `requestReservation(...)`), and add `CPU_VIDEO_RENDER` / `SDXL` reservations to `kinetic_portraiture.ts` and `character_gen.ts`.
3. **Remove Hardcoded Developer Paths:** Replace hardcoded `/Users/abhisheksuman/...` paths in `character_gen.ts` and `living_character.ts` with configurable environment/discovery paths.
4. **Frontend Capability Gating & Portability:** Update `web/product_views.tsx` to read `/api/capabilities`, disable unavailable Tier 2 actions with clear reasons (`UNAVAILABLE_HARDWARE` / `UNAVAILABLE_MODEL`), and keep saved assets playable across machines.

## Phase 2 — Optional Tier 2 Neural Portrait Provider (Requires Separate Authorization & >=16 GB Host)
1. **Quarantine 2D `grid_sample` Blink:** Mark `LivingCharacterProvider` as deprecated/experimental; stop 2D warping parameter tuning.
2. **Home M3 Pro (18 GB) Baseline Audit:** Measure available disk, swap, and Python environment on the 18 GB M3 Pro.
3. **Permissive Detector Prototype (Only After Explicit Download Authorization):** Evaluate `LivePortrait` (MIT) with MediaPipe/YuNet (replacing non-commercial InsightFace `buffalo_l`) on Tier 2 hardware.

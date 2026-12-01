# Final Decision Report — Product Sprint 6.2.2
## Cross-Machine Runtime Architecture & Hardware Compatibility Specification

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.2.2`  
**Final Status:** `ARCHITECTURE_SPECIFICATION_ACCEPTED`  
**Git Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Monetary Cost:** ₹0 / $0.00 (no code, package, model, or database modifications made)

---

## Explicit Answers to Stage K Questions

1. **Minimum supported hardware for Auravo's core product (Tier 1):** 8 GB RAM, 4+ CPU cores, >= 5 GB free disk space, FFmpeg `6.x+` (or `8.x`). Supports Character Library, Vector Character generation, Motion Studio, Kinetic Portraiture, and Video Studio FFmpeg export.
2. **Recommended hardware for enhanced local generation (Tier 2):** >= 16 GB unified memory (Apple Silicon MPS) or >= 8 GB discrete VRAM (NVIDIA CUDA) + 16 GB system RAM, >= 20 GB free SSD space, Python `3.10–3.11`.
3. **Should neural portrait animation be optional?** **Yes.** It must be an optional `PortraitAnimationProvider` gated by runtime hardware, model, and licence checks — never a mandatory core dependency.
4. **Should Auravo support different inference providers?** **Yes.** Behind `CharacterGenerationProvider`, `PortraitAnimationProvider`, `MotionGenerationProvider`, `VideoCompositionProvider`, and `AudioProvider` contracts.
5. **How should Auravo handle machines without compatible GPUs?** Detect `gpuBackend` and `availableRamBytes` via `GET /api/capabilities`, mark GPU-only Tier 2 features `UNAVAILABLE_HARDWARE`, and route users cleanly to Tier 1 FFmpeg Kinetic Portraiture and Vector/existing portrait workflows.
6. **Can the office M1 remain a supported machine for core Auravo workflows?** **Yes**, for Tier 1 core workflows (Character Library, Kinetic Portraiture, FFmpeg Video Studio), provided >= 5 GB free disk space is maintained (currently at `2.1 GiB` free / `3.11 GB` swap). It is **not** supported for local neural portrait animation.
7. **What additional capabilities can the home M3 Pro (18 GB) support?** Potentially Tier 2 local SDXL portrait generation and optional `LivePortrait` MPS inference (~9–11 GB footprint), **pending** direct measurement of its disk/Python environment, memory-pressure gating, and InsightFace replacement.
8. **What is required for customer project portability?** Relative asset paths, SHA-256 checksums, `provenance` metadata in `projects`/`characters`/`character_animations`, and UI graceful degradation so saved PNGs/MP4s remain editable/exportable even when their original generator model is absent.
9. **Which existing components need architectural changes?** `server/app.ts` (add `/api/capabilities`), `server/providers/character_gen.ts` & `living_character.ts` (remove hardcoded `/Users/abhisheksuman/...` paths), `motion_gen.ts` & `video_studio.ts` (align `coordinator.acquire(...)` calls), and `web/product_views.tsx` (capability-driven UI gating).
10. **Which components should remain unchanged?** `data/studio.db` core schema, `server/providers/kinetic_portraiture.ts` FFmpeg pipeline, `server/providers/video_studio.ts` composition core, and `server/coordinator/coordinator.ts` reservation state machine.
11. **What are the actual blockers to natural blinking?** (a) 2D `grid_sample` cannot synthesize occluded upper-eyelid skin, causing eyebrow smearing and seams (`Sprint 6.1.4`); (b) neural alternatives are blocked on the 8 GB M1 by RAM/disk limits, and commercially blocked by non-commercial weights (`insightface` `buffalo_l` in LivePortrait; `BFM_model_front.mat` in SadTalker).
12. **What should the next implementation sprint deliver?** Phase 1 Cross-Machine Foundation: `GET /api/capabilities`, unified `ResourceCoordinator` admission, removal of hardcoded developer paths, and UI capability gating — without downloading models or reviving 2D blink tuning.

---

## Repository Preservation Verification

- **Git HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878`
- **Database Integrity (`data/studio.db`):** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations.
- **Git Status:** No existing tracked source files, package manifests, or database files were modified during Sprint 6.2.2; only `docs/sprint6_2_2_evidence/` (11 specification deliverables) was created.

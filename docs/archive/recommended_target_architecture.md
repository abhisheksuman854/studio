# Recommended Target Architecture (Sprint 6.2.2)

## 1. Architecture Diagram (Existing vs. Proposed)

```mermaid
flowchart TD
    UI["Frontend Studios: web/product_views.tsx (Existing + Proposed Capability Gating)"]
    API["Backend Express API: server/app.ts, motion_studio.ts, video_studio.ts (Existing)"]
    CAP["Proposed: Capability Detection Service (GET /api/capabilities)"]
    REG["Proposed: Provider Registry & Licence Gate"]
    COORD["Resource Coordinator: server/coordinator/coordinator.ts (Existing, needs unified wiring)"]
    MREG["Proposed: Model & Dependency Registry"]
    DB["SQLite Persistence: data/studio.db (Existing + Provenance Metadata)"]
    FF["FFmpeg Kinetic & Video Composition: kinetic_portraiture.ts, video_studio.ts (Existing Tier 1 Core)"]
    MOT["Motion Worker: motion_gen.ts + generate_motion.py (Existing)"]
    SDXL["Optional Tier 2 SDXL Worker: character_gen.ts (Existing, needs portability)"]
    NEURAL["Proposed Optional Tier 2/3 Neural Portrait Provider (e.g., LivePortrait + Permissive Detector)"]

    UI --> API
    UI --> CAP
    API --> CAP
    API --> REG
    REG --> MREG
    REG --> COORD
    COORD --> DB
    API --> DB
    REG --> FF
    REG --> MOT
    REG --> SDXL
    REG --> NEURAL
```

## 2. Existing Components to Preserve vs. Proposed Additions

- **Preserve Unchanged (Core Tier 1):** `data/studio.db` core tables, `server/providers/kinetic_portraiture.ts`, `server/providers/video_studio.ts`, `server/providers/character_gen.ts` (`AURAVO_LOCAL_VECTOR_V1` fallback), `server/coordinator/coordinator.ts` core state machine.
- **Proposed Additions:**
  1. `GET /api/capabilities` service probing OS, RAM, swap, disk, FFmpeg, Python, MPS/CUDA, and model manifests.
  2. `ProviderRegistry` enforcing `ProviderDescriptor` metadata and `LicenceClass` gates.
  3. Unified `coordinator.acquire(...)` wiring across `character_gen.ts`, `motion_gen.ts`, `video_studio.ts`, and `kinetic_portraiture.ts`.
  4. Non-blocking frontend capability badges and graceful degradation on `web/product_views.tsx`.

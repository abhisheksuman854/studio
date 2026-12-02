# Auravo Studio — System Architecture

## 1. High-Level Component Map

```mermaid
flowchart TD
    UI["React + Vite Frontend (web/*.tsx)"] -->|Cookie Auth / JSON API| API["Express Server (server/app.ts)"]
    API --> CE["Content & Character Engine (server/content_engine.ts)"]
    API --> MS["Motion Studio (server/motion_studio.ts)"]
    API --> VS["Video Studio (server/video_studio.ts)"]
    API --> CAP["CapabilityService (server/runtime/capability_service.ts)"]

    CE --> CG["CharacterGeneratorProvider (server/providers/character_gen.ts)"]
    CE --> CJ["ComfyUIImageJobService (server/providers/comfyui_image_job_service.ts)"]
    CJ --> WF["Workflow Validator (server/providers/comfyui_workflows.ts)"]
    CJ --> CA["ComfyUIAdapter (server/providers/comfyui_adapter.ts)"]
    CA -->|Loopback HTTP 127.0.0.1:8188| COMFY["External ComfyUI Worker (Separate Process)"]

    CG --> COORD["ResourceCoordinator (server/coordinator/coordinator.ts)"]
    CJ --> COORD
    MS --> COORD
    VS --> COORD
    COORD --> OLLAMA["OllamaLifecycle (server/coordinator/ollama_lifecycle.ts)"]

    API --> DB["SQLite (data/studio.db via better-sqlite3)"]
    CJ --> DB
    COORD --> DB
    API --> STORE["Local Media Storage (data/storage/)"]
```

## 2. Backend Entry Points & Persistence

- **`server/index.ts` / `server/app.ts`:** Boots Express, enforces JSON-only mutations, cookie session auth (`sid` -> `sessions` table), `/api/capabilities`, `/api/media/:folder/:filename`, and mounts feature routers.
- **SQLite (`server/db.ts`, `server/migrations/001`–`016`):** Single-file SQLite database (`data/studio.db`) with `foreign_keys = ON` and transactional migration tracking (`_migrations`).

## 3. ResourceCoordinator & Mutual Exclusion

- `ResourceCoordinator` (`server/coordinator/coordinator.ts`) and `ResourceCompatibilityPolicy` (`server/coordinator/policy.ts`) enforce strict serialization across `LLM`, `SDXL`, `CPU_VIDEO_RENDER`, and `AUDIO_PROCESSING`.
- Acquiring `SDXL` drains/unloads any active `LLM` (Ollama) residency before admitting image generation and blocks concurrent `LLM` requests until the `SDXL` reservation is released in `finally`.

## 4. ComfyUI Image Generation Pipeline

- **Adapter (`comfyui_adapter.ts`):** Loopback-only HTTP client (`127.0.0.1`, `localhost`, `::1`) with injectable `ComfyUITransport`, health checks (`/system_stats`), prompt submission (`/prompt`), queue/history polling (`/queue`, `/history/:id`), safe `/view` download, and `prompt_id`-scoped cancellation (`/interrupt` or `/queue` delete).
- **Workflow & Output Validation (`comfyui_workflows.ts`):** Builds only repository-owned templates (`sdxl_portrait_v1`, `sdxl_lightning_portrait_v1`, `sdxl_ipadapter_plus_face_v1`), enforces node/slot allowlists and approved checkpoint/VAE filenames, computes canonical `workflowSha256`, and validates output PNG/JPEG/WebP structure and pixel ceilings before disk write.
- **Durable Job Orchestration (`comfyui_image_job_service.ts`, `016_comfyui_jobs.sql`):** Persists `QUEUED -> PREPARING -> RUNNING -> COMPLETED | FAILED | CANCELLED`, recovers interrupted jobs as `FAILED (INTERRUPTED_BY_RESTART)` on startup, and prevents duplicate submission via unique `(ownerId, generationRequestId)`.

## 5. Tier 1 Video & Motion Pipelines

- `VideoStudioProvider` and `KineticPortraitureProvider` render `1080x1920` MP4s locally via FFmpeg subprocesses (`runManagedChildProcess`), with zero neural GPU requirement.

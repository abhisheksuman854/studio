# Auravo Studio — Architectural Decisions

1. **Local-First, Strictly $0.00 Policy** (`Active`): All core and Tier 2 features must operate at `$0.00 / ₹0` without paid APIs, cloud GPUs, or subscriptions.
2. **ResourceCoordinator Mutual Exclusion** (`Active`, `server/coordinator/`): On 18 GB unified-memory Macs, `LLM` (Ollama), `SDXL`, `CPU_VIDEO_RENDER`, and `AUDIO_PROCESSING` are strictly serialized via SQLite-backed reservations so Ollama unloads before SDXL/ComfyUI runs.
3. **ComfyUI as a Separately Managed Loopback Worker** (`Active`, `Sprint 6.5.3`–`6.5.5`): Run `Comfy-Org/ComfyUI >= 0.3.0` (`GPL-3.0`) out-of-process on `127.0.0.1:8188` rather than bundling it or building a custom Python diffusion server.
4. **Zero-InsightFace Policy** (`Active`, `Sprint 6.5.2`): Exclude InsightFace (`buffalo_l`, `antelopev2`) and adapters depending on it (`IP-Adapter-FaceID`, `InstantID`, `PuLID`, `PhotoMaker`) due to non-commercial weight restrictions; evaluate `IP-Adapter-Plus-Face ViT-H` (`Apache-2.0`) + permissive face crop instead.
5. **Repository-Owned Allowlisted Workflows** (`Active`, `Sprint 6.5.3`–`6.5.4`): Reject arbitrary user workflow JSON; only execute versioned, SHA-256-fingerprinted templates with approved model filenames.
6. **Durable SQLite Job Persistence & Fail-Closed Restart Recovery** (`Active`, `Sprint 6.5.4`, `016_comfyui_jobs.sql`): Persist ComfyUI job metadata in SQLite, mark interrupted jobs `FAILED (INTERRUPTED_BY_RESTART)` on startup, and prevent duplicate submission via `(ownerId, generationRequestId)`.
7. **Adaptive Studio Shared Project Direction** (`Proposed`, `Sprint 7.0+`): Support profile-based workflows (`Essential` -> `Advanced`) and deferred heavy rendering across 8 GB and 18 GB+ machines.

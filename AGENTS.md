# AGENTS.md — Auravo Studio Coding Agent Rules

Read [`docs/CURRENT_STATE.md`](./docs/CURRENT_STATE.md) before starting any task, and consult the relevant file under `docs/` before changing architecture or workflows.

## Non-Negotiable Rules

1. **Strict $0.00 / ₹0 Policy:** Never introduce paid APIs, cloud GPUs, hosted inference, subscriptions, or paid trials.
2. **Preserve Existing Architecture:** Reuse `ResourceCoordinator` (`server/coordinator/coordinator.ts`), `CapabilityService` (`server/runtime/capability_service.ts`), and existing Express/SQLite patterns. Do not create duplicate coordinators or job systems.
3. **Tenant Isolation & Auth:** Every route under `/api` (except explicit auth/health/capabilities) requires session auth (`sid` cookie -> `uid(req)`). Always scope SQLite queries, job reads/cancels, and `/api/media/*` assets by `ownerId`.
4. **Resource Exclusivity:** Heavy local workloads (`LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`) must acquire an exclusive `ResourceCoordinator` reservation and release it in `finally`. Never run Ollama and SDXL/ComfyUI concurrently on 18 GB unified memory.
5. **Model Provenance & Licence Gates:**
   - Check [`docs/AI_MODELS_AND_LICENCES.md`](./docs/AI_MODELS_AND_LICENCES.md) and `server/manifests/approved_models.json` before adding models.
   - **Never** add InsightFace (`buffalo_l`, `antelopev2`), `IP-Adapter-FaceID`, `InstantID`, `PuLID`, `PhotoMaker`, `FLUX.1-dev`, or `SDXL-Turbo` (non-commercial restrictions).
6. **ComfyUI Security Boundary:**
   - Enforce loopback-only URLs (`127.0.0.1`, `localhost`, `::1`).
   - Only submit repository-owned allowlisted workflow templates (`server/providers/comfyui_workflows.ts`). Never accept arbitrary user workflow JSON or third-party custom nodes.
7. **Hardware & Machine Discipline:**
   - **Office Mac (M1, 8 GB):** Tier 1 development, unit tests with fake transports, and builds only. Never download large model weights or run neural inference on the 8 GB Office Mac.
   - **Home Mac (M3 Pro, 18 GB):** Real ComfyUI/SDXL inference and visual benchmarks.
8. **Testing & Verification:**
   - Run relevant `npx tsx --test ...` suites (under Node `v20.x`) and `npm run build` after changes.
   - Do not modify active `data/studio.db` during tests; use `:memory:` or temp directories.
   - Report exact test/typecheck results honestly, distinguishing pre-existing errors from new ones.
9. **Dependencies & Documentation:** Do not add npm/Python dependencies unless strictly necessary and $0. Keep `docs/CURRENT_STATE.md` and affected `docs/*.md` accurate when behavior changes.

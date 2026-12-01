# Auravo Integration Architecture — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`  
**Design Principle:** Keep Auravo's existing Express/TypeScript/SQLite/React control plane and FFmpeg Video Studio as the product backbone; integrate ComfyUI strictly as an **optional, process-isolated Tier 2 headless worker**, orchestrated sequentially through `ResourceCoordinator` and gated through `/api/capabilities`.

---

## 1. End-to-End Target Architecture (`M3 Pro 18 GB` + Graceful `M1 8 GB` Degradation)

```
+-------------------------------------------------------------------------+
| React UI (web/main.tsx, web/character_studio.tsx, web/video_studio.tsx) |
|  - Capability-driven badges via GET /api/capabilities (useAuravoCaps)   |
|  - Tier 1 (always enabled): Projects, Characters, Kinetic, Video Studio |
|  - Tier 2 (gated): ComfyUI Portrait / Consistency / Audio / Spike Video |
+------------------------------------+------------------------------------+
                                     | HTTP REST + SSE
+------------------------------------v------------------------------------+
| Auravo Express Backend & Auth/Tenant Control Plane (server/app.ts)      |
|  - Owner/Brand isolation, SQLite data/studio.db, Job state machine      |
|  - GET /api/capabilities -> hardware + venv + cache + ComfyUI probes    |
+------------------------------------+------------------------------------+
                                     | Acquires exclusive lock per phase
+------------------------------------v------------------------------------+
| Serialized ResourceCoordinator + Headroom Guard (server/coordinator/)   |
|  ResourceType: LLM | SDXL | COMFYUI_WORKFLOW | TTS_AUDIO | CPU_VIDEO    |
|  Strict mutual exclusion on Apple Silicon UMA; Ollama keep_alive:0 sync |
+------+-----------------------------+----------------------------+-------+
       |                             |                            |
       v                             v                            v
+--------------+        +-------------------------+      +----------------+
| Ollama Local |        | Optional Headless       |      | Local Audio    |
| 127.0.0.1    |        | ComfyUI Sidecar Worker  |      | Worker (CLI)   |
| :11434 (MIT) |        | 127.0.0.1:8188 (GPLv3)  |      | - Kokoro-82M   |
| - qwen2.5    |        | Flags:                  |      |   (Apache-2.0) |
|   :1.5b      |        |  --listen 127.0.0.1     |      | - Indic Parler |
| - moondream2 |        |  --disable-auto-launch  |      |   (Apache-2.0) |
|              |        |  --disable-api-nodes    |      | - macOS say    |
+--------------+        +------------+------------+      |   (fallback)   |
                                     | HTTP /prompt, /history, /view, /ws
                                     | File copy + SHA-256 verification
                        +------------v------------+
                        | Auravo Storage & FFmpeg |
                        | Video Studio Compositor |
                        | (kinetic_portraiture.ts |
                        |  & video_studio.ts)     |
                        +-------------------------+
```

---

## 2. Clean Mapping onto Existing Auravo Modules

### 2.1 Capability Service (`server/runtime/capability_service.ts`)
- Retain the 9 existing capability contracts and extend `evaluateCapabilitiesFromSnapshot()` with non-breaking optional probes:
  - `comfyUiWorker`: `UNAVAILABLE_DEPENDENCY` unless ComfyUI runtime directory & pinned workflow manifests exist locally; checks loopback bind (`127.0.0.1:8188`) and `--disable-api-nodes`.
  - `localTtsMultilingual`: reports `say` fallback (`AVAILABLE_WITH_LIMITATIONS`), `kokoro82m` (`EN/HI`), and `indicParlerTts` (`EN/HI/BN`) presence/licences.
  - Fix local SDXL snapshot `licenceStatus: 'UNVERIFIED'` check by storing verified `CreativeML Open RAIL++-M` `LICENSE.md` + hash lockfile alongside `models--stabilityai--stable-diffusion-xl-base-1.0` & `models--ByteDance--SDXL-Lightning`.
- On **8 GB Office M1**, `localSdxlPortraitGeneration`, `fluxSchnellPortraitGeneration`, and any ComfyUI diffusion/video capability automatically report **`UNAVAILABLE_HARDWARE`**, leaving Tier 1 Character Library + Kinetic Portraiture + Video Studio fully operational.

### 2.2 Centralized Resource Coordinator (`server/coordinator/policy.ts` & `resource_admission.ts`)
- Extend `ResourceType` in `policy.ts` with `COMFYUI_WORKFLOW` (also mutually exclusive with `LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`).
- Why strict mutual exclusion + explicit unload matters on 18 GB UMA:
  1. **Step 1 (`LLM`):** `OllamaProvider` generates structured multi-scene beats/prompts (`Hook -> Escalation -> Climax -> Cut`, adapted cleanly from scratch), then issues `keep_alive: 0` (already supported by `OllamaLifecycleAdapter`) to release ~1.2–1.5 GB Metal memory.
  2. **Step 2 (`COMFYUI_WORKFLOW`):** ComfyUI worker generates consistent character keyframes (`SDXL-Lightning` or `FLUX.1-schnell Q4` + OpenCLIP `IP-Adapter-Plus-Face`), or bounded short experimental motion clips (`Wan2.1-1.3B` / `AnimateDiff-SD1.5`). Auravo calls `POST /free` (or memory purge) and streams outputs back via `/view` into `data/storage/` before releasing the lock.
  3. **Step 3 (`AUDIO_PROCESSING`):** `AudioProvider` invokes `Kokoro-82M` (`EN/HI`) or `Indic Parler-TTS` (`BN/HI/EN`) or `say` fallback, saving `.wav`/`.mp3` into `data/storage/audio/` and recording SHA-256.
  4. **Step 4 (`CPU_VIDEO_RENDER`):** `KineticPortraitureProvider` / `VideoStudioProvider` composes scenes (`1–5` scenes + subtitles + voiceover + camera motion) into deterministic `1080x1920` / `16:9` / `1:1` MP4 exports (`server/providers/kinetic_portraiture.ts`), verified in Sprint 6.4.1.

### 2.3 Clean-Room ComfyUI Universal Adapter (`server/providers/comfyui_adapter.ts` — Proposed Only)
Inspired conceptually by `ajoesoft/ai0-video-creator`'s universal adapter (zero BSL code copied):
- Store versioned **API-format workflow JSON** templates inside a repo-controlled manifest directory (`server/workflows/*.api.json`), paired with a strict declarative JSON patch map:
  ```json
  {
    "templateId": "portrait_flux_schnell_q4_ipadapter_v1",
    "version": "1.0.0",
    "requiredModels": ["flux1-schnell-Q4_0.gguf", "ip-adapter-plus-face_sdxl.safetensors"],
    "requiredCustomNodes": ["ComfyUI-GGUF", "ComfyUI_IPAdapter_plus"],
    "licenceTag": "Apache-2.0",
    "minTotalRamMB": 16384,
    "slots": {
      "positivePrompt": { "nodeId": "6", "inputKey": "text" },
      "negativePrompt": { "nodeId": "7", "inputKey": "text" },
      "referenceImage": { "nodeId": "14", "inputKey": "image" },
      "seed": { "nodeId": "25", "inputKey": "noise_seed" }
    }
  }
  ```
- **Why explicit `nodeId + inputKey` slot schemas beat fuzzy title heuristics:** Title heuristics break silently when workflow nodes are renamed; explicit slot schemas validate node class_type + input key presence *before* submitting to `POST /prompt` (`Inference`).
- **Process Ownership:** Spawn/monitor ComfyUI via `runManagedChildProcess()` (`server/runtime/resource_admission.ts`), track `/ws?clientId=...` messages, support cancellation via `POST /interrupt`, and run the orphan/kill close check so stuck workflows release reservations deterministically.

### 2.4 Reusable Media Asset & Provenance Database Contract
Existing SQLite tables (`characters`, `character_animations`, `character_videos`, `projects`, `assets`, `jobs`) already track `ownerId`, `brandId`, `sha256`, `fileSize`, `modelUsed`, and `metadata` JSON (`server/migrations/013–015`). Integrating ComfyUI requires **zero destructive schema changes**: add workflow provenance fields (`templateId`, `templateSha256`, `modelWeights`, `licenceTag`, `seed`, `promptId`) inside the existing JSON `metadata` / `compositionConfig` columns and keep exported files relative (`/storage/...`) so saved projects stay portable even on M1 machines lacking Tier 2 models (`docs/sprint6_2_2_evidence/project_portability_specification.md`).

### 2.5 Clean-Room Quality Control Gate Concept
Adapting `Rajabeta-ai/katha-reels`'s *concept* of automated pre/post QC without copying code:
- **Pre-Render QC:** Verify non-empty beats, valid local character asset SHA-256, non-InsightFace workflow whitelist, RAM headroom check, and subtitle duration bounds.
- **Post-Render QC:** Existing `ffprobe` dimension/duration/stream verification + non-static frame diff check + optional `Moondream2` local VLM visual sanity check on keyframes (serialized under `LLM` reservation).

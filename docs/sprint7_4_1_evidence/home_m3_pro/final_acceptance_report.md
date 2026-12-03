# Auravo Studio — Sprint 7.4.1B Acceptance & Blocker Report
## Physical Home-Mac Import, Capability Reassessment & Portrait Generation Validation

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-7.4.1B`  
**Overall Result:** **`BLOCKED` (Codebase & Provider Gates Not Satisfied; Physical Package Transfer Verified)**  
**Machine:** Home MacBook Pro (`Mac15,6`) — Apple M3 Pro, 18 GB Unified Memory, `macOS 26.0` (`arm64`)  
**Repository & Branch:** `/Users/abhisheksuman/Documents/GitHub/studio` on `main` @ `ce89dfaacfb99791c0d3bf875022b92a896d1ca2`  
**Remote Sync Check:** `remotes/origin/main` is also at `ce89dfaacfb99791c0d3bf875022b92a896d1ca2` (no newer Sprint 7.x commits present on `origin`).  
**Date:** `2026-12-02`  
**Monetary Cost Incurred:** **`$0.00`**

---

## 1. Physical Package Transfer & Integrity (`PASS`)

- **Expected Location:** `~/Documents/Auravo-Transfer/aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz`
- **Actual File:** `/Users/abhisheksuman/Documents/Auravo-Transfer/aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz` (`405,102` bytes, modified `Dec 2 17:22`)
- **Measured SHA-256 (`shasum -a 256`):**
  `ccb482612d5fcf775ad870a7978321c7db26652d816e2df4e5b8c342c3277883`
- **Expected SHA-256:**
  `ccb482612d5fcf775ad870a7978321c7db26652d816e2df4e5b8c342c3277883`
- **Integrity Match:** **EXACT MATCH**. File was not manually extracted or modified.

---

## 2. Home-Mac Environment Preservation (`PASS`)

- **Working Tree Before Validation:** Clean (`git status --short` empty on `ce89dfa`).
- **Database (`data/studio.db`):** Preserved completely untouched; `PRAGMA integrity_check` = `ok`; contains `5` existing projects and `11` characters.
- **Zero Model / Package Downloads Performed:** Kept strict `$0.00` policy.

---

## 3. Package Inspection & Import Status (`BLOCKED` — Application Version Mismatch)

**Hard Blocker Found During Pre-Import Version Compatibility Check:**

1. The checked-out Home Mac repository (`ce89dfaacfb99791c0d3bf875022b92a896d1ca2`, `Code cleanup`) reflects **Sprint 6.6.1 Phase B** (verified in [`docs/CURRENT_STATE.md`](../../CURRENT_STATE.md) and [`docs/ADAPTIVE_STUDIO.md`](../../ADAPTIVE_STUDIO.md), which explicitly mark Adaptive Studio `Sprint 7.0+` as **PROPOSED / NOT YET IMPLEMENTED**).
2. Searching `server/` and `web/` confirmed **zero** Sprint 7.4 implementation artifacts exist on `main` or `origin/main`:
   - No `AdaptiveExecutionPlanner`
   - No v2 `.auravo-pkg.json.gz` Inspect, Import, or Export endpoints or UI routes (latest migration is `016_comfyui_jobs.sql`).
3. Because Sprint 7.4.1B prohibits manually extracting the package or redesigning/re-implementing Sprint 7.4 on the Home Mac, **Inspect, Import, Updated Export, and Office-Mac Return Transfer Readiness are cleanly `BLOCKED`** until Sprint 7.4 is pushed to `origin/main` (or transferred) and checked out here.

---

## 4. Destination Capability Reassessment (Live Read-Only Probes on `ce89dfa`)

*Note: Reassessed via Auravo's live `CapabilityService.getCapabilities(true)` and host/CLI checks (`AdaptiveExecutionPlanner` itself is absent in `ce89dfa`).*

| Surface / Provider | Verified Live State on Home M3 Pro | Mapped Readiness | Evidence |
| :--- | :--- | :--- | :--- |
| **Hardware & Storage** | `Mac15,6`, Apple M3 Pro (`arm64`), 18 GB total RAM, **`5,894 MB`** conservative available RAM (`< 7,936 MB` SDXL headroom), **`140 GiB`** free disk (`69%` capacity) | Base host ready; SDXL headroom tight | `CapabilityService.getCapabilities(true)`, `df -h` |
| **`AdaptiveExecutionPlanner`** | Not present in `ce89dfa` codebase | **`Unsupported`** *(missing Sprint 7.4 code)* | `grep` across `server/`, `web/` |
| **v2 Transfer Package Inspect / Import / Export** | Not present in `ce89dfa` codebase | **`Unsupported`** *(missing Sprint 7.4 code)* | `grep` across `server/`, `web/` |
| **Local LLM (`Ollama`)** | Binary `/opt/homebrew/bin/ollama` running on `127.0.0.1:11434`; models `qwen2.5:1.5b` (`986 MB`) and `moondream:latest` (`1.7 GB`) | **`Ready`** *(when `ResourceCoordinator` `LLM` lock idle)* | `lsof`, `ollama list` |
| **Local TTS (`Piper` / `espeak-ng`)** | Neither `piper` nor `espeak-ng` installed on PATH (`piper not found`, `espeak-ng not found`); macOS `say` available only as dev fallback | **`Waiting for provider`** *(Piper absent)* / fallback only | `which piper espeak-ng` |
| **FFmpeg & Video Rendering** | `/opt/homebrew/bin/ffmpeg` & `ffprobe` `7.1.1` installed (`videoComposition: AVAILABLE`, `videoExport: AVAILABLE`, `kineticPortraiture: AVAILABLE`) | **`Ready`** | `CapabilityService.getCapabilities(true)` |
| **ComfyUI Worker (`127.0.0.1:8188`)** | Isolated install at `~/.local/share/auravo/workers/comfyui/` (`v0.47.0`, Python `3.12.13`, `torch 2.15.0` MPS), currently stopped (`port 8188` closed), **`0` checkpoints in `models/checkpoints/` & `models/vae/`**, `0` custom nodes | **`Waiting for provider` & `Missing assets`** *(daemon stopped; `0` checkpoints/VAE downloaded)* | `ls models/checkpoints models/vae`, `lsof` |
| **Local Diffusers SDXL (`~/.local/share/auravo/models/phase2b/cache/`)** | Weights cached (`Base 1.0` + `SDXL-Lightning`), Python `3.13.14` (`mps: true`), BUT: (1) `localSdxlPortraitGeneration` reports **`UNAVAILABLE_PROVENANCE`** (`LICENSE`/`README.md` missing locally, `commercialReviewStatus: REVIEW_REQUIRED`), and (2) live available RAM (`5,894 MB`) < SDXL admission floor (`7,936 MB`) | **`Waiting for provider` / `Waiting for resources`** *(blocked fail-closed)* | `CapabilityService.getCapabilities(true)`, `approved_models.json` |
| **Motion Providers (`motionGeneration`, `facialAnimation`, `neuralPortraitAnimation`)** | `motionGeneration` & `facialAnimation`: **`AVAILABLE_WITH_LIMITATIONS`** (deprecated 2D `grid_sample` / failed blink gate); `neuralPortraitAnimation`: **`NOT_IMPLEMENTED`** | **`Ready with limitations`** (2D legacy) / **`Unsupported`** (neural) | `CapabilityService.getCapabilities(true)` |
| **Character Library & Vector Fallback** | `characterLibrary: AVAILABLE`, `vectorCharacterGeneration: AVAILABLE` (`AURAVO_LOCAL_VECTOR_V1`) | **`Ready`** | `CapabilityService.getCapabilities(true)` |
| **ResourceCoordinator** | Active policy enforces strict mutual exclusion across `LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING` | **`Ready`** | `server/coordinator/policy.ts`, `resource_admission.ts` |

---

## 5. Local Portrait-Generation Validation Result (`SKIPPED / BLOCKED — Safety Gate Held`)

Per Section 7:
- No imported deferred tasks exist to inspect (nor can the v2 package be inspected without Sprint 7.4 code).
- Standalone local SDXL / ComfyUI portrait generation **was NOT run** because **neither local image-generation provider is currently cleared and ready**:
  1. `CapabilityService` fails closed with **`UNAVAILABLE_PROVENANCE`** (`stabilityai/stable-diffusion-xl-base-1.0` and `ByteDance/SDXL-Lightning` lack local `LICENSE`/`README.md` and remain `commercialReviewStatus: REVIEW_REQUIRED`) and live conservative RAM (`5,894 MB`) is below the `7,936 MB` SDXL admission requirement (`TEMPORARY_RESOURCE_PRESSURE`).
  2. ComfyUI (`~/.local/share/auravo/workers/comfyui/`) has **`0` checkpoints and `0` VAEs** downloaded and is stopped.
  3. Installing/downloading missing weights or overriding fail-closed provenance/headroom gates is explicitly prohibited.
- Consequently, no generated PNG output or visual quality assessment was produced or fabricated.

---

## 6. Updated Project Export & Return Transfer Readiness

- **Updated Package Export:** Not executed (`BLOCKED` — import did not run and Sprint 7.4 v2 export code is absent on `ce89dfa`). Source package in `~/Documents/Auravo-Transfer/` preserved untouched.
- **Ready for Return Transfer to Office Mac?** **No.**

---

## 7. Next Action Required to Unblock Sprint 7.4.1B

1. Push the Sprint 7.0–7.4 branch/commits (containing `AdaptiveExecutionPlanner` and the v2 `.auravo-pkg.json.gz` Inspect/Import/Export UI & API) from the Office Mac to `origin/main` (or pull them onto `/Users/abhisheksuman/Documents/GitHub/studio`).
2. Re-run Sprint 7.4.1B on the updated checkout (after clearing RAM above `7,936 MB` and resolving model provenance/checkpoint availability if live ComfyUI/SDXL portrait validation is desired).

# ComfyUI & Reference Architecture Assessment — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`  
**Target Systems Evaluated:** `Comfy-Org/ComfyUI`, `ajoesoft/ai0-video-creator`, `Rajabeta-ai/katha-reels`

---

## 1. `Comfy-Org/ComfyUI` Architectural Evaluation

### 1.1 Runtime & API Topology (`Repository claim` + `Confirmed fact`)
ComfyUI executes as a standalone local Python `aiohttp` HTTP + WebSocket server (default bind `127.0.0.1:8188`). Because its browser node-graph UI is purely a frontend client over the API, Auravo can operate ComfyUI strictly headless without embedding UI code:

| Mechanism | Role | Notes for Auravo Integration |
| :--- | :--- | :--- |
| **`POST /prompt`** | Enqueues a JSON workflow graph (`{"prompt": <api_graph>, "client_id": <uuid>}`) | Returns `{prompt_id, number, node_errors}` enabling graph validation and asynchronous tracking. |
| **`GET /queue`** | Inspects `queue_running` and `queue_pending` | Maps cleanly onto Auravo's queued vs running state checks alongside `ResourceCoordinator`. |
| **`GET /history` / `GET /history/{prompt_id}`** | Reads completed node outputs, generated filenames, and execution metadata | Provides authoritative output filenames/subfolders without scraping logs. |
| **`GET /view`** | Fetches generated `.png` / `.mp4` / `.webp` output bytes (`?filename=...&subfolder=...&type=output`) | Allows Auravo to copy outputs into tenant-scoped `data/storage/...` and compute SHA-256 digests before updating `data/studio.db`. |
| **`POST /interrupt`** | Requests immediate cancellation of active workflow execution | Integrates with Auravo's job cancellation / timeout safety paths (`ResourceCoordinator` release only *after* `execution_interrupted` or confirmed child termination). |
| **`/ws?clientId=<uuid>`** | Streams real-time progress events (`execution_start`, `executing`, `progress`, `executed`, `execution_interrupted`, `execution_error`) | Eliminates HTTP polling storms and surfaces step-by-step progress to Auravo SSE/job status endpoints. |
| **Hardening Flags** | `--listen 127.0.0.1` (default loopback), `--disable-auto-launch`, `--disable-api-nodes` | Enforces strictly local execution with zero browser pop-ups and blocks paid ComfyUI partner cloud API nodes. |

### 1.2 Why ComfyUI Fits Better Than Ad-Hoc One-Off Scripts (`Inference`)
- **Single Managed Inference Surface:** Instead of maintaining brittle standalone Diffusers scripts per model (`generate_sdxl_character.py`, ad-hoc FLUX scripts, ad-hoc Wan scripts), versioned JSON workflow templates (`server/workflows/*.json`) invoke ComfyUI's cached model loader and scheduler.
- **Model Memory Lifecycle Reuse:** Keeping one warm model graph in ComfyUI avoids reloading 5–10 GB checkpoints per shot, provided `ResourceCoordinator` prevents Ollama / FFmpeg / Python SDXL from competing simultaneously.
- **Strict Failure Mode Warning (Unified Memory):** Standard ComfyUI flags like `--lowvram` or `--medvram` assume discrete GPU VRAM + separate system RAM over PCIe; on Apple Silicon Unified Memory (18 GB M3 Pro), CPU<->MPS shuffling adds latency without freeing physical memory (`Inference`). GGUF quantization (`Q4_K_S` / `Q4_0`) and tiled VAE decoding—not `--lowvram`—govern whether a workflow fits cleanly.

### 1.3 GPL-3.0 Boundary Analysis (`Confirmed fact` + `Inference`)
- ComfyUI is licensed under **`GPL-3.0`**.
- **Rule for Auravo:** Auravo's Node/TypeScript control plane MUST NEVER `import` ComfyUI Python source or bundle ComfyUI inside a proprietary monolithic binary. Launching ComfyUI as a **separate child/daemon subprocess** (via `--listen 127.0.0.1 --port 8188 --disable-auto-launch --disable-api-nodes`) and exchanging JSON/media over HTTP/WebSocket keeps a clean IPC separation—matching how Auravo isolates Ollama (`MIT`) and Homebrew FFmpeg CLI today. *(Note: any Python shim or custom node directly importing ComfyUI internals inherits GPL-3.0 scope.)*

---

## 2. `ajoesoft/ai0-video-creator` Assessment

### 2.1 Architecture Strengths (`Repository claim`)
- Built with Tauri v2 (Rust) + React 19 + Tailwind CSS v4.
- Orchestrates Ollama local LLMs + ComfyUI workflows over WebSocket.
- **Highlight Pattern (`COMFYUI_UNIVERSAL_ADAPTER.md`):**
  1. Exports clean **API Format JSON** (`"Save (API Format)"`) separately from UI editor layout JSON.
  2. Discovers and mutates graph inputs cleanly via deterministic node markers/titles (`Prompt`, `Load Image`, `Load Video`, `Load Audio`, `Save Image`, `Video Combine`, `Save Audio`) without hardcoding node IDs inside orchestrator code.
  3. Caches task-typed workflows (`Image Turbo`, `Video`, `TTS`) so operators can swap underlying open workflows cleanly.

### 2.2 Why Code Must NOT Be Copied (`Confirmed fact`)
- Licensed under **Business Source License 1.1 (`BSL 1.1`)**: free for personal/non-commercial use, **requires commercial authorization from the author for commercial product/SaaS use**.
- Architectural stack mismatch: Rust/Tauri desktop shell vs Auravo's TypeScript/Express/SQLite multi-tenant workspace.
- **Verdict:** **`REJECT CODE / ADAPT PATTERN FROM FIRST PRINCIPLES`**. Auravo can write its own MIT-clean ~150-line TypeScript `ComfyWorkflowTemplate` JSON patcher (using explicit slot schemas rather than fragile display-title matching alone).

---

## 3. `Rajabeta-ai/katha-reels` Assessment

### 3.1 Pipeline Strengths (`Repository claim`)
- Tailored to Indian storytelling workflows (English/Hindi/regional episodic reels at `1080x1920`).
- Useful conceptual patterns:
  1. **Structured Narrative Spine:** `Hook -> Friction -> Escalation -> Spike -> Cut` per episode with explicit timing constraints (e.g., hook within 3 seconds).
  2. **Deterministic Automated Quality Gates:** Pre-render/post-render 11-check validator (6 hard blockers) catching empty beats, missing audio, broken pacing, or resolution mismatches before final publish.
  3. **Indic Script Shaping Awareness:** Explicit handling of Devanagari subtitle shaping inside FFmpeg (`1080x1920` composition).

### 3.2 Why Code & Integrations Must NOT Be Used (`Confirmed fact`)
1. **Unlicensed Repository:** Contains no `LICENSE` file; default copyright forbids copying or commercial reuse (`COST_OR_LICENCE_UNVERIFIED`).
2. **Paid Cloud Dependencies:** Depends directly on paid commercial APIs (`Gemini` images, `Google Veo` video, `ElevenLabs` Hindi voiceover, `Anthropic`/`OpenAI` LLMs, `fal.ai`), violating Auravo's strict `$0.00` mandate (`REQUIRES_PAYMENT`).
- **Verdict:** **`REJECT CODE & APIS / ADAPT DOMAIN STORYBOARD & QC GATE CONCEPTS ONLY`**.

---

## 4. Architectural Synthesis: Should ComfyUI Replace Auravo?

**No.** ComfyUI is an **execution engine only**, never a product control plane:
- **Auravo retains ownership of:** Authentication (`sessions`, `users`), Multi-Tenant Isolation (`ownerId`, `brandId`, SQLite triggers), Story/Script Planning (`Ollama qwen2.5:1.5b` + RAG), Admission Control (`ResourceCoordinator` + `withResourceAdmission`), Deterministic Rendering & Subtitles (`KineticPortraitureProvider` / `VideoStudioProvider` + FFmpeg), Asset Hashing (`SHA-256`), and React UI (`Character Studio`, `Video Studio`, `Asset Library`, `Projects`).
- **ComfyUI would occupy strictly one optional pluggable worker lane (`ComfyUIMediaWorker`)** gated behind `/api/capabilities` and `ResourceCoordinator`.

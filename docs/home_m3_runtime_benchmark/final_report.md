# Auravo Studio — Home M3 Pro Independent Runtime Benchmark Report

**Sprint ID:** `AURAVO-HOME-M3-RUNTIME-1.0`  
**Machine:** Home MacBook Pro (`Mac15,6`) — Apple M3 Pro (`arm64`), 11 cores, 18 GB Unified Memory, `macOS 26.0` (`Build 25A354`)  
**Repository & Baseline HEAD (Unchanged):** `/Users/abhisheksuman/Documents/GitHub/studio` (`main` @ `ce89dfaacfb99791c0d3bf875022b92a896d1ca2`)  
**Date:** `2026-12-02`  
**Monetary Cost Incurred:** **`$0.00`**

> **Scope & Isolation Guarantee:** All benchmarks below ran strictly standalone against temporary in-memory databases (`:memory:`), temporary OS directories (automatically removed), and local loopback services (`127.0.0.1:11434`). Zero Sprint 7.4 code was implemented, zero production source files or `data/studio.db` records were altered, zero models or packages were downloaded, and no SDXL/ComfyUI/neural portrait inference was run.

---

## 1. Baseline Hardware & Host Measurements

Measured immediately prior to benchmark runs:

| Metric | Measured Baseline (`2026-12-02`) |
| :--- | :--- |
| **Machine / Chip / Cores** | `Mac15,6`, Apple M3 Pro, 11 physical CPU cores (`arm64`) |
| **Total Unified RAM** | `19,327,352,832` bytes (`18 GB` / `18,432 MB`) |
| **Idle Memory Pressure & Swap** | `75%` free memory percentage; `vm.swapusage: total = 0.00M, used = 0.00M, free = 0.00M` |
| **Conservative Available RAM (`vm_stat`)** | Initial: `5,136.3 MB` (`5,674` free + `1,100` speculative + `75%` of `429,268` inactive @ `16 KB`/page); observed up to `5,889 MB` during admission probe |
| **Disk Space (`/System/Volumes/Data`)** | `460 GiB` total, `298 GiB` used, **`140 GiB` free** (`69%` capacity) |
| **Ollama Version & Idle Residency** | `ollama 0.18.2` (`127.0.0.1:11434`, RSS `24.64 MB`, `ollama ps`: empty); cached models: `qwen2.5:1.5b` (`986 MB`), `moondream:latest` (`1.7 GB`) |
| **FFmpeg / FFprobe** | `ffmpeg 7.1.1`, `ffprobe 7.1.1` (Homebrew; includes `libx264`, `h264_videotoolbox`, `libass`, `libfreetype`/`drawtext`, `aac`) |
| **ResourceCoordinator Capabilities** | Strict mutual exclusion across `LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`; `SDXL` headroom floor `7,936 MB`; `VIDEO_COMPOSE` floor `896 MB` |
| **Background Processes Running** | Antigravity IDE (`Electron` + helpers), `ollama serve`, Auravo `tsx watch server/index.ts` (PID `4960`, ~`120 MB` RSS), `vite web` (PID `5351`, ~`99 MB` RSS) |

---

## 2. Local LLM Benchmark (`qwen2.5:1.5b` Sequential)

Raw telemetry: [`llm_benchmark_raw.json`](./llm_benchmark_raw.json).

### 2.1 Measured Performance & Memory Telemetry

| Task ID | Task Type | Cold/Warm | TTFT (ms) | Load (ms) | Total (ms) | Prompt / Eval Tokens | Throughput (`t/s`) | Ollama RSS After (MB) | `ollama ps` VRAM |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `en_1_character_prompt` | English visual direction (`<110` words) | **Cold** | `1,260.6` | `1,123.2` | `2,570.0` | `77 / 126` | `98.91` | `1,224.73` (`24.64` before) | `1.4 GB` (`100% GPU`) |
| `en_2_reel_hook` | English 35–50w mystery hook | Warm | `148.9` | `88.2` | `275.3` | `72 / 13` | `106.68` | `1,228.91` | `1.4 GB` (`100% GPU`) |
| `en_3_title_variants` | 3 numbered episode titles + premises | Warm | `141.0` | `82.3` | `1,631.3` | `68 / 143` | `99.40` | `1,230.95` | `1.4 GB` (`100% GPU`) |
| `en_4_structured_json` | Strict JSON Schema (`scenes[3]`) | Warm | `205.6` | `88.7` | `4,274.6` | `127 / 211` | `97.17` | `1,280.14` | `1.4 GB` (`100% GPU`) |
| `bn_5_bengali_understanding_narration` | Bengali narration + 1-sentence EN gloss | Warm | `207.8` | `56.2` | `12,721.8` | `213 / 1186` | `97.56` | `1,283.88` (peak) | `1.4 GB` (`100% GPU`) |

- **Timeout Check (`AbortSignal.timeout(15)`):** Cleanly threw `TimeoutError` in **`17.2 ms`** with zero hung socket.
- **Unload Behavior (`keep_alive: 0`):** `ollama ps` cleared to `[]`, and Ollama RSS dropped from **`1,283.88 MB` -> `116.27 MB`** within `1.2s` (~`1.17 GB` reclaimed).

### 2.2 Output Completeness & Instruction Adherence Observations
- **`en_1_character_prompt` (PASS):** Coherent 2-paragraph vivid English scene direction matching character/attire/word constraints (~98 words).
- **`en_2_reel_hook` (PARTIAL FAILURE — Under-length):** Output `"Whispers of the past... echoes in our present."` (`8` words) stopped early instead of producing the requested `35–50` words.
- **`en_3_title_variants` (PASS):** Followed `1.`, `2.`, `3.` structure with 1-sentence premises.
- **`en_4_structured_json` (PASS WITH MINOR WORD DRIFT):** Returned valid JSON conforming 100% to schema (`title`, 3 `scenes`, exact `sceneIndex`/`phase`/`cameraPreset` enums, `durationSec` in range); scene 3 narration was `21` words vs `<18` words requested.
- **`bn_5_bengali_understanding_narration` (FAIL — Semantic & Language Quality):** Despite fast `97.56 t/s` decoding, `qwen2.5:1.5b` echoed prompt meta-instructions, repeated sentences verbatim (`2.` and `3.` identical), fabricated nonsensical English translation (`"Arindam Deb was a renowned Mancrithy sculptor in Bangladesh"`), and looped until `1,186` tokens (`1,315` chars). **Verdict:** `qwen2.5:1.5b` is suitable for English schema-constrained planning and prompt enrichment, **NOT reliable for Bengali generation or strict short word-count bounds**.

---

## 3. Isolated Vector Retrieval Benchmark (`RAGEngine`)

Raw telemetry: [`vector_and_admission_raw.json`](./vector_and_admission_raw.json).

> **Architecture Note:** `server/providers/rag_engine.ts` implements **deterministic SQLite-backed token & tag relevance scoring** (not neural dense-embedding cosine similarity), incurring **0 MB** additional model RAM.

Tested inside an isolated `:memory:` SQLite database with canonical seed defaults plus 2 synthetic tenant-owned records (`ownerId=1` and `ownerId=2`, 20 iterations each):

| Test Query | Avg Latency (ms) | Max Latency (ms) | Hits Returned | Top Score & Verification Result |
| :--- | :---: | :---: | :---: | :--- |
| `relevant_choreography` (`"kathak chakkar silk pirouette"`, `u=1`) | `0.0687` | `0.3306` | `4` | `Kathak Chakkars (High-Speed Pirouettes)` (`score: 12`, matched `4/4` tokens) |
| `relevant_tenant1_private` (`"aria sapphire gold zari stage cue"`, `u=1`) | `0.0705` | `0.3641` | `4` | `Tenant1 Sapphire Stage Keyframe Rule` (`score: 13`, `ownerId: 1`) |
| `irrelevant_quantum` (`"quantum computing superconducting qubit..."`, `u=1`) | `0.0515` | `0.0607` | `0` | **PASS:** Zero false matches (`citations: []`, base prompt unmodified) |
| `irrelevant_finance` (`"commercial mortgage amortization..."`, `u=1`) | `0.0494` | `0.0547` | `0` | **PASS:** Zero false matches |
| `cross_tenant_blocked_u1_query_u2` (`"cyberpulse ultraviolet exclusive_token_u2"`, `u=1`) | `0.0583` | `0.0980` | `1` *(canonical `"token"` only)* | **PASS:** Zero leak of `user2` record |
| `cross_tenant_allowed_u2_own` (`"cyberpulse ultraviolet exclusive_token_u2"`, `u=2`) | `0.0601` | `0.2749` | `2` | `Tenant2 Confidential Neon Formula` (`score: 12`, `ownerId: 2`) |

---

## 4. Synthetic FFmpeg 9:16 Multi-Scene Rendering Benchmark

Raw telemetry: [`ffmpeg_benchmark_raw.json`](./ffmpeg_benchmark_raw.json).

Using generated synthetic `lavfi` PNG frames (`testsrc2`, `smptehdbars`, `mandelbrot`), stereo `sine=440` WAV audio, `zoompan` camera motion, `xfade` transitions, `drawtext` title overlay, `.srt` `libass` subtitle burn-in, `libx264` (`yuv420p`, `30 FPS`), and `aac` `128k` muxing in an ephemeral OS temp directory:

| Benchmark | Resolution | Duration | Frames / FPS | Render Time | Output Size | Video / Audio Streams | `ffmpeg -v error -f null -` Decode |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `9x16_720p_3scene` | `720x1280` | `5.60s` | `168` / `30/1` | **`812.2 ms`** (~`6.9x` RT) | `936,667 B` (`0.89 MB`) | `h264 (yuv420p)` + `aac 44.1kHz stereo` | **PASS (`0` errors)** |
| `9x16_1080p_3scene` | `1080x1920` | `5.60s` | `168` / `30/1` | **`1,515.5 ms`** (~`3.7x` RT) | `1,617,967 B` (`1.54 MB`) | `h264 (yuv420p)` + `aac 44.1kHz stereo` | **PASS (`0` errors)** |

---

## 5. Resource & Workload Admission Findings

1. **Headroom Fit Today:**
   - `LLM` (`qwen2.5:1.5b` ~`1.4 GB`), `RAGEngine` (`<1 MB`), `AURAVO_LOCAL_VECTOR_V1`, and `FFmpeg 720p/1080p Video Compose` (`896 MB` admission floor) fit comfortably inside the observed **`5,136–5,889 MB`** conservative free RAM headroom (`0` swap).
   - **SDXL (`7,936 MB` floor) fails safely (`TEMPORARY_RESOURCE_PRESSURE`)** against both live `5,889 MB` and simulated `5,894 MB` headroom without launching Python.
2. **Exclusive Serialization (`ResourceCoordinator`):**
   - Verified `VIDEO_COMPOSE` + `LLM` acquire sequentially (`A_start -> A_end -> B_start -> B_end`) cleanly via `withResourceAdmission`.
3. **FFmpeg <-> LLM Contention Test:**
   - Solo warm `qwen2.5:1.5b`: `53` eval tokens in **`1,099.5 ms`** (`100.91 t/s`).
   - Running concurrently with `1080p libx264` transcoding: `69` eval tokens in **`1,806.2 ms`** (`99.97 t/s`; minor wall-time scheduling overhead while token generation stayed Metal-bound). Strict mutual exclusion remains recommended so heavy video/diffusion/LLM jobs never collide on unified memory or thermal budgets.
4. **Ollama Memory Release:** Verified clean unload to `116.27 MB` RSS (`ollama ps: []`) with `keep_alive: 0`.

---

## 6. Adaptive Studio Profile Recommendations (`M3 Pro 18 GB` Evidence-Backed)

> **Policy Rule:** Capabilities below reflect *verified empirical evidence* on this Home M3 Pro machine, not hardware-spec assumptions.

### `ESSENTIAL` *(Baseline Control Plane + Tier 1 Render)*
- **Verified Workloads:** Project/Character CRUD, tenant-isolated `RAGEngine` retrieval (`~0.06 ms`), `AURAVO_LOCAL_VECTOR_V1` vector portraits, multi-scene `720p`/`1080p` `9:16` FFmpeg rendering & MP4 export (`~0.8s–1.5s` per 5.6s clip), `ResourceCoordinator` admission.
- **Work with Limitations:** macOS `say` TTS fallback (OS-bundled voice licence caveats; offline desktop use only).
- **Blocked by Memory / Missing Providers / Untested:** All local neural inference disabled by profile design.

### `LIGHTWEIGHT` *(Essential + Small Local LLM Planning)*
- **Verified Workloads:** Everything in `ESSENTIAL` **plus** serialized `Ollama qwen2.5:1.5b` (`~97–107 t/s`, `~1.4 GB` Metal VRAM, clean `keep_alive: 0` unload) for English script drafting and JSON schema storyboards.
- **Work with Limitations:** `qwen2.5:1.5b` misses strict word-count ceilings (e.g. `8w` vs `35–50w`) and fails Bengali semantic coherence (`bn_5`). Legacy 2D `grid_sample` (`motion_gen.ts` / `living_character.ts`) remains limited/deprecated for visual quality.
- **Blocked by Memory:** Concurrent heavy `SDXL` / diffusion (`>7.9 GB` headroom required).
- **Blocked by Missing Providers/Assets:** Piper TTS (`not installed`), ComfyUI model checkpoints (`0` downloaded), Bengali/Hindi neural TTS (`Kokoro-82M` / `Indic Parler-TTS` not installed).
- **Untested in This Benchmark:** `moondream:latest` (`1.7 GB`, installed in Ollama but not benchmarked here).

### `BALANCED` *(Target Home M3 Pro 18 GB Tier — Conditional Pending Cleanups)*
- **Verified Workloads:** All `LIGHTWEIGHT` workloads cleanly verified on M3 Pro.
- **Work with Limitations:** Live conservative RAM on a normal developer desktop sits around **`5.1–5.9 GB`** (`5,889 MB` observed today) unless browser/IDE tabs are closed to free **`>= 7,936 MB`** headroom before running heavy diffusion; Ollama must be unloaded (`keep_alive: 0`) prior to GPU image jobs.
- **Blocked by Memory (Today):** Live `SDXL` admission rejects safely (`5,889 MB < 7,936 MB` required conservative headroom).
- **Blocked by Missing Providers / Unresolved Provenance:**
  - Cached `phase2b` SDXL Base 1.0 + SDXL-Lightning blocked fail-closed by `UNAVAILABLE_PROVENANCE` (missing local `LICENSE`/`README.md`, `REVIEW_REQUIRED`).
  - ComfyUI worker (`~/.local/share/auravo/workers/comfyui/` `v0.47.0`) has **`0` checkpoints/VAEs** downloaded (`Missing assets`), stopped at idle.
  - Neural talking-head / portrait animation (`NOT_IMPLEMENTED` / `InsightFace` commercial block).
  - Sprint 7.4 `AdaptiveExecutionPlanner` & v2 `.auravo-pkg.json.gz` routes (`not present on ce89dfa`).
- **Untested:** Real ComfyUI `1024x1024` SDXL / `FLUX.1-schnell Q4` / `IP-Adapter-Plus-Face` MPS latency & thermal behavior, `Kokoro-82M` / `Indic Parler-TTS` Bengali audio synthesis, and live multi-hour `ResourceCoordinator` stress.

### `ADVANCED` *(32 GB+ Unified Memory or Dedicated High-VRAM Class)*
- **Verified Workloads on This 18 GB Host:** **None beyond `BALANCED`**.
- **Blocked by Hardware / Memory on M3 Pro 18 GB:** Concurrent multi-model residency (`LLM + Diffusion`), `14B–22B` Image-to-Video (`Wan2.1-14B`, `HunyuanVideo`, `LTX-2`), `SDXL + AnimateDiff` (`32 GB+` class).
- **Untested:** `Wan2.1-1.3B` or `AnimateDiff SD 1.5` short `480p` spikes (`16–33 frames`).

---

## 7. Exact Commands & Raw Artifact Index

- Raw benchmark JSON files saved in `docs/home_m3_runtime_benchmark/`:
  - [`llm_benchmark_raw.json`](./llm_benchmark_raw.json) — generated by temporary `scratch/bench_llm.ts` (`node --import tsx .../scratch/bench_llm.ts`).
  - [`vector_and_admission_raw.json`](./vector_and_admission_raw.json) — generated by temporary `scratch/bench_vector_admission.ts` (`openDb(':memory:')` + `RAGEngine` + `ResourceCoordinator` + `withResourceAdmission`).
  - [`ffmpeg_benchmark_raw.json`](./ffmpeg_benchmark_raw.json) — generated by temporary `scratch/bench_ffmpeg.ts` (ephemeral `/tmp/auravo-m3-ffmpeg-*` auto-deleted in `finally`).
- No source code (`server/`, `web/`), `package.json`, `data/studio.db`, or `~/.local/share/auravo/` environments were modified.

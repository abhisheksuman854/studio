# Zero-Cost Dependency Register — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`  
**Monetary Ceiling:** STRICTLY `₹0 / $0.00` (Zero SaaS keys, zero cloud GPUs, zero paid seats, zero commercial-revenue royalties at launch without explicit classification)

---

## 1. Classification Enum Used

- `FREE_OPEN_SOURCE_LOCAL`: Permissive open-source / open-weight component running locally at `$0.00` with commercial rights (subject only to standard attribution/notice or OpenRAIL-style behavioural clauses).
- `FREE_OPEN_SOURCE_HOSTED`: Open-source code, but operationally designed around hosted/remote execution.
- `FREE_TIER_OPTIONAL`: `$0.00` at `$0` / startup scale up to a documented revenue/usage cap; requires paid negotiation above the cap.
- `REQUIRES_PAYMENT`: Requires API credits, subscription, or commercial software purchase.
- `LICENCE_RESTRICTED`: Non-commercial, BSL, proprietary EULA restriction, or non-commercial upstream weight taint (`InsightFace`, `BFM`, `CPML`).
- `COST_OR_LICENCE_UNVERIFIED`: Missing `LICENSE`, unverified snapshot provenance, or unverified dataset rights.

---

## 2. Full Candidate & Stack Dependency Register

| Component / Candidate | Role in Pipeline | Installed Locally Now? | Estimated / Observed Disk Footprint | Monetary Cost | Classification | Inclusion Decision in Zero-Cost Auravo |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Auravo Core (`express`, `better-sqlite3`, `react`, `resvg-js`, `vite`)** | Control plane, UI, SQLite DB, SVG generation | **Yes** (`node_modules`, `data/studio.db`) | Workspace built-in | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` | **KEEP** (Core) |
| **FFmpeg `7.1.1` / `8.1.1` (Homebrew)** | Video composition, transcoding, muxing | **Yes** (`/opt/homebrew/bin/ffmpeg`) | ~80–150 MB | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` *(subprocess CLI; note `--enable-gpl` / `libx264` if bundling binaries — Auravo invokes Homebrew `ffmpeg` as OS CLI or can use `h264_videotoolbox`)* | **KEEP** (Invoke via `runManagedChildProcess` CLI only) |
| **macOS `say` (`Samantha`/`Lekha`)** | Baseline offline TTS | **Yes** (macOS built-in) | `0 MB` extra | `$0.00` | `LICENCE_RESTRICTED` *(System-bundled macOS binary; macOS Software License Agreement governs OS voice redistribution/service resale — legal review advised before hosted SaaS use)* | **KEEP AS FALLBACK ONLY** (Local single-seat macOS dev/desktop fallback) |
| **Ollama (`v0.18.2+`, MIT)** | Local LLM & VLM server (`127.0.0.1:11434`) | **Yes** (`/opt/homebrew/bin/ollama`) | Runtime ~30 MB | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (MIT) | **KEEP** |
| **`qwen2.5:1.5b` (GGUF Q4_K_M)** | Local script, beat, prompt & JSON generator | **Yes** (`ollama list`) | `986 MB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **KEEP** |
| **`moondream:latest` (~1.9B VLM)** | Local portrait QC / visual critique candidate | **Yes** (`ollama list`) | `1.7 GB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **EVALUATE FOR QC GATE** |
| **SDXL Base 1.0 + SDXL-Lightning 4-step** | Local photorealistic portrait generation | **Yes (weights cached)** (`~/.local/share/auravo/models/phase2b/cache`) | ~`7.0 GB` | `$0.00` | `COST_OR_LICENCE_UNVERIFIED` *at runtime today because cached snapshot folders omit `LICENSE` file* (`CreativeML Open RAIL++-M` upstream) | **REMEDIATE CACHE PROVENANCE & KEEP** |
| **ComfyUI (`Comfy-Org/ComfyUI`) + built-in frontend** | Headless visual workflow server (`127.0.0.1:8188`) | **No** | ~`1–3 GB` (code + venv deps; reuses PyTorch `2.15`) | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` *(code `GPL-3.0`; must stay strictly isolated subprocess via HTTP/WS API, never imported/linked into Node/Auravo bundle)* | **ADOPT AS OPTIONAL ISOLATED WORKER (Phase 1+)** |
| **ComfyUI Official / Curated Custom Nodes (`ComfyUI-GGUF`, `ComfyUI-VideoHelperSuite`)** | GGUF quantized loading (`FLUX.1-schnell`) & MP4 encoding | **No** | ~`100–300 MB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (MIT/GPL-3.0 check per repo — **only vetted pinned SHAs**, never `ComfyUI-Manager` auto-updater in production) | **OPTIONAL PINNED ONLY** |
| **ComfyUI API Nodes / Partner Cloud Nodes (`--disable-api-nodes`)** | Paid cloud endpoints inside ComfyUI | N/A | N/A | Paid credits | `REQUIRES_PAYMENT` | **HARD-BLOCK (`--disable-api-nodes`)** |
| **`ajoesoft/ai0-video-creator` codebase** | Reference Tauri+ComfyUI Universal Adapter app | **No** | N/A | `$0` personal; **Paid commercial licence required** | `LICENCE_RESTRICTED` (`BSL 1.1`) | **REJECT CODE / ADAPT ARCHITECTURE PATTERN ONLY** |
| **`Rajabeta-ai/katha-reels` codebase** | Reference Hindi short-drama pipeline | **No** | N/A | Paid APIs (`Gemini`, `Veo`, `ElevenLabs`, `OpenAI`) | `COST_OR_LICENCE_UNVERIFIED` (No `LICENSE` file) + `REQUIRES_PAYMENT` (cloud APIs) | **REJECT CODE & APIs / ADAPT BEAT/QC CONCEPTS ONLY** |
| **`FLUX.1 [schnell]` (GGUF Q4_0 / Q4_K_S + T5-XXL Q4 GGUF)** | High-realism portrait & scene image generation | **No** | ~`10–12 GB` (weights + T5 Q4 + VAE) | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **ADOPT FOR M3 PRO (18 GB+) TIER 2** |
| **`FLUX.1 [dev]`** | Image generation | **No** | ~`12–24 GB` | N/A | `LICENCE_RESTRICTED` (`FLUX.1 [dev] Non-Commercial`) | **REJECT** |
| **`h94/IP-Adapter` (`IP-Adapter-Plus-Face` + OpenCLIP ViT-H)** | Reference-face & style conditioning without InsightFace | **No** | ~`1.5–4.0 GB` (with CLIP vision encoder) | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **PRIMARY CANDIDATE FOR CHARACTER CONSISTENCY** |
| **`IP-Adapter-FaceID`, `InstantID`, `PuLID`** | Face identity preservation | **No** | ~`2–5 GB` | N/A | `LICENCE_RESTRICTED` (`InsightFace` pretrained weights non-commercial) | **REJECT** |
| **`Wan2.1-T2V-1.3B` & `Wan2.1-Fun-V1.1-1.3B-InP`** | Local AI video diffusion (lightweight 1.3B tier) | **No** | ~`8–12 GB` (with `umt5_xxl` quantized + VAE) | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **BOUNDED EXPERIMENT ONLY ON M3 PRO 18 GB (Low-res, short clips)** |
| **`Wan2.1-I2V-14B` (480p / 720p)** | High-fidelity Image-to-Video | **No** | ~`18–32 GB` | `$0.00` weights | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0), **Hardware-Infeasible on 18 GB Mac** | **REJECT FOR LOCAL 18 GB / CUDA-ONLY FUTURE** |
| **`Lightricks/LTX-Video` (`ltx-video-2b-v0.9.1+`)** | Fast 2B I2V/T2V video diffusion | **No** | ~`5.7–9.4 GB` + T5 encoder | `$0` under `$10M/yr` rev | `FREE_TIER_OPTIONAL` (`LTX-Video-Open-Weights-License` / `$10M` revenue cap) | **SECONDARY EXPERIMENTAL OPTION ONLY** (note revenue cap + heavy T5 RAM) |
| **`THUDM/CogVideoX-2b`** | 2B T2V diffusion | **No** | ~`6–12 GB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (Apache-2.0) | **LOW PRIORITY** (slower/weaker human fidelity than Wan/I2V) |
| **`tencent/HunyuanVideo` (13B)** | High-res video diffusion | **No** | `>25 GB` | `$0` under restrictive terms | `LICENCE_RESTRICTED` (Territory/commercial caveats) + **Hardware-Infeasible** | **REJECT** |
| **`guoyww/animatediff` (SD 1.5) + `yzd-v/DWPose` + ControlNet** | Motion/pose-guided SD 1.5 short animation | **No** | ~`5–8 GB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (`Apache-2.0` + `OpenRAIL-M`) | **BOUNDED SPIKE CANDIDATE ON M3 PRO 18 GB** |
| **`Stability SVD-XT`** | Image-to-Video diffusion | **No** | ~`10 GB` | `$0` under `$1M/yr` rev | `FREE_TIER_OPTIONAL` (`Stability Community <$1M`) | **REJECT** (prior Sprint 5.5 poor controllability) |
| **`LivePortrait` (default) & `SadTalker`** | Neural portrait animation / talking head | **No** | ~`1–2.5 GB` | N/A | `LICENCE_RESTRICTED` (`InsightFace` / Basel `BFM_model_front.mat`) | **REJECT IN DEFAULT FORM** (Only viable if rebuilt cleanly around Apache-2.0 MediaPipe) |
| **`hexgrad/Kokoro-82M` + `misaki`** | Fast local EN + HI neural TTS | **No** | ~`350–500 MB` | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (`Apache-2.0`; requires external subprocess boundary if invoking `espeak-ng` `GPL-3.0` fallback) | **PRIMARY RECOMMENDED TTS (EN + HI)** |
| **`ai4bharat/indic-parler-tts`** | Multi-language Indic neural TTS (EN + HI + BN + 18 Indic) | **No** | ~`1.8–3.8 GB` (~0.9B params) | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (`Apache-2.0`) | **PRIMARY RECOMMENDED TTS FOR BENGALI + INDIC EXPRESSIVITY** |
| **`OHF-Voice/piper1-gpl` (Piper TTS)** | Fast local ONNX TTS | **No** | ~`60–150 MB`/voice | `$0.00` | `FREE_OPEN_SOURCE_LOCAL` (`GPL-3.0` engine via `espeak-ng`; **CLI subprocess isolation required**) | **BACKUP ONLY (prefer Kokoro/Indic-Parler Apache-2.0)** |
| **`coqui/XTTS-v2`** | Zero-shot voice cloning TTS | **No** | ~`2 GB` | N/A | `LICENCE_RESTRICTED` (`CPML Non-Commercial`) | **REJECT** |

---

## 3. Hidden-Cost & Clean-Room Compliance Summary

1. **Zero-Cost Integrity Check:** An end-to-end Tier 2 M3 Pro 18 GB stack (`Ollama qwen2.5:1.5b` + `SDXL-Lightning` / `FLUX.1-schnell` + `IP-Adapter-Plus-Face` + `ComfyUI headless` + `Kokoro-82M` + `Indic Parler-TTS` + `Auravo FFmpeg Video Studio`) incurs **₹0 / $0.00** capital, inference, and royalty cost.
2. **GPL-3.0 & Downstream Boundary Controls:** Both `ComfyUI` (`GPL-3.0`) and optional `espeak-ng` / `piper1-gpl` (`GPL-3.0`) MUST be executed strictly as **out-of-process child/daemon binaries via HTTP/WebSocket or stdin/stdout/file pipes**, never linked as Python modules inside a closed codebase or bundled into Auravo's TypeScript/Node distribution artifact (`--disable-api-nodes` enforced on ComfyUI).
3. **Zero Paid APIs Permitted:** `Gemini`, `Veo`, `ElevenLabs`, `OpenAI`, `Anthropic`, `fal.ai`, `Replicate`, and `ComfyUI Partner API Nodes` are strictly excluded from Auravo's runtime architecture.

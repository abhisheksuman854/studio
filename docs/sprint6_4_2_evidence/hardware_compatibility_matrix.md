# Hardware Compatibility Matrix — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`

---

## 1. Verified Hardware Profiles

### Profile A — Primary Target Machine: Home MacBook Pro (`Confirmed fact` — Live Inspection `2026-12-01`)
- **Model Identifier:** `Mac15,6` — **Apple M3 Pro** (`arm64`), 11 physical CPU cores (5 performance + 6 efficiency)
- **Unified Memory:** `19,327,352,832` bytes (**18 GB** shared across macOS, CPU, and MPS GPU)
- **OS & Runtime:** `macOS 26.0` (Build `25A354`), Node `v22.22.0`, FFmpeg `7.1.1` (`/opt/homebrew/bin/ffmpeg`)
- **Managed Python Venv:** `~/.local/share/auravo/venvs/phase2a/bin/python` (`Python 3.13.14`, `torch 2.15.0`, `diffusers 0.43.0`, `transformers 5.23.0`, `accelerate 1.15.0`, `safetensors 0.8.0`, `torch.backends.mps.is_available() == True`)
- **Available Disk Space:** `148,367,564` 1K-blocks (~**`141.5 GiB` free**) on `/dev/disk3s5`
- **Live Memory Pressure (Idle):** ~85% free memory percentage, `0.00M` swap used; note under normal desktop load (~4.5–6.0 GB OS/browser usage), effective usable pool for heavy AI inference is ~**`12–13.5 GB`** (`Inference` matching Sprint 6.2.0 & `resource_admission.ts` behavior).

### Profile B — Secondary Reference Machine: Office MacBook Air (`Confirmed fact` via Sprint 6.2.1/6.2.5/6.4 Logs; **`NOT_VERIFIED` live in 6.4.2**)
- **Model Identifier:** `MacBookAir10,1` (`MGN63HN/A`) — **Apple M1** (`arm64`), 8 CPU cores (4P + 4E)
- **Unified Memory:** `8,589,934,592` bytes (**8 GB** unified memory)
- **Historical State (Sprints 6.2.1 / 6.2.5 / 6.4):** `macOS 26.0`, FFmpeg `8.1.1`, pyenv Python `3.10.6` (`torch 2.3.1`), `3,113.19 MB` swap observed under desktop load, only **`506–527 MiB` (`2.1 GiB` peak)** free disk space reported.
- **Tier Classification:** **Tier 1 Core Only** (`characterLibrary`, `vectorCharacterGeneration`, `kineticPortraiture`, `videoComposition`, `videoExport`, lightweight TTS/Ollama constrained by free disk).

---

## 2. Capability-by-Capability Hardware & Constraint Matrix

Allowed labels strictly applied: `VERIFIED_EXISTING`, `LIKELY_FEASIBLE_NOT_TESTED`, `RESOURCE_CONSTRAINED`, `NOT_SUPPORTED`, `NOT_VERIFIED`, `BLOCKED_BY_ZERO_COST_CONSTRAINT`, `BLOCKED_BY_LICENCE`.

| Capability | Candidate / Engine | Home M3 Pro (18 GB Unified) | Office M1 (8 GB Unified) | Technical Bottleneck & Notes |
| :--- | :--- | :--- | :--- | :--- |
| **1. Core Control Plane, Multi-Scene FFmpeg Video Composition & MP4 Export** | Auravo `KineticPortraitureProvider`, `VideoStudioProvider`, FFmpeg `7.1.1`/`8.1.1`, `resvg-js` | `VERIFIED_EXISTING` *(Sprint 6.4.1 live export `1080x1920`, `30 FPS`, `6.5s`)* | `VERIFIED_EXISTING` *(historically verified; `RESOURCE_CONSTRAINED` if disk `< 1 GiB`)* | Zero neural VRAM needed (`WORKLOAD_PROFILES.KINETIC_VIDEO` requires `512 MB` headroom). |
| **2. Local Script, Metadata & QC Inference** | Ollama + `Qwen2.5-1.5B-Instruct` (`Q4_K_M`, 986 MB) + `Moondream2` (`1.7 GB`) | `VERIFIED_EXISTING` *(`AI_FOUNDATION_2_1`: ~100.3 t/s, 508 ms cold load, 0 swap)* | `NOT_VERIFIED` *(Qwen2.5-1.5B fits ~1.5 GB RAM in principle, not benchmarked cleanly on 8 GB M1 with 3.1 GB swap + ~527 MiB disk)* | Strictly serialized by `ResourceCoordinator` (`LLM`) so it never overlaps `SDXL` or ComfyUI. |
| **3. Photorealistic Portrait Generation (`SDXL-Lightning`)** | ComfyUI / Python `SDXL Base 1.0` + `SDXL-Lightning` 4-step (MPS UNet + CPU FP32 VAE) | `VERIFIED_EXISTING` *(code + weights cached; snapshot `LICENSE` check remediable; ~7.5–9.5 GB peak)* | `NOT_SUPPORTED` *(gated `minTotalRamMB: 12288` in `resource_admission.ts` -> `UNAVAILABLE_HARDWARE`)* | Under heavy desktop apps on 18 GB M3 Pro (~5.6 GB free conservative RAM), `withResourceAdmission` cleanly rejects until memory is freed (`Confirmed fact`). |
| **4. Higher-Realism Portrait Generation (`FLUX.1 [schnell]`)** | ComfyUI + `FLUX.1 [schnell]` `Q4_0`/`Q4_K_S` GGUF (`~6.8 GB`) + quantized `T5-XXL` Q4 GGUF (`~3–5 GB`) | `LIKELY_FEASIBLE_NOT_TESTED` *(~11–13 GB peak total; Q8 `~12.7 GB` pushes into swap)* | `NOT_SUPPORTED` *(exceeds 8 GB RAM + disk)* | Must stay on `Q4` quants via `ComfyUI-GGUF`; close heavy background apps before invocation. `FLUX.1 [dev]` is `BLOCKED_BY_LICENCE`. |
| **5. Character Visual Consistency Across Scenes** | ComfyUI + `h94/IP-Adapter-Plus-Face` + `OpenCLIP ViT-H/14` (`Apache-2.0`) | `LIKELY_FEASIBLE_NOT_TESTED` *(SDXL/SD1.5 + IP-Adapter fits ~8–11 GB on MPS)* | `NOT_SUPPORTED` *(exceeds 8 GB RAM)* | `InstantID`, `PuLID`, `IP-Adapter-FaceID` are **`BLOCKED_BY_LICENCE`** (`InsightFace` non-commercial weights). |
| **6. Lightweight AI Video Diffusion (`1.3B–2B` Tier)** | ComfyUI + `Wan2.1-T2V-1.3B` (`Apache-2.0`) or `Wan2.1-Fun-1.3B-InP` or `CogVideoX-2b` (`Apache-2.0`) | `RESOURCE_CONSTRAINED` *(~14–17 GB peak even with quantized `umt5_xxl` + tiled VAE; minutes/clip; restricted to `480p` / `16–33 frames`)* | `NOT_SUPPORTED` *(OOM / crash on 8 GB RAM)* | `LTX-Video-2B` is `RESOURCE_CONSTRAINED` on 18 GB + `$10M` revenue cap; **cannot guarantee interactive realtime turnaround or 1080p multi-second acting on 18 GB MPS**. |
| **7. Heavy AI Image-to-Video Diffusion (`13B–22B` Tier)** | `Wan2.1-I2V-14B` (`Apache-2.0`), `HunyuanVideo 13B`, `LTX-2 22B` | `NOT_SUPPORTED` *(14B–22B weights + T5 + 3D attention exceed 18 GB unified RAM; Apple UMA CPU offloading saves 0 bytes; FP8 unsupported natively on MPS)* | `NOT_SUPPORTED` | `HunyuanVideo` is also `BLOCKED_BY_LICENCE` / restricted community terms. Cloud-only/CUDA 24–80 GB class violates `$0.00`. |
| **8. Motion / Pose-Guided Diffusion (`AnimateDiff SD 1.5`)** | ComfyUI + `guoyww/animatediff` + `DWPose` + ControlNet on `SD 1.5` | `LIKELY_FEASIBLE_NOT_TESTED` *(`RESOURCE_CONSTRAINED` above `512x512` 16 frames; requires `PYTORCH_ENABLE_MPS_FALLBACK=1` + CPU DWPose/VAE)* | `NOT_SUPPORTED` *(needs 16–24 GB unified memory)* | `SDXL + AnimateDiff` requires 32 GB+ (`NOT_SUPPORTED` on 18 GB). |
| **9. Neural Talking-Head / Expression Transfer** | `LivePortrait` (default) / `SadTalker` | `BLOCKED_BY_LICENCE` *(requires non-commercial `InsightFace` `buffalo_l` or Basel `BFM_model_front.mat`)* | `BLOCKED_BY_LICENCE` & `NOT_SUPPORTED` *(9–11 GB peak + 8 GB RAM / CPU `Conv3D`)* | Only becomes commercially viable if rebuilt with `MediaPipe` (`Apache-2.0`) + spike-tested on 18 GB M3 Pro (`NOT_VERIFIED`). |
| **10. Existing 2D `grid_sample` Animation (`motion_gen`, `living_character`)** | Apple Vision landmarks + PyTorch `grid_sample` (`WORKLOAD_PROFILES.LIVING_CHARACTER_2D`) | `VERIFIED_EXISTING` *(technically runs, **visibly failed Sprint 6.1.4 visual quality gate** — deprecated)* | `VERIFIED_EXISTING` *(lightweight RAM, **deprecated for quality**)* | Retained read-only compatibility for legacy clips; **do not invest further development**. |
| **11. Multilingual Local TTS (English, Hindi, Bengali)** | (a) macOS `say` (`Samantha`/`Lekha`) <br> (b) `Kokoro-82M` (`Apache-2.0`, EN+HI) <br> (c) `ai4bharat/indic-parler-tts` (`Apache-2.0`, EN+HI+BN) | (a) `VERIFIED_EXISTING` *(dev fallback; Apple EULA)* <br> (b) `LIKELY_FEASIBLE_NOT_TESTED` *(tiny ~82M CPU/ONNX/MPS)* <br> (c) `LIKELY_FEASIBLE_NOT_TESTED` *(~0.9B, ~2–4 GB RAM)* | (a) `VERIFIED_EXISTING` <br> (b) `LIKELY_FEASIBLE_NOT_TESTED` *(82M fits if `>=2 GiB` disk freed)* <br> (c) `RESOURCE_CONSTRAINED` *(tight on 8 GB M1)* | `XTTS-v2` is `BLOCKED_BY_LICENCE` (`CPML`); `Piper` active branch is `GPL-3.0` (`espeak-ng`). |
| **12. Cloud Video/Image/TTS APIs (`Gemini`, `Veo`, `ElevenLabs`, `OpenAI`, `fal.ai`, `ComfyUI Partner Nodes`)** | `Rajabeta-ai/katha-reels` stack, ComfyUI API Nodes | `BLOCKED_BY_ZERO_COST_CONSTRAINT` | `BLOCKED_BY_ZERO_COST_CONSTRAINT` | Explicitly prohibited under `₹0 / $0.00` rule. |

---

## 3. Unified Memory Sizing Rule for Apple Silicon (`18 GB` M3 Pro Reality)

Unlike a PC with `32 GB DDR5 + 12 GB RTX 4070/3060`:
- On M3 Pro **18 GB Unified Memory**, macOS + WindowServer + Node + Chromium consume **4.5–6.0 GB**, leaving **~12–13.5 GB** physical budget.
- **CPU offloading frees `0 bytes` of unified memory** (offloading merely moves tensors inside the same 18 GB pool while adding bandwidth stalls).
- Therefore, **simultaneous model residency is impossible**: `Ollama (LLM/VLM)` -> `unload (keep_alive: 0)` -> `ComfyUI Image/Video` -> `free/unload` -> `TTS` -> `FFmpeg Export`. Auravo's existing `COMPATIBILITY_MATRIX` strict mutual-exclusion design (`server/coordinator/policy.ts`) is **precisely the right control primitive** for Apple Silicon.

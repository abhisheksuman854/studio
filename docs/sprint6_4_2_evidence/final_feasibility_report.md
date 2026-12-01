# Final Feasibility Report — Auravo Product Sprint 6.4.2
## ComfyUI Integration Feasibility & Zero-Cost AI Video Generation Assessment

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Repository & Baseline HEAD:** `/Users/abhisheksuman/Documents/GitHub/studio` (`main` @ `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666`)  
**Assessment Date:** `2026-12-01`  
**Primary Machine (Verified Live):** Home MacBook Pro `Mac15,6` — **Apple M3 Pro**, `18 GB` unified memory, `macOS 26.0`, `141.5 GiB` free disk  
**Secondary Profile (Historical Audit Record / `NOT_VERIFIED` live):** Office MacBook Air `MacBookAir10,1` — **Apple M1**, `8 GB` unified memory, historically `506 MiB`–`2.1 GiB` free disk  
**Monetary Expenditure Incurred:** `₹0 / $0.00` (Strict Read-Only Sprint; zero clones, zero installs, zero downloads, zero code/DB changes)

---

## 1. Executive Summary & Overall Verdict

### **Overall Feasibility Verdict: `PARTIALLY_FEASIBLE`**

Auravo Studio **can** realistically adopt **`Comfy-Org/ComfyUI`** (`GPL-3.0` headless loopback daemon on `127.0.0.1:8188`) at **₹0 / $0.00** on the **Home M3 Pro (18 GB)** as an optional, strictly serialized **Tier 2** engine for **photorealistic character generation (`SDXL-Lightning`, `FLUX.1 [schnell] Q4`)**, **commercially clean multi-scene character consistency (`h94/IP-Adapter-Plus-Face` via `OpenCLIP`, `Apache-2.0`)**, **multilingual local TTS (`Kokoro-82M` + `Indic Parler-TTS`, `Apache-2.0`)**, and **Auravo's proven FFmpeg Video Studio pipeline** (`KineticPortraitureProvider` / `VideoStudioProvider`).

However, full **14B Image-to-Video AI video generation (`Wan2.1-I2V-14B`, `HunyuanVideo`, `LTX-2 22B`)**, **InsightFace-based identity tools (`InstantID`, `PuLID`, `IP-Adapter-FaceID`, default `LivePortrait`)**, **reference repos (`ai0-video-creator` `BSL 1.1` / `katha-reels` unlicensed + paid APIs)**, and **Tier 2 local neural inference on the 8 GB Office M1** are **NOT viable** within the `$0.00`, commercial-licence, and Apple unified-memory constraints. Short **1.3B / SD 1.5** video diffusion (`Wan2.1-1.3B`, `AnimateDiff SD 1.5`) is **severely resource-constrained** on 18 GB unified memory (`480p` / `16–33 frames` only, slow execution) and must be gated behind a bounded prototype benchmark rather than treated as ready for 1080p multi-scene acting.

---

## 2. Per-Capability Verdict Table (Required 9 Capabilities)

| # | Product Capability | Verdict (`M3 Pro 18 GB`) | Verdict (`M1 8 GB`) | Commercially Clean `₹0` Stack / Blocker |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Character Portrait Generation** (`SDXL-Lightning` cached / `FLUX.1 [schnell] Q4`) | `VERIFIED_EXISTING` (`SDXL`) / `LIKELY_FEASIBLE_NOT_TESTED` (`FLUX Q4`) | `NOT_SUPPORTED` *(Tier 2 gated `<12 GB` RAM)* | `FLUX.1 [schnell]` (`Apache-2.0`) Q4 + T5-XXL Q4 (`~11–13 GB`); remediate missing `LICENSE` in cached SDXL snapshot dirs (`Open RAIL++-M`). |
| 2 | **Identity-Consistent Multi-Scene Characters** | `LIKELY_FEASIBLE_NOT_TESTED` | `NOT_SUPPORTED` | **`h94/IP-Adapter-Plus-Face` (`Apache-2.0`, OpenCLIP)** avoids non-commercial InsightFace. **`InstantID`, `PuLID`, `IP-Adapter-FaceID` are `BLOCKED_BY_LICENCE`**. |
| 3 | **Photorealistic Character Video / I2V Generation** | `RESOURCE_CONSTRAINED` (`1.3B` only) / `NOT_SUPPORTED` (`14B+`) | `NOT_SUPPORTED` | `Wan2.1-1.3B` / `AnimateDiff-SD1.5` (`Apache-2.0`) feasible only as low-res `480p` `16–33f` slow spike; `Wan2.1-14B` / `HunyuanVideo` exceed 18 GB UMA. |
| 4 | **Facial Animation, Blinking & Acting** | `BLOCKED_BY_LICENCE` (neural `LivePortrait`/`SadTalker`) / `VERIFIED_EXISTING` *(deprecated 2D warp)* | `BLOCKED_BY_LICENCE` & `NOT_SUPPORTED` | Existing 2D `grid_sample` failed Sprint 6.1.4; neural alternatives need non-InsightFace (`MediaPipe`) port or external CUDA. |
| 5 | **Body Gesture & Dance Generation** | `LIKELY_FEASIBLE_NOT_TESTED` *(SD 1.5 + `DWPose` + `AnimateDiff` spike)* | `NOT_SUPPORTED` | `DWPose` + `AnimateDiff` (`Apache-2.0`); SDXL variants require 32 GB+ RAM. Existing 2D `motion_gen.py` deprecated for visual realism. |
| 6 | **Multilingual Local TTS (`EN` / `HI` / `BN`)** | `VERIFIED_EXISTING` (`say` fallback) / `LIKELY_FEASIBLE_NOT_TESTED` (`Kokoro-82M` + `Indic Parler-TTS`) | `VERIFIED_EXISTING` (`say`) / `RESOURCE_CONSTRAINED` (`Indic-Parler`) | **`Kokoro-82M`** (`Apache-2.0`, EN+HI) + **`ai4bharat/indic-parler-tts`** (`Apache-2.0`, EN+HI+BN); isolate `espeak-ng` (`GPL-3.0`) via CLI. Reject `XTTS-v2` (`CPML`). |
| 7 | **Local Script, Beat & Quality Planning** | `VERIFIED_EXISTING` | `NOT_VERIFIED` *(disk constrained)* | **Ollama (`MIT`) + `qwen2.5:1.5b` (`Apache-2.0`, `~100.3 t/s`) + `moondream2` (`Apache-2.0`)** serialized by `ResourceCoordinator`. |
| 8 | **Deterministic Multi-Scene Video Composition & MP4 Export** | `VERIFIED_EXISTING` *(Sprint 6.4.1 live `1080x1920`, `6.5s`)* | `VERIFIED_EXISTING` *(Tier 1 core if disk `>= 5 GB`)* | **Auravo `KineticPortraitureProvider` / `VideoStudioProvider` + Homebrew FFmpeg (`runManagedChildProcess`)**. Keep over headless browser/Remotion (`ai0` / `katha-reels`). |
| 9 | **End-to-End Headless ComfyUI Integration (`HTTP/WS`)** | `READY_FOR_CONTROLLED_PROTOTYPE` | `NOT_SUPPORTED` | Isolated subprocess (`127.0.0.1:8188`, `--disable-api-nodes`, no `ComfyUI-Manager`, pinned SHA workflows, `ResourceCoordinator` exclusive lock). |

---

## 3. Direct Answers to Sprint 6.4.2 Research Questions (Q1–Q10)

1. **Can `Comfy-Org/ComfyUI` serve as Auravo's headless local generation worker via API?**
   **Yes (`Repository claim` + `Inference`).** ComfyUI runs locally as an `aiohttp` HTTP + WebSocket server (`127.0.0.1:8188`) with `POST /prompt`, `GET /queue`, `GET /history`, `GET /view`, `POST /interrupt`, and `/ws?clientId=...`. Wrapping it behind Auravo's `ResourceCoordinator` (`COMFYUI_WORKFLOW` mutex) over loopback HTTP/WS keeps `GPL-3.0` out of Auravo's Node codebase while automating model reuse.
2. **What concrete insights come from `ajoesoft/ai0-video-creator` (`BSL 1.1`) without copying code?**
   `ai0-video-creator` is **`LICENCE_RESTRICTED` (`BSL 1.1`)** for commercial deployment (`Confirmed fact`), so zero code may be copied. Its valuable architectural lesson (`COMFYUI_UNIVERSAL_ADAPTER.md`) is decoupling the orchestrator from UI node IDs by keeping clean **API-format JSON templates** paired with deterministic parameter injection slots (`server/workflows/*.api.json` + explicit `nodeId/inputKey` validation schemas in Auravo).
3. **What concrete insights come from `Rajabeta-ai/katha-reels` without copying code or paid APIs?**
   `Rajabeta-ai/katha-reels` is **unlicensed** (`COST_OR_LICENCE_UNVERIFIED`) and relies on paid cloud APIs (`Gemini`, `Google Veo`, `ElevenLabs`, `OpenAI`, `fal.ai` = `REQUIRES_PAYMENT`), so both code and APIs are rejected (`Confirmed fact`). Its domain lesson is organizing short vertical reels (`1080x1920`) around structured multi-beat spines (`Hook -> Friction -> Escalation -> Spike -> Cut`), script-appropriate Indic subtitle rendering, and deterministic pre/post automated QC checks.
4. **Can photorealistic consistent character portraits be generated locally at `₹0` with commercial licences on M3 Pro 18 GB?**
   **Yes (`SDXL-Lightning` verified; `FLUX.1 [schnell]` Q4 + OpenCLIP `IP-Adapter-Plus-Face` `LIKELY_FEASIBLE_NOT_TESTED`).** Avoid **`InstantID`, `PuLID`, `IP-Adapter-FaceID`, and `FLUX.1 [dev]`**, all of which carry non-commercial restrictions (`InsightFace` / `FLUX.1-dev` licence). Also restore `CreativeML Open RAIL++-M` `LICENSE.md` files into Auravo's existing local SDXL snapshot cache.
5. **Can genuine local AI video generation (`I2V` / `T2V`) run acceptably on Home M3 Pro 18 GB vs Office M1 8 GB?**
   **Not at high fidelity / multi-scene acting speeds (`RESOURCE_CONSTRAINED` on M3 Pro; `NOT_SUPPORTED` on M1 8 GB).** Heavy 13B–22B models (`Wan2.1-I2V-14B`, `HunyuanVideo`, `LTX-2`) cannot fit into 18 GB unified memory (`~12–13.5 GB` effective app pool, zero benefit from CPU<->MPS offloading). Smaller `Wan2.1-T2V-1.3B` / `AnimateDiff SD 1.5` (`Apache-2.0`) may run at `480p` / `16–33 frames` (`minutes/clip`), requiring an empirical prototype gate before product exposure.
6. **Can Auravo generate local commercial TTS across English, Hindi, and Bengali at `₹0`?**
   **Yes (`LIKELY_FEASIBLE_NOT_TESTED` locally; `VERIFIED_EXISTING` macOS `say` fallback).** Combine **`Kokoro-82M`** (`Apache-2.0`, fast local EN + HI) with **`ai4bharat/indic-parler-tts`** (`Apache-2.0`, EN + HI + BN + 18 Indic languages), running any `espeak-ng` (`GPL-3.0`) phonemizer strictly out-of-process. Reject `Coqui XTTS-v2` (`CPML` non-commercial).
7. **How does `18 GB` Apple Unified Memory constrain concurrent AI execution?**
   CPU and GPU share the same 18 GB pool (`Confirmed fact`). During live idle inspection, 85% was free (`0` swap), yet `resource_admission.ts` already guards `SDXL` at `7,936 MB` free headroom (`6144 * 1.25 + 256`). Running Ollama + ComfyUI + FFmpeg concurrently will OOM/swap. **Sequential reservation + explicit unload (`Ollama keep_alive: 0`, ComfyUI unload/free)** via `ResourceCoordinator` is mandatory.
8. **How must the 8 GB Office MacBook Air (M1) remain supported?**
   Preserve **Tier 1** capability parity (Projects, Character Library, Kinetic Portraiture, FFmpeg Multi-Scene Video Studio, Audio fallback) while marking ComfyUI / SDXL / FLUX / AI Video **`UNAVAILABLE_HARDWARE`** via `/api/capabilities` (`< 12 GB` RAM gate), keeping project assets portable via relative URLs and SHA-256 checksums.
9. **What security controls are non-negotiable before running ComfyUI?**
   Loopback bind (`--listen 127.0.0.1`), **`--disable-api-nodes`**, omit `ComfyUI-Manager` (`CVE-2025-67303` / supply-chain risk), only repo-shipped SHA-256 workflow templates, curated `.safetensors`/`.gguf` weights only (no untrusted `.ckpt` pickle loading), pinned SHA custom nodes only (`ComfyUI-GGUF`, `ComfyUI-VideoHelperSuite`, `ComfyUI_IPAdapter_plus`), and strict tenant path validation.
10. **What is the immediate recommended next step?**
    Execute **Sprint 6.5.0** (restore SDXL cache licence provenance & clean capability gates) followed by a narrow **Sprint 6.5.1** M3 Pro 18 GB spike verifying headless loopback ComfyUI + `FLUX.1 [schnell] Q4` + `OpenCLIP IP-Adapter-Plus-Face` + `Kokoro-82M` / `Indic Parler-TTS`, before deciding whether `Wan2.1-1.3B` video diffusion earns a dedicated scene slot inside Video Studio.

---

## 4. Complete Evidence Index (`docs/sprint6_4_2_evidence/`)

1. [`sources_and_verification.md`](./sources_and_verification.md)
2. [`zero_cost_dependency_register.md`](./zero_cost_dependency_register.md)
3. [`model_and_workflow_licence_matrix.md`](./model_and_workflow_licence_matrix.md)
4. [`comfyui_architecture_assessment.md`](./comfyui_architecture_assessment.md)
5. [`hardware_compatibility_matrix.md`](./hardware_compatibility_matrix.md)
6. [`auravo_integration_architecture.md`](./auravo_integration_architecture.md)
7. [`security_and_provenance_assessment.md`](./security_and_provenance_assessment.md)
8. [`recommended_implementation_roadmap.md`](./recommended_implementation_roadmap.md)
9. [`final_feasibility_report.md`](./final_feasibility_report.md) *(this document)*

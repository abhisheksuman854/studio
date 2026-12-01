# Model, Repository & Workflow Licence Matrix — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`  
**Rule of Law:** Under Auravo Studio's established governance (Sprint 5.6 Gate 1), code licence != weight licence, an unanswered upstream issue or missing model card != permission, and any dependency that pulls in non-commercial pretrained weights (`InsightFace`, `BFM_model_front.mat`, `SMPL`, `CPML`) disqualifies the entire derived pipeline for commercial Auravo product distribution.

---

## 1. Software & Reference Repositories

| Repository | Code Licence | Weight / Upstream Taint | Commercial Auravo Status | Decision |
| :--- | :--- | :--- | :--- | :--- |
| **`Comfy-Org/ComfyUI`** | `GPL-3.0` | Built-in partner API nodes call paid external cloud services (`--disable-api-nodes` disables them). Custom nodes carry independent licences (MIT, Apache-2.0, GPL-3.0, or unlicensed). | Permitted as **separate local server process** over `HTTP/WS` (`127.0.0.1:8188`). Must NOT bundle/statically link GPL code into proprietary deliverables without full GPL compliance; if redistributed cleanly, keep ComfyUI external/optional user-installed or source-available under GPLv3 boundaries. | `FREE_OPEN_SOURCE_LOCAL` *(process-boundary isolated)* |
| **`ajoesoft/ai0-video-creator`** | `BSL 1.1` (Business Source License 1.1) | N/A | **DISQUALIFIED FOR COMMERCIAL PRODUCT:** BSL 1.1 permits personal/non-commercial use, while commercial deployment / production SaaS / redistribution requires commercial licensing from the author until the Change Date converts it to an open licence. | `LICENCE_RESTRICTED` — **Design study only; zero code copying** |
| **`Rajabeta-ai/katha-reels`** | **Unlicensed** (no `LICENSE` file in repository) | Uses paid cloud APIs (Gemini, Google Veo, ElevenLabs, Anthropic/OpenAI, fal). | **DISQUALIFIED:** Under copyright default, an unlicensed public GitHub repo grants zero commercial copying, modification, or redistribution rights. | `COST_OR_LICENCE_UNVERIFIED` + `REQUIRES_PAYMENT` — **Zero code copying** |
| **`rhasspy/piper` -> `OHF-Voice/piper1-gpl`** | `GPL-3.0` (moved from `MIT` due to `espeak-ng` `GPL-3.0` dependency) | Voice models in `rhasspy/piper-voices` carry individual MIT / open dataset cards; check each voice folder before shipping. | Permitted if invoked strictly via external CLI subprocess and individual voice cards are verified. | `FREE_OPEN_SOURCE_LOCAL` *(GPL CLI isolation required)* |
| **`ollama/ollama`** | `MIT` | Model-dependent (Qwen2.5/Moondream2 are Apache-2.0). | **Clean Commercial Fit.** | `FREE_OPEN_SOURCE_LOCAL` |

---

## 2. Foundation & Character Generation Models (Images & Identity)

| Model | Official Source | Code / Tooling Licence | Weights Licence | Revenue Cap / Special Terms | InsightFace / Taint Check | Classification | Commercial Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SDXL Base 1.0** | `stabilityai/stable-diffusion-xl-base-1.0` | `MIT` / `Apache-2.0` (`diffusers`) | `CreativeML Open RAIL++-M` | None (behavioural use-based restrictions in Attachment A). **Local Gap:** cached snapshot folder on host lacks `LICENSE` file so `capability_service.ts` reports `UNVERIFIED`. | None | `FREE_OPEN_SOURCE_LOCAL` *(upstream)* / `COST_OR_LICENCE_UNVERIFIED` *(current local cache dir missing `LICENSE`)* | **PASS once local `LICENSE` metadata restored** |
| **SDXL-Lightning (4-step UNet)** | `ByteDance/SDXL-Lightning` | `Apache-2.0` / `diffusers` | `CreativeML Open RAIL++-M` | Inherited Open RAIL++-M terms. Cached locally without `LICENSE` inside snapshot dir. | None | Same as SDXL Base 1.0 | **PASS once local `LICENSE` metadata restored** |
| **FLUX.1 [schnell]** | `black-forest-labs/FLUX.1-schnell` | `Apache-2.0` | `Apache-2.0` | Standard Apache-2.0 attribution/notice preservation; **zero revenue cap**. | None | `FREE_OPEN_SOURCE_LOCAL` | **PASS — Top commercial candidate for Tier 2 image realism** |
| **FLUX.1 [dev]** | `black-forest-labs/FLUX.1-dev` | `Apache-2.0` (`diffusers`) | `FLUX.1 [dev] Non-Commercial License` | Strictly non-commercial weights & outputs without paid BFL licence. | None | `LICENCE_RESTRICTED` | **REJECT** |
| **Stable Diffusion 3.5 (Large/Medium/Turbo)** | `stabilityai/stable-diffusion-3.5-*` | Permissive OSS wrappers | `Stability AI Community License` | Free under **`$1M` annual gross revenue**; Enterprise fee above `$1M`. | None | `FREE_TIER_OPTIONAL` | **DEFER** (Apache-2.0 `FLUX.1-schnell` is cleaner commercially) |
| **`IP-Adapter` & `IP-Adapter-Plus-Face`** | `h94/IP-Adapter` | `Apache-2.0` | `Apache-2.0` | Uses **OpenCLIP ViT-H/14** (`MIT`) image embeddings — avoids InsightFace! Verify base model (`SD 1.5` / `SDXL`) OpenRAIL compliance. | **CLEAN (No InsightFace)** | `FREE_OPEN_SOURCE_LOCAL` | **PASS — Primary legal path for reference-face consistency** |
| **`IP-Adapter-FaceID`** | `h94/IP-Adapter-FaceID` | `Apache-2.0` | Model card depends on InsightFace embeddings | Relies on `InsightFace` `buffalo_l` (`Non-Commercial`). | **TAINTED (`InsightFace`)** | `LICENCE_RESTRICTED` | **REJECT** |
| **`InstantID`** | `InstantX/InstantID` | `Apache-2.0` | Adapters `Apache-2.0`, **requires InsightFace `antelopev2`** | InsightFace weights are non-commercial research only. | **TAINTED (`InsightFace`)** | `LICENCE_RESTRICTED` | **REJECT** |
| **`PuLID` / `PuLID-FLUX`** | `ToTheBeginning/PuLID` | `Apache-2.0` | **Requires InsightFace (`antelopev2`)** (+ `FLUX.1-dev` in FLUX variant) | Dual taint (`InsightFace` + often `FLUX.1-dev`). | **TAINTED (`InsightFace`)** | `LICENCE_RESTRICTED` | **REJECT** |

---

## 3. AI Video, Motion Transfer & Talking-Head Models

| Model | Official Source | Code Licence | Weights Licence | Special Conditions / Dependencies | Classification | Commercial Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`Wan2.1-T2V-1.3B` & `Wan2.1-Fun-1.3B-InP`** | `Wan-AI/Wan2.1-T2V-1.3B`, `alibaba-pai/Wan2.1-Fun-V1.1-1.3B-InP` | `Apache-2.0` | `Apache-2.0` | Zero revenue cap; zero InsightFace/SMPL dependencies. Needs `umt5_xxl` (`Apache-2.0` UMT5) + `Wan2.1_VAE` (`Apache-2.0`). | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Legal) / Constrained by M3 Pro 18 GB speed** |
| **`Wan2.1-I2V-14B` (480p/720p)** | `Wan-AI/Wan2.1-I2V-14B-*` | `Apache-2.0` | `Apache-2.0` | Uses `clip_vision_h` (`MIT` OpenCLIP) + `umt5_xxl` + `Wan2.1_VAE`. Clean licence, **infeasible on 18 GB unified memory**. | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Legal) / Hardware-Rejected for M3 Pro 18 GB** |
| **`LTX-Video` (2B `v0.9.1+` / `LTX-2`)** | `Lightricks/LTX-Video` | `Apache-2.0` / custom | `LTX-Video-Open-Weights-License` / `Open RAIL-M` variant | Free up to **`$10M` annual revenue**; paid agreement above `$10M`. Also check `v0.9.x` acceptable-use restrictions. | `FREE_TIER_OPTIONAL` | **CONDITIONAL (Note `$10M` cap; prefer Apache-2.0 where feasible)** |
| **`CogVideoX-2b`** | `THUDM/CogVideoX-2b` | `Apache-2.0` | `Apache-2.0` | 2B variant is Apache-2.0 (unlike 5B earlier custom terms). | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Legal) / Secondary hardware priority** |
| **`HunyuanVideo` (13B)** | `tencent/HunyuanVideo` | Custom | `Tencent HunyuanVideo Community License` | Commercial restrictions, territory rules, and 24–80 GB VRAM demands. | `LICENCE_RESTRICTED` | **REJECT** |
| **`AnimateDiff` (`v2`/`v3` motion modules)** | `guoyww/animatediff` | `Apache-2.0` | `Apache-2.0` | Inherits base SD model licence (`SD 1.5 OpenRAIL-M` or `SDXL OpenRAIL++-M`). | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Legal)** |
| **`DWPose` + ControlNet OpenPose** | `yzd-v/DWPose`, `lllyasviel/ControlNet` | `Apache-2.0` | `Apache-2.0` | Avoids academic-only OpenPose binaries by using DWPose ONNX models (`Apache-2.0`). | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Legal)** |
| **`Stable Video Diffusion` (`SVD-XT`)** | `stabilityai/stable-video-diffusion-img2vid-xt` | `MIT` | `Stability AI Community License` | Free under `$1M/yr` revenue; rejected previously for lack of prompt/expression control. | `FREE_TIER_OPTIONAL` | **REJECT (Product Fit)** |
| **`LivePortrait` (upstream default)** | `KlingAIResearch/LivePortrait` | `MIT` | Core weights `MIT`, **depends on InsightFace `buffalo_l`** | Explicit upstream README warning prohibits commercial use with InsightFace weights. | `LICENCE_RESTRICTED` | **REJECT unless InsightFace replaced with `MediaPipe` (`Apache-2.0`) & re-verified** |
| **`SadTalker`** | `OpenTalker/SadTalker` | `Apache-2.0` | Unverified training priors + **Basel `BFM_model_front.mat`** | Unitectra paid commercial licence required for BFM 3DMM priors. | `LICENCE_RESTRICTED` | **REJECT** |

---

## 4. Text-to-Speech (English, Hindi, Bengali) & Local LLM/VLM

| Model | Languages Needed | Code Licence | Weights Licence | Caveats / Sub-Dependencies | Classification | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`hexgrad/Kokoro-82M`** | EN (US/UK), HI (`hf_alpha`, `hm_omega`, etc.) — *stock omits BN* | `Apache-2.0` (`kokoro`, `misaki`) | `Apache-2.0` | Fallback G2P calls **`espeak-ng` (`GPL-3.0`)**. Invoke `espeak-ng` strictly out-of-process or use pure G2P lexicons; avoid native `libespeak-ng` C linking in closed apps. | `FREE_OPEN_SOURCE_LOCAL` | **ADOPT (EN + HI)** |
| **`ai4bharat/indic-parler-tts`** | **EN, HI, BN** (+ 18 Indic languages) | `Apache-2.0` | `Apache-2.0` | Clean Apache-2.0 weights (~0.9B). Needs `transformers` / `parler-tts` runtime check in local venv. | `FREE_OPEN_SOURCE_LOCAL` | **ADOPT (BN + Expressive HI/EN)** |
| **`Piper TTS` (`piper1-gpl`)** | EN, HI, community BN | `GPL-3.0` | Per-voice (`MIT` / dataset cards) | Must run strictly as isolated CLI binary; inspect each voice `.json`/card before redistribution. | `FREE_OPEN_SOURCE_LOCAL` | **BACKUP ONLY** |
| **`Coqui XTTS-v2`** | EN, HI | `MPL-2.0` (older) | **`CPML` (Non-Commercial Only)** | Commercial product use explicitly banned. | `LICENCE_RESTRICTED` | **REJECT** |
| **`Qwen2.5-1.5B-Instruct`** | Multilingual LLM (EN + script JSON) | `Apache-2.0` | `Apache-2.0` | Installed and benchmarked in Auravo (`qwen2.5:1.5b`). | `FREE_OPEN_SOURCE_LOCAL` | **KEEP** |
| **`Moondream2` (`moondream:latest`)** | Vision QA / portrait caption & check | `Apache-2.0` | `Apache-2.0` | Installed in Ollama (`1.7 GB`). | `FREE_OPEN_SOURCE_LOCAL` | **EVALUATE FOR QC** |
| **macOS `say` (`Samantha`, `Lekha`)** | EN, HI | Apple macOS EULA | System-bundled | Local machine utility only; do not redistribute voice assets or run hosted multi-tenant API without legal clearance. | `LICENCE_RESTRICTED` | **FALLBACK ONLY** |

---

## 5. Mandatory Gate Action Required Before Using Cached SDXL Locally

Directly observed in `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache/`: neither `models--stabilityai--stable-diffusion-xl-base-1.0` nor `models--ByteDance--SDXL-Lightning` contains `LICENSE` or `README.md` inside its snapshot directory, causing `inspectSdxlCacheDirectory()` in `server/runtime/capability_service.ts` to classify local SDXL provenance as `UNVERIFIED`. In any future implementation sprint, snapshot verification must explicitly fetch/verify official `LICENSE.md` (`CreativeML Open RAIL++-M`) and record SHA-256 digests before enabling Tier 2 capability badges in production UI.

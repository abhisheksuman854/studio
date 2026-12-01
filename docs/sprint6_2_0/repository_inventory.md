# Repository Inventory & Technical Findings

This document provides repository-by-repository technical findings from direct source-code inspection of all 6 unique supplied repositories (A–F), 5 selected candidates from Repository G (`topics/free-video-generator`), and 2 neural human animation candidates (H–I).

---

## Repository A — AI-Powered Video Tutorial Generator
- **URL:** https://github.com/akshitireddy/ai-powered-video-tutorial-generator
- **Inspected Commit:** `9c260890214df68ad8fd0d681d3e77a6a7b7ea9f`
- **Code Licence:** `MIT` (`LICENSE`)
- **Classification:** `FREE_OPEN_SOURCE_LOCAL` (for desktop app & deterministic editor), `HARDWARE_INCOMPATIBLE` (for its Windows/CUDA SoulX-FlashHead presenter runtime on M3 Pro), `FREE_TIER_OPTIONAL` (optional BYOK cloud LLMs/TTS).
- **Overall Architecture:**
  - Tauri v2 (Rust backend in `apps/desktop/src-tauri/src/`) + React/TypeScript frontend (`apps/desktop/src/`) + Python pipeline worker (`services/pipeline/src/alystria/`).
  - Strictly separates **Research & Script Planning**, **Storyboard Approval** (`apps/desktop/src/generationApproval.ts` with optimistic concurrency via `expectedHeadRevisionId`), **Presenter Library & Portrait Suitability Gating** (`apps/desktop/src-tauri/src/presenter_library.rs`), **Model Setup/Downloads** (`model_download.rs`, `presenter_runtime_install.py`), and **Deterministic Timeline Export** (`services/pipeline/src/alystria/editor_export.py`).
- **Portrait Generation vs. Animation Suitability:**
  - Separately tracks portrait identity/rights from animation readiness. Each custom portrait defaults to `PresenterAnimationReview::State(NotReviewed)` and cannot be used for animated presenter scenes until a 5-second local preview is generated, played, and accepted (`PresenterAnimationReview::Accepted`), bound cryptographically to `portrait_artifact_hash`, `output_artifact_hash`, `engine_id`, `worker_contract_id`, and `model_revision`.
- **Can its Animation Engine Be Extracted for Auravo?**
  - **No.** Its presenter animation engine is a Windows-only (`python-3.10.6-embed-amd64.zip`, `cu128`) installer wrapping `Soul-AILab/SoulX-FlashHead` (`9bc03de0`) and `SoulX-FlashHead-1_3B` (~10.4 GB total package). It requires an NVIDIA CUDA 12.8 GPU (12 GB VRAM).

### Full Demo Visual and Technical Assessment
- **Demo URL:** https://github.com/akshitireddy/ai-powered-video-tutorial-generator#watch-the-full-demo (resolves to `https://github.com/user-attachments/assets/7dcfda19-0bb2-4c7f-bcf6-85edffde6c36`, identical to `docs/media/ai-video-tutorial-demo.mp4`, SHA-256 `ae410283b36bf8d880336849683f5dabf2fabcc8c1d4cf4ab9adbb4212ff55bf`).
- **Video Duration & Technical Specs (Verified via `ffprobe`):** `45.20 seconds`, `1440x810` (16:9), `25 fps`, H.264 Constrained Baseline (`1888 kbps`), AAC 48 kHz mono (`171 kbps`), `11,665,038` bytes.
- **Observed Capabilities (Visually Verified via Extracted Frames):**
  - **00:00–00:21 (Lesson Showcase):** Split-screen illustrated lesson ("Light · First Principle: White sunlight carries every visible color") with 4 distinct animated presenters taking turns:
    1. `emma` (realistic woman in rust sweater, home-office background) — natural mouth opening showing teeth, natural eye squint/blink, subtle head nod.
    2. `yuki` (anime woman in teal hoodie) — clean anime linework preserved during speech, natural lip-sync and blinks.
    3. `noah` (realistic man in dark shirt, workshop background) — natural jaw/lip articulation and gaze stability.
    4. `chloe` (3D cartoon woman in yellow sweater) — expressive eyes and mouth movement.
  - **00:22–00:45 (Native Desktop Editor Walkthrough):** Shows the Tauri WebView2 UI: multi-track timeline with audio waveform and caption blocks, script/cue editor, asset library, and the **Model Library** screen showing **`NVIDIA GeForce RTX 4080 Laptop GPU`** in the top-right hardware badge, plus cards for `FLUX.2 Klein 4B FP8`, `MuseTalk 1.5` (8.0 GB VRAM, License: Not verified), `SDXL 1.0 Offset LoRA`, and `SoulX-FlashHead Pro`.
- **Visual Quality Assessment:**
  - Talking-head quality is genuinely photorealistic (for `emma`/`noah`) and style-consistent (for `yuki`/`chloe`) with zero 2D rubber-warping artifacts. Background remains stable behind the moving head.
- **Actual Animation Techniques Identified:**
  - Audio-driven neural talking-head video diffusion (`SoulX-FlashHead Pro 1.3B`), **NOT** 2D landmark warping.
- **Source-Code Mapping:**
  - Presenter preview & gating: `apps/desktop/src-tauri/src/presenter_library.rs`, `services/pipeline/src/alystria/presenter_preview.py`.
  - SoulX runtime manifest: `services/pipeline/src/alystria/presenter_runtime_assets/soulx-flashhead-install-manifest.json`.
  - Timeline export: `services/pipeline/src/alystria/editor_export.py`.
- **Model and Service Dependencies (Verified via `demo-video-provenance.json` & `demo-audio-provenance.json`):**
  - **Video Animation:** `soulx-flashhead-pro` (`soulx-9bc03de0+pro-59119b6c+wav2vec-22aad52d+py3106+cu128`).
  - **Narration TTS:** **Google Gemini API** (`gemini-3.1-flash-tts-preview`, voices `Sulafat`, `Sadaltager`, `Leda`, `Aoede`) — *cloud API, not local TTS*.
  - **ASR Verification:** **Groq** (`whisper-large-v3`) — *cloud API*.
  - **Music:** Kevin MacLeod — *"Immersed"* (CC BY 3.0).
- **Licensing and Cost Implications:**
  - App code is MIT, but `SoulX-FlashHead-1_3B` weights are tagged `license: other` on HuggingFace, and the demo's narration/ASR used external cloud APIs (Gemini/Groq).
- **Hardware Feasibility (M3 Pro 18GB):**
  - **Infeasible.** Demo presenters were generated on an **RTX 4080 Laptop GPU (12 GB dedicated VRAM, CUDA 12.8)**.
- **Reusable Ideas for Auravo:**
  - Architecture: SHA-256-bound animation suitability gate, optimistic-concurrency storyboard approval, provider catalog schema, and deterministic FFmpeg timeline export.
- **Limitations and Uncertainties:**
  - `demo-video-provenance.json` explicitly notes: *"The prepared lesson uses reviewed generated inputs. This is not a claim that the whole demo was generated from one prompt during recording."* Eight bundled portraits passed short-sample review; six others remain still-only.

---

## Repository B — AI Video Generator by webturtles18
- **URL:** https://github.com/webturtles18/ai-video-generator
- **Inspected Commit:** `0987043ccee3568cf520ac9401962db66beee880`
- **Code Licence:** **NONE** (No `LICENSE` file in repository) → `COST_OR_LICENCE_UNVERIFIED`
- **Architecture:** Portable Node.js CLI (`renderer/render-cli.js`) wrapping **Remotion 4.0** (`@remotion/bundler`, `@remotion/renderer`), React 18, Three.js (`@react-three/fiber`), Framer Motion, and D3 to deterministically render `.tsx` compositions to MP4.
- **Assessment:** Provides a clean deterministic frame-based composition pattern for motion graphics, captions, and 3D scenes, **but** offers zero human character animation, has no repository license, and Remotion itself requires a paid company license for teams >3 people. **Conceptual reference only; do not adopt code.**

---

## Repository C — Synctoon
- **URL:** https://github.com/Automate-Animation/synctoon
- **Inspected Commit:** `c7bb8942a2ecfc81b4d39fa495e611d9a7cb0efb`
- **Code Licence:** `GPL-3.0` (`LICENSE`) → `LICENCE_RESTRICTED` (copyleft) for direct code reuse.
- **Architecture:** Python pipeline (`core/create_animation.py` → `core/core.py` → `core/frame_generator.py` → `core/frame_to_video.py`).
  - Converts a text script into 8 structured LLM JSON schemas (head, eyes, emotion, gesture, intensity, zoom, background, character) + word timestamps (`ElevenLabs` API or `Gentle` Docker) + `g2p-en` phoneme-to-viseme mapping.
  - Outputs an editable per-frame instruction table (`video_frames_info.csv`), composites 2D cut-out PNG layers with PIL, and encodes with OpenCV at 24 fps.
- **Assessment:** Strictly **2D cut-out sprite animation** (not photorealistic human animation). Known bugs documented in README (`Blink` CSV column is ignored by `frame_generator.py`). However, its **intermediate per-frame / per-word structured instruction schema** (emotion, gaze, head angle, gesture, viseme, zoom) is a strong conceptual model for Auravo's engine-agnostic Story & Scene Orchestration layer.

---

## Repository D — VidCraftAI
- **URL:** https://github.com/Adiverse07/VidCraftAI
- **Inspected Commit:** `92724fc248374f61f5d30f4cc5f26801ec7394f9`
- **Code Licence:** **NONE** → `COST_OR_LICENCE_UNVERIFIED`
- **Architecture:** React frontend + Flask backend (`server/app.py`) + FastMCP server (`server/mcp_server.py`) using LLM tool selection (`GITHUB_TOKEN` / Azure Inference) to generate and render **Manim** (`manim==0.19.0`) mathematical animations.
- **Assessment:** Mathematical/diagrammatic animation only; zero relevance to human character animation. Useful only as a conceptual validation of separating intent parsing, tool selection, and rendering. **Reject.**

---

## Repository E — AnimatedVideoGenerator
- **URL:** https://github.com/kauntiaakash2/AnimatedVideoGenerator
- **Inspected Commit:** `a13ceb0bc1c068197e3fd98be6b86a9c9aea9845`
- **Code Licence:** **NONE** → `COST_OR_LICENCE_UNVERIFIED` / `REQUIRES_PAYMENT`
- **Architecture:** Despite README claims of OpenCV/Matplotlib/MoviePy animation, the actual `AnimatedVideoGenerator.ipynb` notebook calls **Google Gemini (`gemini-2.0-flash-exp`)** and **Imagen 3 (`imagen-3.0-generate-002`)** plus Gemini Live Audio API, then concatenates static `ImageClip`s with MoviePy.
- **Assessment:** Completely redundant to Auravo's existing FFmpeg `VideoStudioProvider`, unlicensed, and relies on paid cloud APIs. **Reject.**

---

## Repository F — ImageToStory
- **URL:** https://github.com/JosephAssaker/ImageToStory
- **Inspected Commit:** `4219095faea7eb8754ca8879ebf9f1dac60aaf8a`
- **Code Licence:** `GPL-3.0` (`LICENSE`) → `LICENCE_RESTRICTED`
- **Architecture:** Google Colab notebook (`ImageToStory.ipynb`) using BLIP (`Salesforce/blip-image-captioning-large`), OWLv2 (`google/owlv2-base-patch16-ensemble`), spaCy (`en_core_web_sm`), `gTTS`/`ElevenLabs`, and MoviePy + Gizeh for keyword-synchronized bounding-box mask reveal effects on static images.
- **Assessment:** Not character animation; GPL-3.0 copyleft; Colab-oriented. Only conceptually relevant if Video Studio ever adds VLM object-highlighting for static B-roll. **Reject.**

---

## Repository G — GitHub `free-video-generator` Topic (5 Selected Candidates)
Discovered at `https://github.com/topics/free-video-generator`. Five candidates were selected for inspection based on relevance to video pipelines, local generation, and multi-scene orchestration:

1. **`lcy362/agnes-video-generator`** (Commit `26eea33767c909a4bd7dd1c8cf1709da7a660b02`, `MIT`) — Selected because it is the active self-hosted rewrite of `free-short-video-studio` and `vimax-agnes`. **Finding:** Relies on hosted **Agnes AI cloud APIs** (`agnes-video-v2.0`, `agnes-image-2.1-flash`) + `edge_tts` + `moviepy`. Classification: `FREE_TIER_OPTIONAL` / hosted API dependency; not a local neural animation engine.
2. **`Swatikantamishra8/gemini-antigravity-video-studio`** (Commit `28ec0a587db74d6c9b06d4c49ea684b8f7ba769e`, **No License**) — Selected for 3D motion & audio onset sync. **Finding:** Plugin wrapping Remotion + Three.js + Rapier + Blender MCP + SciPy spectral onset (`librosa`). No neural human animation; unlicensed.
3. **`naqashafzal/AI-Content-Studio`** (Commit `e19652c7cc32c0c64abaaea7305282ed92ae92e5`, Custom `license_manager.py` / No OSS License) — Selected because it claims autonomous AI video/content creation. **Finding:** Contains proprietary `license_manager.py` / `license.json` gating; not an open-source $0 local neural animation engine.
4. **`diaaothman5/ai-youtube-shorts-generator`** (Commit `845cbc3fdf252b4326ac6273dd638505e4a23678`, `MIT`) — Selected to check for local shorts pipeline. **Finding:** Static HTML/JS frontend (`index.html`, `files/`); no local neural video or character animation engine.
5. **`lumefield/free-video-generators`** — Selected as a curated index of free-tier video models. **Finding:** Documents hosted cloud web playgrounds (Google Flow/Veo 3.1, Kling, Seedance, HeyGen, LTX-2 on Krea), nearly all watermarked, daily-credit-capped, and **non-commercial**. Unusable for Auravo's local $0 product architecture.

---

## Candidate H — SoulX-FlashHead
- **URL:** https://github.com/Soul-AILab/SoulX-FlashHead
- **Inspected Commit:** `95eb6daa3fef29601cd72ac57b5dbc25dbc59f8b`
- **Code Licence:** `Apache-2.0` (`LICENSE`)
- **Model Weight Licence:** **`license: other`** on HuggingFace (`Soul-AILab/SoulX-FlashHead-1_3B`); Dataset `VividHead` is `cc-by-4.0`; `wav2vec2-base-960h` is `Apache-2.0`.
- **Architecture:** 1.3B-parameter Wan-based audio-driven streaming talking-head diffusion model (`Model_Pro` 6.03 GB + `Model_Lite` + `Wan2.1_VAE.pth` 507 MB + `wav2vec2-base-960h` 377 MB).
- **Assessment:** Produces high-quality talking-head videos (verified in Repo A's demo), **but** is `HARDWARE_INCOMPATIBLE` with M3 Pro 18GB (hard CUDA 12.8, `flash_attn==2.8.0.post2`, `xformers==0.0.31`, `nvidia-nccl-cu12`, `sageattention`, `device="cuda"` in `flash_head_pipeline.py`) AND `COST_OR_LICENCE_UNVERIFIED` / `LICENCE_RESTRICTED` due to `license: other` on weights.

---

## Candidate I — EchoMimicV3
- **URL:** https://github.com/antgroup/echomimic_v3
- **Inspected Commit:** `7e89489ca51c0d008fc1963ec6c03fc5bd0b9397`
- **Code & HF Model Licence:** `Apache-2.0` (`LICENSE.txt` and HuggingFace `BadToBest/EchoMimicV3`).
- **Architecture:** 1.3B-parameter Wan2.1-Fun-Inpaint-based unified multi-modal human animation (`infer_flash.py`, `src/wan_transformer3d_audio.py`, `wav2vec2`, `retina-face==0.0.17`, `tensorflow==2.15.0`, `mmgp`).
- **Assessment:** Even the `EchoMimicV3-Flash` 8-step variant with `mmgp` offloading targets **12 GB NVIDIA CUDA VRAM** (`assert q.device.type == 'cuda'` in `wan_transformer3d_audio.py`, `flash_attn`, `torch.cuda.amp.autocast`). `HARDWARE_INCOMPATIBLE` with Apple M3 Pro 18GB without a major CUDA-to-MPS rewrite, and 1.3B 3D video diffusion + VAE + audio/text encoders would severely exceed practical M3 Pro 18GB unified memory limits.

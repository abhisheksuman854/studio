# Architecture Decision Record (Sprint 6.2.0)

**Final Decision Status:** **`NO_VIABLE_NEURAL_ANIMATION_ENGINE_ON_CURRENT_HARDWARE`**

---

## 1. Adopt / Adapt / Defer / Reject Decisions

| Candidate | Decision | Rationale |
| :--- | :--- | :--- |
| **Repo A (`ai-powered-video-tutorial-generator`)** | **ADAPT (Architecture Only)** | MIT code provides proven portrait-vs-animation separation, SHA-256-bound suitability gating, and timeline approval. **Reject** its Windows/CUDA SoulX-FlashHead runtime. |
| **Repo B (`webturtles18/ai-video-generator`)** | **REJECT / DEFER** | Unlicensed repo; Remotion commercial restrictions; Auravo's FFmpeg `VideoStudioProvider` already handles deterministic rendering. |
| **Repo C (`synctoon`)** | **ADAPT CONCEPTUALLY (Schema Only)** | **Reject** GPL-3.0 code and 2D sprite renderer; adapt the engine-agnostic per-scene/per-word instruction schema concept. |
| **Repo D (`VidCraftAI`)** | **REJECT** | Unlicensed; Manim mathematical animation only. |
| **Repo E (`AnimatedVideoGenerator`)** | **REJECT** | Unlicensed; calls paid Gemini/Imagen APIs; redundant to Video Studio. |
| **Repo F (`ImageToStory`)** | **REJECT** | GPL-3.0; Colab-oriented static image keyword reveals, not human animation. |
| **Repo G (`topics/free-video-generator` 5 candidates)** | **REJECT** | Hosted freemium APIs (`agnes`, `lumefield`), unlicensed wrappers (`swatikant`), or proprietary (`naqash`). |
| **Candidate H (`SoulX-FlashHead`)** | **REJECT** | `HARDWARE_INCOMPATIBLE` (CUDA 12.8, `flash_attn`, `xformers`, `nccl`) and `license: other` on HuggingFace weights. |
| **Candidate I (`EchoMimicV3`)** | **DEFER (Optional Remote CUDA Only)** | `Apache-2.0` code & weights, but `HARDWARE_INCOMPATIBLE` with M3 Pro 18GB (`flash_attn` CUDA assertions + 1.3B 3D video diffusion). |

---

## 2. Direct Answers to Section 12 Questions

1. **Which repository offers the best architecture for Auravo's complete video-creation workflow?**  
   **Repository A (`akshitireddy/ai-powered-video-tutorial-generator`, MIT)** — specifically its separation of portrait generation/import, SHA-256-bound animation suitability gating (`presenter_library.rs`), optimistic-concurrency storyboard approval (`generationApproval.ts`), and deterministic FFmpeg export (`editor_export.py`).

2. **Which repository provides the best reusable animation planning approach?**  
   **Repository C (`Automate-Animation/synctoon`)** conceptually (structured per-word/per-frame emotion, gaze, head angle, gesture, and viseme instruction schema), combined with **Repository A**'s scene/cue revision model. (Do not copy Repo C's GPL-3.0 code.)

3. **Which repository offers the best deterministic rendering architecture?**  
   **Auravo's existing `VideoStudioProvider` (`server/providers/video_studio.ts`)** paired with **Repository A's `editor_export.py`** pattern (deterministic FFmpeg compositing, hardware/non-GPL muxing awareness, strict separation from neural inference). Repository B (`Remotion`) is also deterministic but lacks a repo license and introduces Remotion commercial licensing fees.

4. **Which project offers a viable path to realistic human animation?**  
   On **NVIDIA CUDA (12 GB+ VRAM)**, **Candidate I (`EchoMimicV3`, Apache-2.0)** is the cleanest commercially licensed path, followed by **Candidate H (`SoulX-FlashHead`)** (blocked by `license: other` on weights). On **Apple M3 Pro 18GB**, **none of the investigated 1.3B diffusion repositories** are viable.

5. **Which project offers the best audio-driven facial animation?**  
   Visually, **Candidate H (`SoulX-FlashHead Pro`)** (verified in Repo A's 45.2s demo MP4) and **Candidate I (`EchoMimicV3`)** offer the best audio-driven facial animation, **but both require NVIDIA CUDA GPUs**.

6. **Which existing Auravo implementation should be retained?**  
   - **SDXL-Lightning local portrait generator** (`server/providers/character_gen.ts`, `server/scripts/generate_sdxl_character.py`)
   - **Video Studio FFmpeg compositor** (`server/providers/video_studio.ts`, `server/video_studio.ts`)
   - **Local macOS `say` TTS** (`server/providers/tts.ts`)
   - **Kinetic camera compositor** (`server/providers/kinetic_portraiture.ts`, consolidated into Video Studio)

7. **Which existing implementation should eventually be replaced?**  
   - `server/scripts/generate_motion.py` (`motion_gen.ts` 2D LBS `grid_sample` limb warping)
   - `server/scripts/generate_facial_motion.py` (`living_character.ts` 2D landmark `grid_sample` facial warping)
   - Redundant FFmpeg fallback wrappers in `server/providers/dance_motion.ts` and `server/providers/face_animator.ts`

8. **Can any shortlisted engine realistically run on the M3 Pro with 18GB unified memory?**  
   **No.** Both `SoulX-FlashHead` (1.3B) and `EchoMimicV3` (1.3B) hard-depend on CUDA-only extensions (`flash_attn`, `xformers`, `nvidia-nccl-cu12`, `torch.cuda.amp`) and 12+ GB dedicated NVIDIA VRAM. On an 18 GB unified memory Mac (~12–13.5 GB usable after macOS overhead), CPU-to-GPU offloading saves zero memory and 1.3B 3D video diffusion is hardware-incompatible.

9. **Can it do so with $0 monetary expenditure?**  
   Only the **non-diffusion / deterministic** parts (SDXL-Lightning portrait generation + FFmpeg Video Studio + macOS `say` TTS) run at `$0.00` on M3 Pro 18GB today. Running `SoulX-FlashHead` or `EchoMimicV3` would require purchasing or renting NVIDIA CUDA hardware, violating `$0.00`.

10. **Can it be used commercially under verified licences?**  
    - `EchoMimicV3`: **Yes** (`Apache-2.0` code & weights, though `retina-face` dependency weights need verification).
    - `SoulX-FlashHead`: **No / Unresolved** (code is `Apache-2.0`, but HuggingFace weights `SoulX-FlashHead-1_3B` declare `license: other`).
    - Auravo's retained stack: **Yes** (`Open RAIL++-M` for SDXL-Lightning, MIT/OSS; use `h264_videotoolbox` or `libopenh264` instead of GPL `libx264` for commercial binary distribution).

11. **What is the single best next implementation target?**  
    Implement the **Provider Abstraction + SHA-256 Portrait Suitability Gate** (Phase 1, adapted from Repo A), retire 2D `grid_sample` warping, and run a **bounded feasibility spike on lightweight non-diffusion 2D-latent neural portrait models** (e.g., **LivePortrait** via PyTorch MPS/ONNX, ~300 MB–1 GB) that can actually fit within M3 Pro 18GB unified memory—before attempting any further video animation features.

12. **What must we stop spending development effort on?**  
    **Stop all further tuning of 2D `torch.nn.functional.grid_sample` pixel-warping** (`generate_motion.py`, `generate_facial_motion.py`, hardcoded limb coordinates, or Apple Vision 2D displacement fields) for speech, expressions, or body movement. No amount of mathematical smoothing can synthesize teeth, inner mouth, 3D head parallax, or disoccluded backgrounds from a static 2D grid warp.

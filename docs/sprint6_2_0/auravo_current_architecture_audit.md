# Auravo Current Architecture Audit

This audit verifies Auravo's actual current implementation in `/Users/abhisheksuman/Documents/GitHub/studio` (`d384ae3751308b48ba732cd9aea73e03a2d25878`).

---

## 1. Existing Assets & Database State
- **Database:** `data/studio.db` (`248 KB` / `253,952` bytes), `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations, `15` applied migrations.
- **Character #1:** `Aria Dev` (`AURAVO_LOCAL_VECTOR_V1`, `/api/media/images/char_aria_dev_1794907355086.png`).
- **Animation #1:** `Aria Dev - Stage Wave Animation` (`wave`, `AURAVO_LOCAL_KINEMATIC_PYTORCH_V1`).
- **Videos #1–4:** `9:16` (`1080x1920`) composed videos rendered via `VideoStudioProvider`.

---

## 2. Module-by-Module Verification

| Module | File Path | Actual Implementation | Classification | Retain / Deprecate |
| :--- | :--- | :--- | :--- | :--- |
| **Character Gen** | `server/providers/character_gen.ts`, `server/scripts/generate_sdxl_character.py` | Local **SDXL-Lightning 4-step** (MPS fp16 UNet + CPU fp32 VAE) with `HF_HUB_OFFLINE=1` + Resvg SVG fallback. | **Genuinely working local AI** | **RETAIN** (separate from animation readiness). |
| **Motion Studio** | `server/providers/motion_gen.ts`, `server/scripts/generate_motion.py` | Hardcoded 2D Linear Blend Skinning (LBS) joint coordinates (`j0`–`j3` for 768x1024) + `torch.nn.functional.grid_sample` 2D pixel warping. | **Procedural 2D pixel deformation only** | **DEPRECATE** (cannot produce natural human movement; warps background with limbs). |
| **Living Characters** | `server/providers/living_character.ts`, `server/scripts/generate_facial_motion.py`, `server/bin/detect_face_landmarks.swift` | Native macOS Apple Vision (`VNDetectFaceLandmarksRequest`, 76 landmarks) + PyTorch `grid_sample` 2D displacement fields for blink, gaze, smile, surprise, respiration. | **Procedural 2D facial warping only** | **DEPRECATE for speech/expressive acting** (cannot synthesize teeth, inner mouth, lip-sync, or 3D head pose; causes artificial 2D distortion). |
| **Face Animator** | `server/providers/face_animator.ts` | Remote LivePortrait HTTP client (`AI_WORKER_URL`) with fallback to **FFmpeg `zoompan` camera push-in** (`renderLocalFacialMotion()`). | **Remote-dependent / Camera movement only** | **REPLACE** with unified Animation Provider interface. |
| **Dance Motion** | `server/providers/dance_motion.ts` | Optional `@gradio/client` (`KwaiVGI/LivePortrait` if `USE_HF_MOTION=true`) with fallback to **5 FFmpeg `scale`/`crop` camera movements**. | **Camera movement only** | **DEPRECATE** (duplicates `kinetic_portraiture.ts` and `neural_dance.ts`). |
| **Neural Dance** | `server/providers/neural_dance.ts` | Remote HTTP client for Google Colab / Kaggle GPU worker (`NEURAL_DANCE_GPU_URL`). | **External GPU dependent** | **KEEP AS OPTIONAL REMOTE ADAPTER** only if user brings free Colab, never as core local architecture. |
| **Kinetic Portraiture** | `server/providers/kinetic_portraiture.ts` | Multi-scene FFmpeg Ken Burns camera presets (`push_in`, `pan_right`, etc.) + `xfade` transitions + `LocalTTSProvider` + subtitles. | **Working deterministic camera/scene compositor** | **MERGE / CONSOLIDATE** into unified Video Studio renderer. |
| **Video Studio** | `server/providers/video_studio.ts`, `server/video_studio.ts` | Deterministic FFmpeg compositor (`9:16`, `16:9`, `1:1`, blurred backdrop, stage matte, letterbox, full bleed), SVG overlays, stereo AAC audio, SHA-256 verification. | **Genuinely working deterministic renderer** | **RETAIN** as core Rendering System. |
| **Local TTS** | `server/providers/tts.ts` | macOS `say` (`Samantha`, `Lekha`) → FFmpeg MP3 + `ffprobe` duration check. | **Genuinely working $0 local TTS** | **RETAIN** (with future upgrade path to local neural TTS like Kokoro ONNX). |
| **UI & Studio Tabs** | `web/main.tsx`, `web/product_views.tsx` | React 18 SPA with Dashboard, Projects, Characters, Motion Studio, Video Studio, Asset Library. | **Working UI** | **RETAIN & REFACTOR** to add Portrait Suitability Gate & Provider selector. |

---

## 3. Root Cause of Unsatisfactory Visual Output
1. **No Pixel Synthesis:** `generate_motion.py` and `generate_facial_motion.py` only rearrange existing 2D pixels via `grid_sample`. Opening a mouth or turning a head requires **synthesizing unseen geometry** (teeth, tongue, jaw underside, ear occlusion, background inpainting).
2. **Duplicated Providers:** Four separate providers (`motion_gen.ts`, `living_character.ts`, `face_animator.ts`, `dance_motion.ts`) overlap or fall back to FFmpeg camera panning (`zoompan`/`crop`), creating maintenance overhead without solving character realism.
3. **Missing Portrait Suitability Gate:** Auravo currently allows any generated image (even side-profiles or stylized vectors) to be sent directly to `grid_sample` deformation without checking whether the portrait is animation-compatible.

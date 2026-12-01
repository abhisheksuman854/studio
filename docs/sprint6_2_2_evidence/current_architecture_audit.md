# Current Architecture Audit (Sprint 6.2.2)

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio` (`main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`)  
**Database Integrity:** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` violations.

## 1. Implemented vs. Non-Implemented Capabilities (Code-Traced)

| Product Area | Actual Code Path | Current Status | Hardware / OS Coupling |
|---|---|---|---|
| **Character Studio (Library & Vector Fallback)** | `server/providers/character_gen.ts`, `server/app.ts`, `data/studio.db` (`characters`) | **Implemented & Verified** | Cross-platform (`@resvg/resvg-js` SVG rendering). |
| **Character Studio (Local SDXL)** | `server/providers/character_gen.ts:126-127`, `server/scripts/generate_sdxl_character.py` | **Implemented, Hardware/Model Dependent** | Hardcodes `/Users/abhisheksuman/.local/share/auravo/venvs/phase2a/bin/python` (or `AURAVO_PYTHON_BIN`); fails when `diffusers`/weights absent. |
| **Motion Studio** | `server/motion_studio.ts`, `server/providers/motion_gen.ts`, `server/scripts/generate_motion.py` | **Implemented & Verified** (2D kinematic PyTorch `grid_sample` + FFmpeg) | Probes `phase2a` venv, `.pyenv/versions/3.10.6`, `/opt/homebrew/bin/python3`, `python3`. |
| **Video Studio & Kinetic Portraiture** | `server/video_studio.ts`, `server/providers/video_studio.ts`, `server/providers/kinetic_portraiture.ts`, `server/scripts/generate_video_overlay.py` | **Implemented & Verified** | FFmpeg `zoompan`/`xfade`/overlay compositing; degrades cleanly with warning if Python `PIL` is missing on default `python3`. |
| **Living Character (2D Facial Deformation)** | `server/providers/living_character.ts`, `server/scripts/generate_facial_motion.py`, `server/bin/detect_face_landmarks` | **Experimental / Failed Visual Gate** | **macOS-only** (`detect_face_landmarks.swift` uses Apple `Vision` framework); 2D `grid_sample` fails natural blink gate (eyebrow smearing, seams). |
| **Resource Coordinator** | `server/coordinator/coordinator.ts`, `resource_reservations` table | **Partially Wired** | `server/providers/llm.ts` calls `coordinator.acquire('LLM', ...)`. `motion_gen.ts` & `video_studio.ts` call non-matching `requestReservation(...)`; `character_gen.ts`, `kinetic_portraiture.ts`, `living_character.ts` do not acquire reservations. |
| **Capability Detection & UI Gating** | `server/app.ts:57` (`/api/health`), `web/product_views.tsx` | **Not Implemented** | `/api/health` only checks `ffmpeg -version`. UI has no runtime capability contract. |

## 2. Database Schema Findings (`data/studio.db`)

- **Asset & Project Tables:** `characters`, `character_animations`, `character_videos`, `projects`, `assets`, `jobs`, `resource_reservations`.
- **Portability Gap:** `characters.generationModel` and `character_animations.modelUsed` exist, and `metadata` JSON columns exist, **but** there is no standardized provenance/dependency schema recording required runtime tier, model licence classification, or fallback behavior when a project is opened on a different machine.

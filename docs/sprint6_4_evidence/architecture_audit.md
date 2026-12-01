# Video Studio Architecture Audit — Sprint 6.4

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Host Disk Available:** `527 MiB` (`100%` capacity on `/System/Volumes/Data`)

## 1. Capability Classification

| Capability | Code Path | Classification | Notes |
|---|---|---|---|
| **Project CRUD & Persistence** | `server/app.ts` (`/api/projects`), `data/studio.db` (`projects`) | `IMPLEMENTED_AND_VERIFIED` | Supports nullable `characterId` and `metadata` JSON (`scenes`, `aspectRatio`, `audioTrack`, etc.). |
| **Kinetic Portraiture (Camera, Transitions, Overlays, BGM)** | `server/video_studio.ts` (`/api/videos/kinetic/*`), `server/providers/kinetic_portraiture.ts` | `IMPLEMENTED_AND_VERIFIED` | FFmpeg `zoompan`, `xfade`, PIL/FFmpeg overlays, BGM mixing; `1..5` scenes. Protected by `withResourceAdmission` (`KINETIC_VIDEO`, `enforceHeadroom: true`). |
| **Single Animation Video Composer & Export** | `server/video_studio.ts` (`/api/videos/compose`, `/save`), `server/providers/video_studio.ts` | `IMPLEMENTED_AND_VERIFIED` | Composes Motion Studio animations into `9:16`, `16:9`, `1:1` MP4s with `stage_matte`, `blurred_backdrop`, `cinematic_letterbox`, `full_bleed`. |
| **2D Motion Presets** | `server/motion_studio.ts`, `server/providers/motion_gen.ts` | `IMPLEMENTED_AND_VERIFIED` | 2D kinematic PyTorch `grid_sample` + FFmpeg. Not full-body neural animation. |
| **Living Character (2D Facial Animation)** | `server/providers/living_character.ts` | `PARTIALLY_IMPLEMENTED` / `EXPERIMENTAL` | macOS Apple Vision + 2D `grid_sample`; natural blinking failed Sprint 6.1.4 visual gate. |
| **Neural Portrait / Text-to-Video** | `server/runtime/capability_service.ts` | `UNAVAILABLE` | No local neural video model; gated fail-closed (`UNAVAILABLE_HARDWARE` / `NOT_IMPLEMENTED`). |
| **General Text-Based Video Project (Without Character)** | `projects` (`characterId: null`) | `PARTIALLY_IMPLEMENTED` | `projects` table supports `characterId: null`, but `/api/videos/kinetic/*` endpoints require a `characterId` in `characters` and `character_videos.characterId` is `NOT NULL`. |

## 2. UX Gaps in Current `web/main.tsx` (`VideoStudio`)
- `VideoStudio` spans ~2,260 lines in `web/main.tsx` with no clean 4-area editing layout (Project/Scene Navigation, Main Preview, Scene Inspector, Scene Sequence Timeline).
- No distinct **Character-based** vs **General text-based** project setup flow.
- No scene duplication, reorder up/down, or delete-with-confirmation.
- No clear unsaved-changes indicator or truthful distinction between configuration, preview, render, completed export, and capability/resource-blocked states.

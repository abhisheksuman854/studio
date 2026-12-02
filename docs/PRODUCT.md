# Auravo Studio — Product Overview

Auravo Studio is a local-first, strictly **$0-cost** AI character and vertical short-form video creation workspace. It enables creators to build reusable fictional characters, animate portraits, and export `1080x1920` MP4 videos on consumer Apple Silicon hardware without paid APIs or cloud subscriptions.

## Core Studios (Implemented)

1. **Character Studio** (`web/character_studio.tsx`):
   - Create, preview, compare, edit, and manage character entities (`characters` table) with identity tokens and prompt/seed metadata.
   - Supports deterministic local vector generation (`AURAVO_LOCAL_VECTOR_V1`) on all machines and async ComfyUI/SDXL portrait generation on capable Tier 2 hardware.
2. **Motion Studio** (`server/motion_studio.ts`):
   - Generates animated character clips (`character_animations` table) from saved character portraits using local kinetic portraiture and FFmpeg pipelines.
3. **Video Studio** (`server/video_studio.tsx`, `server/video_studio.ts`):
   - Multi-scene vertical (`1080x1920`) timeline editor supporting character-backed and general scenes, local TTS/audio mixing, SRT subtitles, and MP4 export (`character_videos` table).
4. **Shared Projects & Asset Library** (`projects` table):
   - Links characters, animations, and videos into reusable project records scoped per authenticated user.

## Planned Capabilities (Adaptive Studio — Sprint 7.0+)

- **Lightweight Story & Script Studio:** Local Ollama-assisted beat and story generation serialized via `ResourceCoordinator`.
- **Scene & Storyboard Planning:** Structured multi-beat planning before media rendering.
- **Adaptive Execution & Deferred Generation:** Hardware-profile-aware workflows (`Essential`, `Lightweight`, `Balanced`, `Advanced`) so projects authored on an 8 GB laptop can defer heavy rendering to an 18 GB+ workstation. See [`docs/ADAPTIVE_STUDIO.md`](./ADAPTIVE_STUDIO.md).

## Product Boundaries

- Zero paid APIs, cloud GPUs, or subscriptions.
- No fabricated progress percentages or fake visual-quality claims; UI surfaces genuine backend states and capability gates.
- Photorealistic portrait generation and identity consistency via ComfyUI are **not** available on 8 GB machines and remain pending Home M3 Pro validation.

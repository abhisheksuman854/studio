# Proposed Future-Proof Architecture for Auravo Studio

Because no 1.3B neural video diffusion engine (`SoulX-FlashHead`, `EchoMimicV3`) can run on the Apple M3 Pro 18GB, Auravo must **decouple its product architecture** so that:
1. Portrait generation, story/timeline orchestration, and deterministic video export work **100% locally at $0.00 today**.
2. Animation is served through a **pluggable Animation Provider System** with strict **Quality & Compatibility Gates**, preventing unsuitable portraits or degraded 2D warping from masquerading as "animated characters."

---

## 1. Five-Layer Architecture

### A. Character Generation Layer
- **Existing Auravo Modules:** `server/providers/character_gen.ts`, `server/scripts/generate_sdxl_character.py`.
- **Responsibilities:** Original fictional character creation, local SDXL-Lightning portrait synthesis, identity token locking, SHA-256 provenance tracking, and **frontal/lighting quality assessment**.
- **Rule:** Never marks a portrait as "animation-ready" upon creation.

### B. Animation Provider System (Pluggable Contract)
Every animation backend implements a unified `AnimationProvider` interface declaring:
- `providerId`, `supportedCharacterTypes` (`realistic`, `anime`, `stylized`)
- `requiredInputs` (`portrait`, `audio`, `pose`, `prompt`)
- `supportedResolutions`, `supportedBehaviors` (`static_kinetic`, `facial_warping`, `neural_talking_head`, `lip_sync`)
- `modelAndLicenceMetadata` (separate code vs. weights licence)
- `hardwareRequirements` (`mps`, `cpu`, `cuda_remote`) & `memoryBudgetMb`
- `passedVisualAcceptance: boolean`

**Initial Provider Tiers:**
1. **`static_kinetic` (Active Local, $0.00):** Deterministic camera framing/push-in via FFmpeg (no fake 2D face distortion).
2. **`lightweight_neural_portrait` (Target Feasibility Spike):** Candidate slot for a <4 GB peak-memory MPS/ONNX portrait engine (e.g., LivePortrait ONNX/MPS or SadTalker MPS) *only if* it passes visual acceptance on M3 Pro 18GB.
3. **`remote_cuda_worker` (Optional BYO-GPU):** Optional Colab/remote endpoint for `EchoMimicV3` (Apache-2.0) when external CUDA hardware is attached.
4. *Deprecated:* `generate_motion.py` and `generate_facial_motion.py` (`grid_sample` 2D warping) are retired from primary creative workflows.

### C. Story & Scene Orchestration (Engine-Agnostic Timeline)
- **Inspired by:** Repo A (`generationApproval.ts`) + Repo C (`synctoon` structured instruction schema).
- **Responsibilities:** Represents a video as an engine-agnostic JSON timeline (`scenes[]` with `dialogue`, `emotion`, `gazeDirection`, `gesture`, `durationMs`, `audioTrack`, `transition`, `presenterRef`) with optimistic revision locking (`expectedRevisionId`).

### D. Deterministic Rendering System
- **Existing Auravo Modules:** `server/providers/video_studio.ts`, `server/providers/tts.ts`.
- **Responsibilities:** Audio mixing (48 kHz stereo AAC), SVG/HTML-style subtitle overlays, aspect-ratio framing (`9:16`, `16:9`, `1:1`), transitions, and final MP4 export. Completely separated from neural inference.

### E. Quality & Compatibility Gates (Adapted from Repo A)
- **Inspired by:** Repo A (`presenter_library.rs` `PresenterAnimationAcceptance`).
- **Rule:** A `(characterId, portraitSha256, providerId, modelRevision)` tuple must pass a **short preview + human/automated acceptance gate** (checking face integrity, no background tearing, non-static motion, audio sync) before it is unlocked for full Video Studio production.

---

## 2. Architecture Diagram

```mermaid
flowchart TD
    subgraph A["A. Character Generation"]
        CG["SDXL-Lightning Local MPS/CPU\n(character_gen.ts)"]
        DB_C[("SQLite: characters\n+ portraitSha256")]
        CG --> DB_C
    end

    subgraph C["C. Story & Scene Orchestration"]
        PLAN["Engine-Agnostic Timeline\n(Script, Emotion, Gaze, Timing)"]
        TTS["LocalTTSProvider\n(macOS say / future Kokoro)"]
        PLAN --> TTS
    end

    subgraph E["E. Quality & Compatibility Gate"]
        GATE{"SHA-256 Bound\nSuitability Gate\n(Preview Accepted?)"}
    end

    subgraph B["B. Animation Provider System"]
        P1["Provider 1: Static / Kinetic\n(FFmpeg Camera — Active $0)"]
        P2["Provider 2: Lightweight MPS Neural\n(Future Spike: LivePortrait/SadTalker)"]
        P3["Provider 3: Optional Remote CUDA\n(EchoMimicV3 Apache-2.0)"]
    end

    subgraph D["D. Deterministic Rendering System"]
        VS["VideoStudioProvider\n(FFmpeg Framing, Captions, Stereo AAC)"]
        MP4["Verified Master MP4 + SHA-256"]
        VS --> MP4
    end

    DB_C --> GATE
    GATE -- "Not Reviewed / Incompatible" --> P1
    GATE -- "Accepted for Provider" --> P2
    GATE -- "Remote GPU Attached" --> P3
    P1 --> VS
    P2 --> VS
    P3 --> VS
    PLAN --> VS
    TTS --> VS
```

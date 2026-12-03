# Auravo Studio — Adaptive Studio Architecture (Sprint 7.0 / 7.0.1)

> **Status:** **FOUNDATION IMPLEMENTED.** Capability-driven profile selection, independent 8-operation readiness planning, and the `auravo.project.package/v1` portability contract are implemented and verified. Cross-device remote worker execution remains future work.

## 1. Execution Profiles (Capability-Driven)

| Profile | Capability Criteria | Enabled Capabilities |
| :--- | :--- | :--- |
| **Essential** | Baseline host (no AI/media deps required) | Story/script/character/scene/shot/subtitle editing; save/export gated on writable storage (`>= 50 MB` free) |
| **Lightweight** | `Essential` + Ollama (with installed model) OR Piper TTS + `>= 1 GB` free disk | Essential + available lightweight narration script or offline Piper voice synthesis |
| **Balanced** | Verified ComfyUI/SDXL (`AVAILABLE`) + `>= 1 GB` free disk + Ollama/Piper/FFmpeg | Lightweight + local SDXL portrait generation & full video export (`ResourceCoordinator` exclusive lock) |
| **Advanced** | Verified SDXL + Ollama + Piper + Video Export + `>= 1 GB` free disk + healthy memory headroom | All local creative workflows verified and ready simultaneously (serialized by `ResourceCoordinator`) |

## 2. Planned Capabilities

1. **Capability Detection & Adaptive Planning:** Extend `CapabilityService` (`server/runtime/capability_service.ts`) to map live host probes to the active execution profile.
2. **Lightweight Story Studio:** Local Ollama-backed story concept and beat generation serialized with `ResourceCoordinator`.
3. **Scene & Storyboard Planning:** Structured scene definitions linking characters, dialogue, timing, and visual prompts prior to rendering.
4. **Deferred Image & Video Generation:** Allow projects authored on an 8 GB machine (`Lightweight`) to queue generation intents for execution later on an 18 GB+ machine (`Balanced`) using portable project bundles.
5. **Optional Local-Network Rendering (Future):** Authenticated, opt-in LAN worker handoff between trusted user machines (no public exposure, `$0` cost).

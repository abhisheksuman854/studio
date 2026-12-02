# Auravo Studio — Adaptive Studio Architecture (Proposed — Sprint 7.0+)

> **Status:** **PROPOSED / NOT YET IMPLEMENTED.** Adaptive Studio is the approved next product architecture, designed to preserve the strict `$0.00` policy across both constrained (8 GB M1) and workstation (18 GB+ M3 Pro) hardware.

## 1. Execution Profiles

| Profile | Target Hardware | Enabled Capabilities |
| :--- | :--- | :--- |
| **Essential** | `< 8 GB` RAM / minimal host | Project management, Character Library, Vector fallback, FFmpeg Tier 1 export |
| **Lightweight** | `8 GB` Apple Silicon (Office M1) | Essential + lightweight Ollama story/beat planning (when disk/RAM permit), deferred heavy media queues |
| **Balanced** | `16–18 GB` Apple Silicon (Home M3 Pro) | Lightweight + serialized ComfyUI SDXL portrait generation & local TTS (`ResourceCoordinator` exclusive lock) |
| **Advanced** | `32 GB+` Apple Silicon / local GPU | Higher-throughput local diffusion and optional local-network rendering |

## 2. Planned Capabilities

1. **Capability Detection & Adaptive Planning:** Extend `CapabilityService` (`server/runtime/capability_service.ts`) to map live host probes to the active execution profile.
2. **Lightweight Story Studio:** Local Ollama-backed story concept and beat generation serialized with `ResourceCoordinator`.
3. **Scene & Storyboard Planning:** Structured scene definitions linking characters, dialogue, timing, and visual prompts prior to rendering.
4. **Deferred Image & Video Generation:** Allow projects authored on an 8 GB machine (`Lightweight`) to queue generation intents for execution later on an 18 GB+ machine (`Balanced`) using portable project bundles.
5. **Optional Local-Network Rendering (Future):** Authenticated, opt-in LAN worker handoff between trusted user machines (no public exposure, `$0` cost).

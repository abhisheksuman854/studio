# Auravo Studio — Roadmap

1. **Home Mac Photorealistic Portrait & Identity Validation (`Sprint 6.6.0` — Next):**
   - Install `Comfy-Org/ComfyUI >= 0.3.0` at `~/.local/share/auravo/workers/comfyui/` on the 18 GB M3 Pro.
   - Download approved SDXL/IP-Adapter weights and verify local `shasum -a 256` checksums.
   - Benchmark `1024x1024` MPS memory/latency, `ResourceCoordinator`/Ollama exclusivity, and portrait identity consistency.
2. **Repository Governance (`Sprint 6.6.1` — In Progress):**
   - Consolidate authoritative docs (`Phase B` complete) and keep `docs/CURRENT_STATE.md` synchronized.
3. **Adaptive Studio Foundation (`Sprint 7.0` — Planned):**
   - Implement hardware execution profiles (`Essential`, `Lightweight`, `Balanced`, `Advanced`) in `CapabilityService`.
4. **Lightweight Story Studio (`Sprint 7.x` — Planned):**
   - Ollama-assisted story/beat generation serialized via `ResourceCoordinator`.
5. **Scene & Storyboard Planning (`Sprint 7.x` — Planned):**
   - Structured multi-scene storyboard editor bridging Story, Character, and Video Studios.
6. **Shared Character & Asset Workflows (`Sprint 7.x` — Planned):**
   - Seamless character/asset reuse across Story, Motion, and Video pipelines.
7. **Project Portability & Deferred Generation (`Sprint 7.4` — Implemented on Office Mac; Home-Mac transfer pending):**
   - Author lightweight projects on 8 GB laptops, export `auravo.project.package/v2` packages with embedded assets and deferred task manifests, and resume eligible work on 18 GB+ machines.
8. **Adaptive Video Production (`Sprint 7.x+` — Planned):**
   - Extend Video Studio with adaptive rendering presets while preserving Tier 1 FFmpeg reliability.

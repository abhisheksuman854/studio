# Customer Hardware Compatibility Matrix (Sprint 6.2.2)

**Status Legend:**
- **Implemented & Verified**: Working in current codebase and verified by tests/inspection.
- **Implemented (Hardware/Model Dependent)**: Code exists, requires optional Tier 2/3 local runtime & weights.
- **Experimental (Failed Visual Gate)**: Exists in code (`grid_sample` + macOS Vision) but failed visual acceptance; not production-ready.
- **Not Implemented**: Planned capability, no production implementation yet.
- **Blocked by Licensing**: Commercial use blocked without third-party licence or replacement weights.
- **Unproven**: Local visual quality or runtime behavior not yet demonstrated.

| Capability | Tier 1: Standard Hardware (e.g., 8 GB M1 / 8 GB CPU) | Tier 2: Enhanced Hardware (e.g., 16–18 GB M-Pro / 8 GB+ CUDA) | Tier 3: High-Performance (32 GB+ Unified / 16 GB+ VRAM) |
|---|---|---|---|
| **Character library** | Implemented & Verified | Implemented & Verified | Implemented & Verified |
| **Existing portrait usage** | Implemented & Verified | Implemented & Verified | Implemented & Verified |
| **Character generation** | Implemented & Verified (`AURAVO_LOCAL_VECTOR_V1` SVG/Resvg); SDXL `UNAVAILABLE_HARDWARE` / `UNAVAILABLE_MODEL` | Implemented (Hardware/Model Dependent — SDXL `CreativeML Open RAIL++-M`) | Implemented (Hardware/Model Dependent — SDXL `CreativeML Open RAIL++-M`) |
| **Kinetic portraiture** | Implemented & Verified (FFmpeg `zoompan`/`xfade`) | Implemented & Verified | Implemented & Verified |
| **Facial animation (2D)** | Experimental (Failed Visual Gate — eyebrow smearing & seams; macOS-only) | Experimental (Failed Visual Gate) | Experimental (Failed Visual Gate) |
| **Facial animation (Neural)** | `UNAVAILABLE_HARDWARE` (8 GB RAM insufficient for ~9–11 GB LivePortrait) | Not Implemented / Blocked by Licensing (InsightFace `buffalo_l` / BFM) / Unproven | Not Implemented / Blocked by Licensing / Unproven |
| **Natural blinking** | `UNAVAILABLE_HARDWARE` / Failed in 2D | Not Implemented / Unproven | Not Implemented / Unproven |
| **Eye movement** | Failed in 2D (`grid_sample`); Neural Not Implemented | Not Implemented / Unproven | Not Implemented / Unproven |
| **Facial expressions** | Failed in 2D; Neural Not Implemented | Not Implemented / Unproven | Not Implemented / Unproven |
| **Lip-sync** | Not Implemented (`UNAVAILABLE_HARDWARE` + SadTalker BFM Blocked by Licensing) | Not Implemented / Blocked by Licensing (BFM) | Not Implemented / Blocked by Licensing (BFM) |
| **Motion generation** | Implemented & Verified (2D kinematic PyTorch `grid_sample` + FFmpeg) | Implemented & Verified | Implemented & Verified |
| **Video composition** | Implemented & Verified (FFmpeg) | Implemented & Verified | Implemented & Verified |
| **Video export** | Implemented & Verified (FFmpeg) | Implemented & Verified | Implemented & Verified |

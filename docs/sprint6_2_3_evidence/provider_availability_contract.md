# Provider Availability Contract (Sprint 6.2.3)

**Types:** `CapabilityStatus`, `FeatureCapability`, `ProviderAvailability`, `RuntimeProvider` in `server/runtime/capability_service.ts`.

## Provider Classifications
1. **Character Generation:**
   - `AURAVO_LOCAL_VECTOR_V1` (`sqlite_character_library` + `@resvg/resvg-js`): `AVAILABLE` on Tier 1+.
   - `sdxl_lightning_local`: `UNAVAILABLE_HARDWARE` on `< 12 GB` non-CUDA hosts, `UNAVAILABLE_DEPENDENCY` when `diffusers` is missing, `UNAVAILABLE_MODEL` when weights are absent, `UNAVAILABLE_LICENCE` if licence metadata is unverified, and `AVAILABLE_WITH_LIMITATIONS` (`CreativeML Open RAIL++-M`) when all checks pass.
2. **Portrait & Facial Animation:**
   - `kinetic_portraiture_ffmpeg`: `AVAILABLE` when FFmpeg and disk headroom are present.
   - `living_character_2d_experimental`: `AVAILABLE_WITH_LIMITATIONS` on macOS with Apple Vision + Python (`torch`, `PIL`, `numpy`), explicitly marked experimental with failed natural blink visual gate.
   - `neural_portrait_unconfigured`: `UNAVAILABLE_HARDWARE` / `NOT_IMPLEMENTED` (no fake neural provider added).
3. **Motion Generation & Video Composition:**
   - `motion_gen_2d_kinematic`: `AVAILABLE_WITH_LIMITATIONS` (explicit 2D kinematic limitation).
   - `video_studio_ffmpeg` / `video_studio_ffmpeg_export`: `AVAILABLE` when FFmpeg and disk headroom are present.

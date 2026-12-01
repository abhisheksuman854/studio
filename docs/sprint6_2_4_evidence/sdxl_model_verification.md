# SDXL Model & Licence Verification (Sprint 6.2.4)

**Implementation:** `inspectSdxlCacheDirectory` & `evaluateCapabilitiesFromSnapshot` in `server/runtime/capability_service.ts`.

## Independent Verification Logic
- **Model Weights (`SdxlModelStatus`):**
  - `VERIFIED`: Both `models--stabilityai--stable-diffusion-xl-base-1.0` (`model_index.json`, `unet/`, `vae/`) and `models--ByteDance--SDXL-Lightning` (`sdxl_lightning_4step_unet.safetensors`) exist in a valid snapshot.
  - `INCOMPLETE`: One repo or partial files exist -> maps `localSdxlPortraitGeneration` to `UNAVAILABLE_MODEL`.
  - `NOT_FOUND`: Neither repo exists (including caches with only unrelated files or `version.txt`) -> maps to `UNAVAILABLE_MODEL`.
- **Licence Status (`SdxlLicenceStatus`, Independent of Weights):**
  - `UNVERIFIED`: No `LICENSE`, `LICENSE.md`, or `README.md` metadata found in snapshot -> maps to `UNAVAILABLE_LICENCE` even when weights are `VERIFIED`.
  - `RESTRICTED`: Licence metadata present; preserves `CreativeML Open RAIL++-M` classification and obligations (`AVAILABLE_WITH_LIMITATIONS`). Never asserts unrestricted commercial clearance.

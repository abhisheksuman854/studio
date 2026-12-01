# Runtime Capability Detection Specification (Sprint 6.2.2)

## 1. Purpose

Auravo must never advertise a feature in the UI solely because a route or button exists. Capability detection must execute real runtime checks and return structured per-feature availability.

## 2. Feature Availability Enum

Every capability in the backend and frontend must report one of:
- `AVAILABLE`
- `AVAILABLE_WITH_LIMITATIONS`
- `UNAVAILABLE_HARDWARE`
- `UNAVAILABLE_DEPENDENCY`
- `UNAVAILABLE_MODEL`
- `UNAVAILABLE_LICENCE`
- `UNAVAILABLE_RESOURCE`
- `NOT_IMPLEMENTED`

## 3. Safe Startup Probes vs. Inference Tests

- **Safe, Fast Startup/Periodic Probes (No model loading, `< 200 ms`):**
  - OS (`process.platform`), CPU architecture (`process.arch`), core count (`os.cpus().length`).
  - Total RAM (`os.totalmem()`), free/available memory (`os.freemem()` + macOS `vm_stat` / `sysctl vm.swapusage` or Linux `/proc/meminfo`).
  - Free disk space (`fs.statfsSync()` on `data/storage` and model cache root).
  - Binary availability: `ffmpeg -version`, configured Python executable (`--version`).
  - Python module import probe (without loading weights): `torch`, `torch.backends.mps.is_available()`, `torch.cuda.is_available()`, `PIL`, `numpy`, `cv2`, `onnxruntime`, `diffusers`.
  - Local model weight manifest check: verify expected files & SHA-256 / licence metadata on disk without allocating tensors.
- **Explicit Inference Smoke Test (Opt-in / Setup Verification Only):**
  - Actual tensor allocation on MPS/CUDA (`Conv3D` / `grid_sample` / VRAM peak check) must only run during explicit hardware-qualification or user-triggered diagnostics — never on every HTTP request.

## 4. Proposed `GET /api/capabilities` Response Contract

```json
{
  "schemaVersion": "1.0",
  "detectedAt": "2026-12-01T12:25:00Z",
  "host": {
    "os": "darwin",
    "arch": "arm64",
    "cpuCores": 8,
    "totalRamBytes": 8589934592,
    "availableRamBytes": 1800000000,
    "swapUsedBytes": 3264413696,
    "freeDiskBytes": 2254857830,
    "gpuBackend": "mps",
    "hardwareTier": "TIER_1_STANDARD"
  },
  "features": {
    "characterLibrary": { "status": "AVAILABLE", "providerId": "sqlite_local" },
    "kineticPortraiture": { "status": "AVAILABLE", "providerId": "ffmpeg_kinetic" },
    "videoExport": { "status": "AVAILABLE", "providerId": "ffmpeg_video_studio" },
    "localSdxlPortraitGen": {
      "status": "UNAVAILABLE_MODEL",
      "reason": "Missing diffusers runtime and local SDXL weights",
      "requiredTier": "TIER_2_ENHANCED"
    },
    "neuralPortraitAnimation": {
      "status": "UNAVAILABLE_HARDWARE",
      "reason": "Requires >= 16 GB unified memory or >= 8 GB CUDA VRAM; host has 8 GB",
      "requiredTier": "TIER_2_ENHANCED"
    }
  }
}
```

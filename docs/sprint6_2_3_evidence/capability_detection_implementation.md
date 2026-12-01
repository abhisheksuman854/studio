# Capability Detection Implementation (Sprint 6.2.3)

**Implementation:** `server/runtime/capability_service.ts` (`CapabilityService`, `collectHostProbeSnapshot`, `evaluateCapabilitiesFromSnapshot`)  
**Endpoint:** `GET /api/capabilities` (optional `?refresh=1` / `?refresh=true` cache bypass) in `server/app.ts`

## 1. Safe Probe Design
- Probes OS, arch, CPU cores, total RAM, macOS `vm_stat` available memory & `sysctl vm.swapusage`, `fs.statfsSync` free disk, FFmpeg version, Python runtime + lightweight module imports, MPS/CUDA availability via `torch.backends.mps.is_available()` / `torch.cuda.is_available()`, and local model presence.
- Uses short subprocess timeouts (`1.5s–2.5s`) and a bounded `30s` cache TTL (`cached: true` on cache hits, `cached: false` on fresh probes).
- Probe errors return HTTP `503` `{ error: 'CAPABILITY_PROBE_FAILED', message: 'Runtime capability probe failed.' }` without leaking stack traces or filesystem paths.

## 2. Live Observed Host Response (8 GB Apple M1)
- `characterLibrary`: `AVAILABLE`
- `vectorCharacterGeneration`: `AVAILABLE`
- `localSdxlPortraitGeneration`: `UNAVAILABLE_HARDWARE` (`>= 12 GB unified RAM or CUDA GPU` required)
- `motionGeneration`: `AVAILABLE_WITH_LIMITATIONS` (2D kinematic `grid_sample` only)
- `kineticPortraiture`: `AVAILABLE`
- `facialAnimation`: `AVAILABLE_WITH_LIMITATIONS` (experimental 2D `grid_sample` only; natural blink failed visual gate)
- `neuralPortraitAnimation`: `UNAVAILABLE_HARDWARE` (`>= 16 GB unified memory or >= 8 GB CUDA VRAM` required)
- `videoComposition` / `videoExport`: `AVAILABLE`

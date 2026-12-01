# Resource Management Specification (Sprint 6.2.2)

## 1. Current Gap in Codebase

`server/coordinator/coordinator.ts` implements `ResourceCoordinator.acquire(...)` backed by `resource_reservations` (`LLM`, `SDXL`, `CPU_VIDEO_RENDER`, `AUDIO_PROCESSING`), used by `server/providers/llm.ts`. However:
- `motion_gen.ts` and `video_studio.ts` call `requestReservation(...)` (which does not match `acquire(...)` on `ResourceCoordinator`).
- `character_gen.ts`, `kinetic_portraiture.ts`, and `living_character.ts` do not acquire reservations at all.

## 2. Unified Admission & Lifecycle Rules

1. **Pre-Flight Admission Gate (Before Spawning Any Worker):**
   - Check static hardware capability (`AVAILABLE` vs `UNAVAILABLE_HARDWARE` / `UNAVAILABLE_DEPENDENCY` / `UNAVAILABLE_MODEL` / `UNAVAILABLE_LICENCE`).
   - Check live dynamic headroom (`UNAVAILABLE_RESOURCE` if insufficient):
     - **Memory Margin:** Require `availableRamBytes >= job.peakRamMB * 1.25 + OS_RESERVE_MB` (reserve >= 2,048 MB for macOS/OS + UI). Reject/defer if active swap exceeds safe threshold (e.g., > 75% of swap limit as observed on the 8 GB M1 at 3.11 GB / 4.00 GB).
     - **Disk Margin:** Require `freeDiskBytes >= job.estimatedTempAndOutputMB * 2 + 2,048 MB`. On the office M1 (`2.1 GiB` free), heavy model downloads or multi-GB intermediate frame caches must be blocked before starting.
2. **Concurrency & Unified Memory Mutual Exclusion:**
   - On unified-memory Apple Silicon hosts (`<= 18 GB`), allow **at most 1** heavy ML inference reservation (`SDXL` or `NEURAL_ANIMATION` or `LLM`) at a time, and unload idle ML models before acquiring a different heavy model family.
   - `CPU_VIDEO_RENDER` (FFmpeg) may run concurrently with lightweight APIs, bounded to `max(1, floor(cpuCores / 2))` threads when memory headroom is tight.
3. **Structured Error Taxonomy (No Generic Failures):**
   - Distinguish `INSUFFICIENT_HARDWARE`, `TEMPORARY_RESOURCE_PRESSURE` (retryable after other jobs finish), `MISSING_DEPENDENCY`, `MISSING_MODEL`, `LICENCE_RESTRICTED`, and `RUNTIME_EXECUTION_FAILURE`.
4. **Cancellation, Timeouts & Cleanup:**
   - Every Python/FFmpeg child process must run via `ChildSupervisor` with heartbeat updates, hard wall-clock timeout, `SIGTERM` -> `SIGKILL` escalation, and guaranteed `finally` cleanup of `/tmp` / intermediate frame directories.

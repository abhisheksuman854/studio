# Resource Coordinator Integration (Sprint 6.2.3)

**Implementation:** `server/runtime/resource_admission.ts` (`withResourceAdmission`, `WORKLOAD_PROFILES`, `ResourceAdmissionError`)

## 1. Resolved Coordinator API Mismatch
- `server/providers/motion_gen.ts` and `server/providers/video_studio.ts` previously called non-existent `requestReservation(...)` and `releaseReservation(...)` instead of `ResourceCoordinator.acquire(...)` / `Reservation.release()`.
- Both providers, plus `server/providers/kinetic_portraiture.ts` (`composeTimeline`) and `server/providers/living_character.ts` (`renderSequence`), now route through `withResourceAdmission(...)`, which:
  1. Checks static `minTotalRamMB` (`INSUFFICIENT_HARDWARE` if below floor).
  2. Checks dynamic available memory & disk headroom when enforced (`TEMPORARY_RESOURCE_PRESSURE`).
  3. Calls `coordinator.acquire(profile.resourceType, ownerId, ...)` and maps cancellation/timeout/failures to `JOB_CANCELLED`, `JOB_TIMEOUT`, or `RESERVATION_FAILED`.
  4. Executes the workload in `try { ... } finally { await reservation.release(); }` so reservations are always released on success, failure, timeout, or cancellation.
- `server/providers/llm.ts` existing `coordinator.acquire('LLM', ...)` integration is preserved untouched.

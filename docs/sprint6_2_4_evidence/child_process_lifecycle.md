# Child-Process Lifecycle Hardening (Sprint 6.2.4)

**Implementation:** `runManagedChildProcess` in `server/runtime/resource_admission.ts`, wired across all `spawn` sites in `server/providers/living_character.ts` (`detectLandmarks`, `renderPreviewFrame`, `renderSequence`, `generateLivingClip`).

## Guarantees Implemented & Tested
1. **Bounded Execution Timeout:** `15s` (`detectLandmarks`, thumbnail `ffmpeg`), `30s` (`renderPreviewFrame`), `180s` (`renderSequence`, `generateLivingClip`).
2. **Cancellation Support:** Accepts `AbortSignal` (`JOB_CANCELLED`).
3. **Graceful -> Forced Escalation:** Sends `SIGTERM` first, then `SIGKILL` after `killGraceMs` (`1500ms` default) if the child traps or ignores `SIGTERM`.
4. **Single-Settlement Guard:** `settled` boolean prevents duplicate resolve/reject across `error`, `close`, and timeout handlers.
5. **Cleanup:** `try/finally` removes temporary frame directories (`tempFramesDir`) and `withResourceAdmission` releases coordinator reservations regardless of process outcome.

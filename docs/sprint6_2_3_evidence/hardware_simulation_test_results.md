# Hardware Simulation Test Results (Sprint 6.2.3)

**Test File:** `server/test/cross_machine_runtime_sprint6_2_3.test.ts`  
**Command:** `npx tsx --test server/test/cross_machine_runtime_sprint6_2_3.test.ts ...`  
**Outcome:** **9/9 subtests passed** (0 failures, 0 skipped).

| Test Case | Simulated Profile / Contract | Result |
|---|---|---|
| Profile A | Standard Apple Silicon (8 GB, FFmpeg, no Python ML, no weights) | PASS |
| Profile B | Enhanced Apple Silicon (18 GB, MPS, Python available, weights absent) | PASS |
| Profile C | NVIDIA CUDA (Linux, CUDA available, deps & weights absent) | PASS |
| Profile D | CPU-only system (8 GB RAM, no MPS/CUDA, FFmpeg available) | PASS |
| Profile E | Resource-constrained (200 MB avail RAM, 300 MB free disk, active heavy job) | PASS |
| Contracts | FFmpeg unavailable & Licence metadata missing (`UNAVAILABLE_DEPENDENCY`, `UNAVAILABLE_LICENCE`) | PASS |
| Python Resolver | Missing executable (`UNAVAILABLE`) & `redactHomePath` (`~` redaction) | PASS |
| HTTP `/api/capabilities` | 200 JSON, `cached: false -> true`, `?refresh=1` bypass, 503 redaction on probe failure | PASS |
| Resource Admission | `INSUFFICIENT_HARDWARE`, `TEMPORARY_RESOURCE_PRESSURE`, `finally` release on error, `JOB_CANCELLED` | PASS |

# Auravo Studio — Adaptive Studio Architecture (Sprint 7.0 / 7.0.1)

> **Status:** **FOUNDATION IMPLEMENTED.** Capability-driven profile selection, independent 8-operation readiness planning, and the `auravo.project.package/v1` portability contract are implemented and verified. Cross-device remote worker execution remains future work.

## 1. Execution Profiles (Capability-Driven)

| Profile | Capability Criteria | Enabled Capabilities |
| :--- | :--- | :--- |
| **Essential** | Baseline host (no AI/media deps required) | Story/script/character/scene/shot/subtitle editing; save/export gated on writable storage (`>= 50 MB` free) |
| **Lightweight** | `Essential` + Ollama (with installed model) OR Piper TTS + `>= 1 GB` free disk | Essential + available lightweight narration script or offline Piper voice synthesis |
| **Balanced** | Verified ComfyUI/SDXL (`AVAILABLE`) + `>= 1 GB` free disk + Ollama/Piper/FFmpeg | Lightweight + local SDXL portrait generation & full video export (`ResourceCoordinator` exclusive lock) |
| **Advanced** | Verified SDXL + Ollama + Piper + Video Export + `>= 1 GB` free disk + healthy memory headroom | All local creative workflows verified and ready simultaneously (serialized by `ResourceCoordinator`) |

## 2. Planned Capabilities

1. **Capability Detection & Adaptive Planning:** Extend `CapabilityService` (`server/runtime/capability_service.ts`) to map live host probes to the active execution profile.
2. **Lightweight Story Studio:** Local Ollama-backed story concept and beat generation serialized with `ResourceCoordinator`.
3. **Scene & Storyboard Planning:** Structured scene definitions linking characters, dialogue, timing, and visual prompts prior to rendering.
4. **Deferred Image & Video Generation:** Allow projects authored on an 8 GB machine (`Lightweight`) to queue generation intents for execution later on an 18 GB+ machine (`Balanced`) using portable project bundles.
5. **Optional Local-Network Rendering (Future):** Authenticated, opt-in LAN worker handoff between trusted user machines (no public exposure, `$0` cost).

## Portable Project Security Assumptions & Limitations (Sprint 7.4.2)

- **Trust Boundary & Ownership:** Imported `.auravo-pkg.json` / `.auravo-pkg.json.gz` packages are untrusted inputs. `ownerId`, `tenantId`, `role`, and source numeric database IDs in packages are always ignored and rebound to the authenticated destination user.
- **Archive & Asset Integrity:** `auravo.project.package/v2` enforces path-traversal/absolute-path/null-byte rejection, symlink & `realpath` containment within `storageRoot`, duplicate `logicalId`/`packagePath` manifest rejection, MIME + magic-byte signature verification (including rejecting `<script>`/`javascript:`/`on*=` handlers in SVG), SHA-256 + byte-size verification, single-asset (`12 MB`), asset-count (`32`), compressed (`25 MB`), uncompressed (`40 MB`), and decompression-ratio (`20x`) caps, plus staging cleanup and rollback of moved files on DB failure.
- **Cross-Device Revision & Conflict Semantics:** Conflict detection tracks `lastImportedSourceRevision`, `lastImportedBaseLocalRevision`, and `lastImportedSourcePackageId` per project. Local edits on the destination (`revision > lastImportedBaseLocalRevision`) always raise `CONFLICT_LOCAL_EDITS` even when the incoming `exportRevision` is higher; `update_existing` requires explicit `confirmOverwrite: true` to overwrite local edits or older incoming revisions.
- **Remaining Limitations:**
  - `auravo.project.package/v1` (legacy logical-reference-only format) does not carry SHA-256 asset checksums or `portableProjectId` revision tracking and always imports as a new project.
  - Character assignments (`scenes[].characterIds`) are unlinked on cross-device import (`unlinkedCharacterRefs` with `REQUIRES_LOCAL_RESOLUTION`) and are never auto-bound by display name; users must resolve/re-link characters locally.
  - Physical cross-device transfer and live ComfyUI/SDXL resumption on the 18 GB Home M3 Pro remain separate from these Office-Mac automated hardening tests.

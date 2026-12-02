# Auravo Studio — Security & Isolation Boundaries

## 1. Authentication & Tenant Ownership

- **Session Auth:** `server/app.ts` uses HTTP-only `SameSite=Lax` `sid` cookies backed by SHA-256 hashed tokens in `sessions`. Mutations require `application/json`.
- **Server-Side Ownership:** Every character, brand, project, animation, video, and ComfyUI job route derives `ownerId` from `uid(req)` and filters/verifies ownership in SQLite. Cross-tenant reads/writes/cancels return `404` or `403`.
- **Media Asset Isolation:** `handleSecureMediaAsset` (`/api/media/:folder/:filename`) requires authentication, blocks path traversal (`..`, non-alphanumeric segments), verifies resolved path stays within `data/storage/`, and checks `characters`, `character_animations`, `character_videos`, and `comfyui_jobs.outputFilename` to block cross-tenant access (`403`).

## 2. ComfyUI Loopback & Workflow Controls

- **Loopback-Only Transport:** `validateLoopbackComfyUIUrl` (`server/providers/comfyui_adapter.ts`) accepts only `http:`/`https:` targeting `127.0.0.1`, `localhost`, `::1`, or `[::1]`.
- **Workflow Allowlisting:** `buildApprovedWorkflow` (`server/providers/comfyui_workflows.ts`) rejects `rawWorkflowJson` and unknown `templateId`s, enforces `ALLOWED_COMFYUI_NODE_TYPES` (no third-party custom nodes or InsightFace), validates `NODE_OUTPUT_SLOT_COUNTS` and `CLIPTextEncode` string inputs, and pins `APPROVED_CHECKPOINT_FILENAMES` / `APPROVED_VAE_FILENAMES`.
- **Path-Traversal Prevention:** `assertSafeWorkflowFilename` and `assertSafeAssetSegment` reject `..`, `/`, `\`, `\0`, leading `.`, and URLs.

## 3. Output Image Validation & Known Limitations

- `validateOutputImageBuffer` enforces `64 B .. 50 MB`, structural PNG (`IHDR` + `IDAT` + `IEND`), JPEG (`SOI` + `SOFn` + `EOI`), and WebP (`RIFF`/`WEBP`/`VP8*`) parsing, dimension limits (`<= 4096`), pixel-count limits (`<= 16,777,216`), and extension consistency.
- **Limitation:** Structural header/chunk parsing in TypeScript prevents malformed/oversized inputs and decompression-bomb metadata, **but is not equivalent to a sandboxed full-pixel image decoder**.

## 4. Job Cancellation & Durable Recovery

- `ComfyUIImageJobService` persists jobs in `comfyui_jobs` (`016_comfyui_jobs.sql`), transitions interrupted jobs to `FAILED (INTERRUPTED_BY_RESTART)` on startup without auto-resubmission, enforces `(ownerId, generationRequestId)` idempotency, and verifies `/queue` removal after `/interrupt` (`{ prompt_id }`) or `/queue` `{ delete }` before reporting worker interruption confirmed.

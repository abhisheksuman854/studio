# Auravo Studio — Sprint 6.5.1 Final Acceptance Report
## ComfyUI Core: Isolated Local Worker Proof of Capability

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.5.1`  
**Result Classification:** **`ACCEPTED`**  
**Final Decision Recommendation:** **`CONDITIONAL GO`**  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD (Unchanged):** `main` @ `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666`  
**Target Machine:** Home MacBook Pro (`Mac15,6`) — Apple M3 Pro, 18 GB Unified Memory  
**Audit & Verification Date:** `2026-12-01`  
**Monetary Expenditure Incurred:** `₹0 / $0.00`

---

## 1. Repository Baseline Preservation (`AC-01`, `AC-15`)

- **Initial & Final HEAD:** `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666` on `main`.
- **Zero Auravo Application Code or Database Modifications:** No files in `server/`, `web/`, `scripts/`, `package.json`, or `data/studio.db` were created or altered during Sprint 6.5.1. All Sprint 6.4.1, 6.4.2, and 6.5.0 changes and untracked evidence/test files remain completely intact.
- **SQLite Integrity:** `sqlite3 data/studio.db "PRAGMA integrity_check; PRAGMA foreign_key_check;"` returned `ok` with `0` foreign-key violations.
- **Auravo Managed Python Venv (`AC-03`):** `~/.local/share/auravo/venvs/phase2a` (`Python 3.13.14`, `torch 2.15.0`, `diffusers 0.43.0`, `transformers 5.23.0`) remained completely unmodified.

---

## 2. Home M3 Pro Hardware & Resource Preflight (`AC-02`, `AC-16`)

| Metric | Live Measured Value (`2026-12-01`) |
| :--- | :--- |
| **Hardware Model / CPU** | `Mac15,6`, Apple M3 Pro (`arm64`), 11 physical cores |
| **OS Build** | `macOS 26.0` (`BuildVersion 25A354`) |
| **Unified Physical Memory** | `19,327,352,832` bytes (`18 GB`) |
| **Memory Pressure & Swap (Preflight)** | `86%` memory free percentage; `vm.swapusage: total = 3072.00M, used = 1720.50M, free = 1351.50M` |
| **Available Disk Before Install** | `/dev/disk3s5`: `145,084,476` 1K-blocks (`~138.36 GiB` / `~148.57 GB` free) |
| **Existing Auravo Tooling** | `node v22.22.0`, `ffmpeg 7.1.1`, `ollama` on `127.0.0.1:11434`, Node server on `:4000`, Vite on `[::1]:5173` |
| **ComfyUI Pre-Existing Install / Port 8188** | None (`NO_EXISTING_COMFYUI`), port `8188` free |

---

## 3. Isolated ComfyUI Core Installation & Dependencies (`AC-04`, `AC-05`, `AC-06`, `AC-07`, `AC-16`)

- **Upstream Repository:** `https://github.com/Comfy-Org/ComfyUI`
- **Pinned Commit SHA:** `2d06125c9fa2706ce468ec85c30485fec8b9a691` (`ComfyUI v0.47.0`)
- **Upstream Core Licence:** **`GNU GENERAL PUBLIC LICENSE Version 3` (`GPL-3.0`)**
- **Install Location (Outside Repo):**
  - Source clone (`git clone --depth 1`): `~/.local/share/auravo/workers/comfyui/ComfyUI` (`64 MB`)
  - Isolated Virtual Environment (`/Users/abhisheksuman/.local/bin/python3.12` -> `Python 3.12.13`): `~/.local/share/auravo/workers/comfyui/venv` (`2.0 GB`)
- **Total Additional Disk Used:** **`2,181,984 KB` (`2.1 GB` / `2.08 GiB`)**, well within the **5 GB** ceiling (`pip install --no-cache-dir` used so no persistent wheel cache bloat remains).
- **Verified Packages & Licences (`requirements.txt`):**
  - PyTorch stack: `torch-2.15.0` (MPS available: `True`), `torchvision-0.29.2`, `torchsde-0.2.6`, `numpy-2.5.5`, `scipy-1.18.1`, `einops-0.8.2`, `safetensors-0.8.0`, `transformers-5.24.1`, `tokenizers-0.23.3`, `sentencepiece-0.2.3`, `kornia-0.9.2` (`Apache-2.0`), `spandrel-0.4.2` (`MIT`), `av-19.0.2`, `Pillow-13.0.0`, `blake3-1.0.11`.
  - Comfy packages: `comfyui-frontend-package-1.59.15` (`GPL-3.0`), `comfyui-workflow-templates-0.11.123` (`MIT`), `comfyui-embedded-docs-0.5.18` (`GPL-3.0`), `comfy-aimdo-0.6.0` (`GPL-3.0`), `comfy-kitchen-0.2.42` (`Apache-2.0`), `comfy-angle-0.1.1` (`BSD-3-Clause`).
  - Web/DB/Runtime utilities: `aiohttp-3.14.5`, `yarl-1.25.1`, `pydantic-2.14.4`, `pydantic-settings-2.16.3`, `SQLAlchemy-2.1.9`, `alembic-1.20.1`, `simpleeval-1.0.8` (`MIT`), `psutil-7.2.2`, `requests-2.34.2`, `PyYAML-6.0.4`, `PyOpenGL-3.1.10`.
  - Zero paid dependencies or external commercial service requirements identified.
- **Custom Nodes & Model Cleanliness:**
  - `ComfyUI/custom_nodes/`: contains **only** built-in `example_node.py.example` and `websocket_image_save.py`. **Zero `ComfyUI-Manager`** and zero third-party custom nodes installed.
  - `ComfyUI/models/`: contains **only** placeholder text files and built-in architecture YAML configs (`0` checkpoints/models downloaded).

---

## 4. Verified Startup Command, Security Flags & Network Exposure (`AC-08`, `AC-09`, `AC-10`)

### Exact Verified Hardened Startup Command
```bash
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_XET=1 COMFYUI_DISABLE_PRODUCT_TIPS=1 \
~/.local/share/auravo/workers/comfyui/venv/bin/python \
  ~/.local/share/auravo/workers/comfyui/ComfyUI/main.py \
  --listen 127.0.0.1 \
  --port 8188 \
  --disable-auto-launch \
  --offline \
  --disable-partner-nodes \
  --disable-all-custom-nodes \
  --disable-assets \
  --disable-product-tips \
  --disable-metadata
```
*(Verified directly against `comfy/cli_args.py` in `2d06125c9fa2706ce468ec85c30485fec8b9a691`, where `--disable-api-nodes` is now a deprecated alias for `--offline`, and `--offline` automatically enforces both `--disable-partner-nodes` and strict offline Content-Security-Policy headers.)*

### Network & Security Checks Observed
- **Loopback Socket (`lsof -nP -iTCP:8188 -sTCP:LISTEN`):** `TCP 127.0.0.1:8188 (LISTEN)` ONLY (`0.0.0.0` / `*:8188` absent; zero LAN exposure).
- **CSP Offline Header (`GET http://127.0.0.1:8188/`):** HTTP `200` with `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:; frame-src 'self'; object-src 'self';`.
- **Partner Cloud API Nodes Disabled (`GET /object_info`):** Total core nodes `703`; **zero** cloud/partner nodes from `comfy_api_nodes/` (`nodes_openai`, `nodes_gemini`, `nodes_bfl`, `nodes_bytedance`, `nodes_elevenlabs`, `nodes_kling`, `ComfyCloudMiniMaxH3ImageToVideoNode`, etc.) loaded. *(Note: local open-weights graph nodes such as `MiniMaxH3ImageToVideo` live in `comfy_extras/` rather than `comfy_api_nodes/` and cannot run without explicit local weights.)*
- **ComfyUI-Manager Disabled (`GET /v2/manager/queue/status`):** HTTP `404`.
- **Network / Filesystem Boundary Limitation (`AC-18`):** ComfyUI is an ordinary user-space macOS Python daemon running as `abhisheksuman` without OS-level container/VM sandboxing. Process separation alone does **not** restrict host filesystem visibility under the same UID (`~/.ssh`, git credentials, `data/studio.db`). Any future integration must isolate `--base-directory` / `--input-directory` / `--output-directory` to dedicated worker directories and permit only repo-owned SHA-256-verified workflow JSON templates.

---

## 5. API, WebSocket & Lifecycle Verification Results (`AC-11`, `AC-12`, `AC-13`, `AC-14`)

All tests executed programmatically against the isolated daemon cleanly without model inference:

1. **Startup Failure Handling:** Invoking `main.py --base-directory /nonexistent_dir_651` exited cleanly with `code: 1` (`OSError: Read-only file system: '/nonexistent_dir_651'`).
2. **Hardened Startup Readiness:** Reached ready state on `http://127.0.0.1:8188/system_stats` in **`4,033 ms`** (PID `18169`, `mps` device initialized with `vram_total: 19,327,352,832` bytes).
3. **Port Collision Handling:** Launching a second ComfyUI instance targeting `127.0.0.1:8188` exited cleanly with `code: 1` (`[ERROR] Port 8188 is already in use on address 127.0.0.1. Please close the other application or use a different port with --port.`) without disrupting PID `18169`.
4. **REST Endpoints Verified:**
   - `GET /` -> HTTP `200` (with `--offline` CSP header)
   - `GET /system_stats` -> HTTP `200` (`comfyui_version: "0.47.0"`, `python_version: "3.12.13"`, `pytorch_version: "2.15.0"`, `mps`, exact hardened `argv`)
   - `GET /queue` -> HTTP `200` (`{"queue_running":[],"queue_pending":[]}`)
   - `GET /history` -> HTTP `200` (`{}`)
   - `POST /interrupt` -> HTTP `200`
5. **WebSocket Connect & Disconnect:** `ws://127.0.0.1:8188/ws?clientId=auravo-poc-651` connected and immediately received `{"type":"status","data":{"status":{"exec_info":{"queue_remaining":0}},"sid":"auravo-poc-651"}}`, then disconnected cleanly.
6. **Deliberately Invalid / Incomplete Workflows Rejected Safely (`POST /prompt`):**
   - Non-existent node `{ "1": { "class_type": "NonExistentNodeXYZ", "inputs": {} } }` -> **HTTP `400`** (`error.type: "missing_node_type"`, `"Node 'NonExistentNodeXYZ' not found"`).
   - Empty workflow `{ "prompt": {} }` -> **HTTP `400`** (`error.type: "prompt_no_outputs"`, `"Prompt has no outputs"`).
   - Subsequent `GET /queue` confirmed **`queue_running: []`, `queue_pending: []`** (`0` leaked jobs).
7. **Graceful Shutdown (`SIGTERM`):** Sending `SIGTERM` terminated PID `18169` in **`9 ms`** (`sig: "SIGTERM"`), freeing port `8188` immediately (`lsof`: none).
8. **Forced Shutdown (`SIGKILL`):** Launched isolated instance on `127.0.0.1:8189`, verified readiness, sent `SIGKILL`, confirmed termination via OS `close` event in **`9 ms`**, and verified port `8189` closed.
9. **Post-Shutdown Cleanliness:** `pgrep -f "workers/comfyui"` returned zero orphan processes and `lsof -nP -iTCP:8188 -sTCP:LISTEN` returned zero open listeners.

---

## 6. Proposed Auravo Integration Boundary Contract (`AC-18`)

No Auravo code was edited. Before any future integration sprint begins, the TypeScript worker contract inside Auravo must enforce:

1. **Worker Startup & Readiness:** Spawn isolated `~/.local/share/auravo/workers/comfyui/venv/bin/python` with exact hardened flags (`--listen 127.0.0.1 --port <port> --offline --disable-partner-nodes --disable-all-custom-nodes --whitelist-custom-nodes <curated_only> --disable-auto-launch --disable-assets --disable-product-tips --disable-metadata --base-directory ~/.local/share/auravo/workers/comfyui/runtime`) managed via `runManagedChildProcess()`. Poll `GET /system_stats` until HTTP `200` with explicit timeout and collision error handling.
2. **Loopback Endpoint Validation:** Enforce a strict `validateComfyUiEndpoint()` check (mirroring `validateOllamaEndpoint()` in `server/providers/llm.ts`): `http:` only, loopback hosts only (`127.0.0.1`, `localhost`, `[::1]`), zero credentials, configurable allowed local port.
3. **Workflow Template Identification & SHA-256 Verification:** Store approved workflow graphs strictly as repo-owned API-format JSON files (`server/workflows/*.api.json`) registered in a signed/checksummed manifest (`templateId`, `sha256`, `requiredModels`, `minTotalRamMB`). **Never accept arbitrary workflow JSON from frontend/browser requests.**
4. **Typed Workflow Parameters:** Inject inputs only through a typed Zod schema per `templateId` (`prompt`, `negativePrompt`, `seed`, `steps`, `width`, `height`, validated local `inputImage` filename), rejecting unknown keys or unmapped node IDs pre-submission.
5. **Job Submission & Correlation IDs:** Generate a per-job UUID `clientId`, open `/ws?clientId=<uuid>` *before* `POST /prompt`, record returned `prompt_id` linked to Auravo `jobId`, and handle `400` `node_errors` synchronously without hanging reservations.
6. **WebSocket Progress Handling:** Stream `execution_start`, `progress` (`value`/`max`), `executed`, `execution_error`, and `execution_interrupted` events to Auravo's job status tracker with bounded heartbeat timeouts.
7. **Cancellation & Termination Confirmation:** On job timeout or user cancellation: (a) call `POST /interrupt`, (b) wait for WebSocket `execution_interrupted` + `/queue` drain or terminate worker process via `SIGTERM -> SIGKILL` (`runManagedChildProcess()` close confirmation). **Never treat HTTP `/interrupt` 200 alone as proof of stopped GPU execution or safe lock release.**
8. **Output Collection & Path Validation:** Read completed filenames strictly from `/history/{prompt_id}`, reject any filename containing `..`, `/`, or unexpected extensions, fetch bytes via `/view`, verify image/video headers + non-zero size, and unlink ComfyUI temp outputs cleanly.
9. **Tenant-Scoped Asset Copying:** Copy validated output bytes into Auravo's tenant-scoped `data/storage/{images,videos}/`, compute canonical `SHA-256` + file size, and persist metadata into `data/studio.db` under strict `(ownerId, brandId)` checks.
10. **ResourceCoordinator Ownership:** Add `COMFYUI_WORKFLOW` as a mutually exclusive `ResourceType` in `server/coordinator/policy.ts`. Before starting ComfyUI work on 18 GB unified memory, ensure Ollama is unloaded (`keep_alive: 0`), acquire the reservation, verify live `availableRamBytes` headroom (`withResourceAdmission`), and release only after confirmed completion/termination.
11. **Recovery After Worker Crash:** Persist active worker PID + port + `prompt_id` in `resource_reservations` metadata; on server restart (`ChildProcessSupervisor`), fail closed (`RECOVERY_REQUIRED`) if worker PID liveness is uncertain or confirm dead PID before reclaiming lock.
12. **Worker Shutdown & Restart:** Provide explicit graceful shutdown (`SIGTERM` -> wait exit -> `SIGKILL` escalation) and idle model memory purge (`POST /free`) when switching between ComfyUI, Ollama, and FFmpeg exports.
13. **Model & Dependency Provenance:** Every model file and optional custom node must appear in `server/manifests/approved_models.json` with verified SHA-256, `commercialCleared: true`, and zero `InsightFace` / `BFM` / paid API dependencies before capability gates allow runtime execution.

---

## 7. Acceptance Criteria Evaluation (`AC-01` – `AC-18`)

| ID | Criterion | Result | Evidence |
|---|---|---|---|
| `AC-01` | Repository baseline & existing changes preserved | **PASS** | `main` @ `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666`; Sprint 6.4.1/6.4.2/6.5.0 files intact |
| `AC-02` | Home M3 Pro hardware verified | **PASS** | `Mac15,6`, Apple M3 Pro, 18 GB RAM, macOS 26.0, ~138 GiB free preflight |
| `AC-03` | Existing Auravo Python environment untouched | **PASS** | `~/.local/share/auravo/venvs/phase2a` verified untouched (`3.13.14`, `torch 2.15.0`) |
| `AC-04` | ComfyUI installed separately | **PASS** | `~/.local/share/auravo/workers/comfyui/` (`ComfyUI` + isolated `Python 3.12.13` venv) |
| `AC-05` | Upstream commit & GPL-3.0 licence recorded | **PASS** | `2d06125c9fa2706ce468ec85c30485fec8b9a691` (`v0.47.0`), `GPL-3.0` |
| `AC-06` | No third-party custom nodes or Manager installed | **PASS** | Built-in examples only; `/v2/manager/queue/status` returned HTTP `404` |
| `AC-07` | No model checkpoint downloaded | **PASS** | `models/` has only empty placeholders and YAML configs (`0` weights) |
| `AC-08` | No paid service, API or cloud inference used | **PASS** | `comfy_api_nodes` disabled; `0` paid deps; `$0.00` spent |
| `AC-09` | Service binds only to loopback | **PASS** | `lsof`: `TCP 127.0.0.1:8188 (LISTEN)` exclusively |
| `AC-10` | Offline & API-node restrictions verified | **PASS** | `--offline` CSP header enforced; `--disable-partner-nodes` + `--disable-all-custom-nodes` active |
| `AC-11` | API & WebSocket checks completed | **PASS** | `/`, `/system_stats`, `/queue`, `/history`, `/object_info`, `/interrupt`, `/ws` verified |
| `AC-12` | Invalid workflow rejected safely | **PASS** | Non-existent node & empty prompt returned HTTP `400`, queue remained empty |
| `AC-13` | Shutdown & actual process exit verified | **PASS** | `SIGTERM` (`9 ms`) and `SIGKILL` (`9 ms`) close events verified |
| `AC-14` | No orphan processes or open port after shutdown | **PASS** | `pgrep`: zero processes; `lsof` `:8188` / `:8189`: zero listeners |
| `AC-15` | No Auravo application source or DB modified | **PASS** | Zero code/DB modifications; `PRAGMA integrity_check` = `ok` |
| `AC-16` | Disk usage within 5 GB budget | **PASS** | Total footprint `2.1 GB` (`2,181,984 KB`) |
| `AC-17` | Zero monetary cost | **PASS** | `₹0 / $0.00` |
| `AC-18` | Integration boundary & security limits documented | **PASS** | Complete 13-point contract + same-UID boundary caveats recorded |

---

## 8. Final Decision

**Decision:** **`CONDITIONAL GO`**  
**Acceptance Classification:** **`ACCEPTED`**

ComfyUI `0.47.0` (`2d06125c9fa2706ce468ec85c30485fec8b9a691`) runs cleanly and safely as a strictly loopback, offline-hardened headless worker (`2.1 GB`, `₹0 / $0.00`, PyTorch `2.15.0` MPS verified, clean startup/collision/rejection/`SIGTERM`/`SIGKILL` termination), subject to:
1. Enforcing isolated `--base-directory` / SHA-256-locked template directories (mitigating same-UID host file exposure).
2. Maintaining strict `GPL-3.0` sidecar process boundaries (developer/local sidecar only unless full GPL distribution terms are met).
3. Pairing ComfyUI with explicitly cleared `Apache-2.0` models (`FLUX.1 [schnell] Q4`, OpenCLIP `IP-Adapter-Plus-Face`, etc.) behind Auravo's `ResourceCoordinator` before any model inference sprint is authorized.

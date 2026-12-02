# Auravo Studio — Home MacBook Pro M3 Pro (18 GB) Handoff Checklist

**Prepared on:** Office MacBook Air (M1, 8 GB) — Zero model downloads, zero ComfyUI install, zero inference executed.  
**Target Machine:** Home MacBook Pro M3 Pro (18 GB unified memory, macOS Apple Silicon MPS).

---

## 1. ComfyUI Worker Version & Isolated Installation
- **Upstream Repository:** `Comfy-Org/ComfyUI` (GPL-3.0)
- **Minimum Pinned Version:** `>= 0.3.0` (tested contract target: `0.3.10+`, which supports `POST /interrupt` scoped by `{"prompt_id": "..."}`).
- **Isolated Developer-Side Path:** `~/.local/share/auravo/workers/comfyui/`
- **Third-Party Custom Nodes:** **None** (zero custom nodes; do not install `ComfyUI-Manager`, `ComfyUI-GGUF`, or InsightFace nodes).

## 2. Python Environment Requirements
- Dedicated virtualenv inside `~/.local/share/auravo/workers/comfyui/.venv` (Python `3.11` or `3.12`).
- PyTorch with Apple Silicon MPS enabled:
  ```bash
  python -c "import torch; print(torch.__version__, torch.backends.mps.is_available())"
  # Expected: True
  ```
- Install only ComfyUI's standard `requirements.txt` (no InsightFace, no `onnxruntime` face-ID packs).

## 3. Approved Model Filenames, Sources, Licences & SHA-256 Verification
Download **only** the approved weights below into ComfyUI's model directories, and compute `shasum -a 256 <file>` against upstream Hugging Face file metadata **before** running inference (the Sprint 6.5.2 report does not replace local SHA-256 verification):

| Component | Approved Filename | Authoritative Upstream Repo | Licence | ComfyUI Subdir |
| :--- | :--- | :--- | :--- | :--- |
| **Base Checkpoint** | `sd_xl_base_1.0.safetensors` | `stabilityai/stable-diffusion-xl-base-1.0` | `CreativeML Open RAIL++-M` | `models/checkpoints/` |
| **Lightning (Optional)** | `sdxl_lightning_4step.safetensors` | `ByteDance/SDXL-Lightning` | `CreativeML Open RAIL++-M` | `models/checkpoints/` |
| **FP16-Safe VAE** | `sdxl_vae_fp16_fix.safetensors` | `madebyollin/sdxl-vae-fp16-fix` | `MIT` | `models/vae/` |
| **IP-Adapter (Optional)** | `ip-adapter-plus-face_sdxl_vit-h.safetensors` | `h94/IP-Adapter` | `Apache-2.0` | `models/ipadapter/` |
| **CLIP Vision (Optional)** | `CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors` | `laion/CLIP-ViT-H-14-laion2B-s32B-b79K` | `MIT` | `models/clip_vision/` |

**Explicitly Excluded:** `InsightFace` (`buffalo_l`, `antelopev2`), `IP-Adapter-FaceID`, `InstantID`, `PuLID`, `PhotoMaker`, `FLUX.1-dev`, `SDXL-Turbo`.

## 4. Approved Workflow Template IDs & Fingerprinting
- `sdxl_portrait_v1` (`v1.0.0`) — SDXL Base 1.0 + `sdxl_vae_fp16_fix.safetensors`
- `sdxl_lightning_portrait_v1` (`v1.0.0`) — 4-step distilled SDXL-Lightning + `sdxl_vae_fp16_fix.safetensors`
- `sdxl_ipadapter_plus_face_v1` (`v1.0.0`) — SDXL Base 1.0 + `IP-Adapter-Plus-Face ViT-H` (zero InsightFace)
- Each job records a deterministic canonical JSON `workflowSha256` in SQLite (`comfyui_jobs.workflowSha256`).

## 5. Worker Startup & Shutdown Commands (Loopback-Only)
- **Start ComfyUI (loopback `127.0.0.1:8188` only — never `--listen 0.0.0.0`):**
  ```bash
  cd ~/.local/share/auravo/workers/comfyui
  source .venv/bin/activate
  python main.py --listen 127.0.0.1 --port 8188
  ```
- **Stop ComfyUI:** `Ctrl+C` (SIGINT) in worker terminal, or `kill -TERM <pid>`.

## 6. Auravo Health Check, Exclusivity & Job Execution Procedure
1. Ensure Ollama (`LLM`) is either idle/unloaded or managed by Auravo's `ResourceCoordinator` (`SDXL` acquisition drains/excludes `LLM` automatically).
2. Start Auravo server (`AURAVO_COMFYUI_URL=http://127.0.0.1:8188 npm start`).
3. Verify health: `GET /api/characters/comfyui/health` -> `200 OK`, `healthy: true`, `comfyuiVersion >= 0.3.0`, `mps` device listed.
4. In Character Studio, click **Generate via ComfyUI** (or `POST /api/characters/comfyui/jobs` with `templateId: "sdxl_portrait_v1"`).
5. Confirm `ResourceCoordinator` blocks any concurrent `/api/rag` / Ollama `LLM` inference while `SDXL` reservation is active.

## 7. Expected Output Location & Validation Rules
- Outputs are fetched via ComfyUI `/view`, validated by `validateOutputImageBuffer` (size `64 B .. 50 MB`, structural PNG/JPEG/WebP decode, `<= 4096x4096`, `<= 16,777,216` pixels, extension match), and written to `./data/storage/images/comfy_<jobId>.png`.
- Served only to the owning authenticated tenant via `/api/media/images/comfy_<jobId>.png`.

## 8. Evidence Required for Home-Mac Visual & Performance Acceptance
- `shasum -a 256` output matching upstream Hugging Face LFS hashes for every downloaded `.safetensors` file.
- `GET /api/characters/comfyui/health` JSON response showing `mps` device and ComfyUI version.
- Peak memory / `vm_stat` swap telemetry during `1024x1024` generation on 18 GB M3 Pro.
- End-to-end latency and generated PNG inspection for `sdxl_portrait_v1` (and `sdxl_ipadapter_plus_face_v1` if identity conditioning is evaluated).

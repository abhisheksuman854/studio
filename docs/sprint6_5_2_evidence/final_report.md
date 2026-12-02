# Auravo Studio — Sprint 6.5.2 Final Audit Report
## Photorealistic Model Selection, Licensing & Hardware Feasibility Audit

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.5.2`  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch:** `main`  
**Verified Live HEAD:** `26d9ee0870a6e390a861e9bd11c6163879926185` *(Note: prompt expected `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666`; live HEAD was preserved untouched.)*  
**Monetary Cost:** ₹0 / $0.00  
**Mode:** Strict Read-Only Audit (Zero Downloads, Zero Inference, Zero Code/DB/Env Changes)

---

## 1. Executive Decision

**Verdict: `PARTIALLY_ACCEPTED`**

1. **Base Photorealistic Generation (Cleared with Caveats):**
   - **`stabilityai/stable-diffusion-xl-base-1.0`** (`CreativeML Open RAIL++-M`) + **`madebyollin/sdxl-vae-fp16-fix`** (`MIT`) + optional **`ByteDance/SDXL-Lightning`** (`CreativeML Open RAIL++-M`) is commercially usable at ₹0 / $0.00 (subject to Open RAIL++-M acceptable-use terms) and fits within an **18 GB MacBook Pro M3 Pro** unified memory budget (~10–13 GB weights, ~12–15 GB peak) when serialized against Ollama via `ResourceCoordinator`.
   - **`black-forest-labs/FLUX.1-schnell`** (`Apache-2.0`) with quantized **`city96/FLUX.1-schnell-gguf`** (`Q4_K_S`, ~6.78 GB, `Apache-2.0`) + **`t5xxl_fp8`** (~4.9 GB, `Apache-2.0`) + **`CLIP-L`** (`MIT`) + **`ae.safetensors`** (`Apache-2.0`) is also permissively licensed (`Apache-2.0` / `MIT`), but requires ~12–14 GB unified memory (tight on 18 GB, high swap risk if other apps/Ollama are resident) and requires the `ComfyUI-GGUF` custom node if run via ComfyUI.
2. **Identity-Consistent Human Portraits (Legal Blocker on InsightFace Adapters):**
   - **All** mainstream InsightFace-backed identity adapters—**`IP-Adapter-FaceID`**, **`InstantID`**, **`PuLID`**, and **`PhotoMaker` / `PhotoMaker-V2`**—depend at inference time on InsightFace pretrained face-recognition/detection packs (`buffalo_l` or `antelopev2`), which are restricted to **non-commercial research use only** without a paid commercial InsightFace licence.
   - The only commercially cleared zero-cost face-conditioning adapter identified is **`h94/IP-Adapter` (`ip-adapter-plus-face_sdxl_vit-h`)** (`Apache-2.0`) paired with **`laion/CLIP-ViT-H-14-laion2B-s32B-b79K`** (`MIT`), **provided** face cropping is performed with a permissively licensed detector (e.g. OpenCV YuNet/Haar or MediaPipe) rather than InsightFace. Its identity-consistency fidelity and 18 GB M3 Pro MPS latency remain unbenchmarked until the next-stage validation sprint on the target M3 Pro machine.

---

## 2. Live Environment & Baseline Observations

- **Git State (Pre- and Post-Audit):**
  - Branch: `main`
  - `HEAD`: `26d9ee0870a6e390a861e9bd11c6163879926185`
  - `git status --short`: clean (only this new evidence report added under `docs/sprint6_5_2_evidence/final_report.md`).
- **Live Audit Host Hardware (Observed):**
  - Model: `MacBook Air` (`MacBookAir10,1`), **8 GB** unified memory (`hw.memsize: 8589934592`), macOS `26.0` (`25A354`).
  - Free Disk on `/System/Volumes/Data`: **7.6 GiB** free of 228 GiB (97% used).
  - Memory Pressure: `vm.swapusage: total = 2048.00M used = 1495.56M free = 552.44M`.
  - PyTorch in default `python3`: not installed (`ModuleNotFoundError: No module named 'torch'`).
  - `~/.local/share/auravo/`: exists (`recovery/` only); `~/.local/share/auravo/workers/comfyui/`: **does not exist** (`No such file or directory`).
  - **Implication:** Hardware feasibility below is evaluated for the target **Home MacBook Pro M3 Pro (18 GB unified memory)**; the current 8 GB MacBook Air (`7.6 GiB` free disk) cannot download or run any of these models.

---

## 3. Candidate Comparison Table (Primary-Source Verified)

| Candidate | Base Licence | Encoders / VAE Licences | Quantized / Target Size | 18 GB M3 Pro MPS Fit | Commercial Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`SDXL Base 1.0`** (`stabilityai/stable-diffusion-xl-base-1.0`) | `CreativeML Open RAIL++-M` | `CLIP-ViT-L-14` (`MIT`), `OpenCLIP-ViT-bigG` (`MIT`), `madebyollin/sdxl-vae-fp16-fix` (`MIT`) | ~6.94 GB (`sd_xl_base_1.0.safetensors`) + encoders (~10–13 GB total) | **Fits** (~12–15 GB peak; must serialize with Ollama) | **Cleared** (with Open RAIL++-M use-case restrictions) |
| **`SDXL-Lightning`** (`ByteDance/SDXL-Lightning`) | `CreativeML Open RAIL++-M` (`openrail++`) | Inherits SDXL base encoders + `sdxl-vae-fp16-fix` (`MIT`) | ~6.94 GB (full) or LoRA/UNet variants | **Fits** (4-step distilled, faster MPS latency) | **Cleared** (with Open RAIL++-M restrictions) |
| **`FLUX.1 [schnell]`** (`black-forest-labs/FLUX.1-schnell`) | `Apache-2.0` | `T5-v1.1-XXL` / `t5xxl_fp8` (`Apache-2.0`), `CLIP-L` (`MIT`), `ae.safetensors` (`Apache-2.0`) | `Q4_K_S` GGUF ~6.78 GB + `t5xxl_fp8` ~4.9 GB (~12–14 GB total) | **Tight** (high swap risk on 18 GB; needs `ComfyUI-GGUF` if ComfyUI) | **Cleared** (`Apache-2.0` / `MIT`) |
| **`AuraFlow`** (`fal/AuraFlow`) | `Apache-2.0` | `T5` / `CLIP` | ~6.8B params (~13+ GB FP16) | **Tight / Unverified on MPS** | **Cleared** (`Apache-2.0`) |
| **`PixArt-Sigma`** (`PixArt-alpha/PixArt-Sigma`) | `CreativeML Open RAIL++-M` | `T5-XXL` (`Apache-2.0`) + SDXL VAE (`MIT`) | ~0.6B DiT + T5-XXL (~10+ GB with T5 FP16) | **Fits with quantized T5** (weaker photorealism than FLUX/SDXL) | **Cleared** (Open RAIL++-M) |
| **`FLUX.1 [dev]`** (`black-forest-labs/FLUX.1-dev`) | `FLUX.1-dev Non-Commercial License` | Same as FLUX.1-schnell | ~23.8 GB FP16 / ~6.78 GB `Q4_K_S` | Tight | **EXCLUDED** (Non-commercial only) |
| **`SDXL-Turbo`** (`stabilityai/sdxl-turbo`) | `sai-nc-community` (Non-Commercial) | SDXL encoders | ~6.94 GB | Fits | **EXCLUDED** (Non-commercial only) |
| **`SD 3.5 Medium/Large`** (`stabilityai/stable-diffusion-3.5-*`) | `Stability AI Community License` | `CLIP-L`, `CLIP-G`, `T5-XXL` | ~2.5B / ~8B params | Medium fits; Large tight | **Conditional** (Free only < \$1M annual revenue; enterprise fee above) |

---

## 4. Official Primary Source Links

- `black-forest-labs/FLUX.1-schnell`: `https://huggingface.co/black-forest-labs/FLUX.1-schnell` (`Apache-2.0`)
- `city96/FLUX.1-schnell-gguf`: `https://huggingface.co/city96/FLUX.1-schnell-gguf` (`Apache-2.0`)
- `comfyanonymous/flux_text_encoders`: `https://huggingface.co/comfyanonymous/flux_text_encoders` (`Apache-2.0`)
- `google/t5-v1_1-xxl`: `https://huggingface.co/google/t5-v1_1-xxl` (`Apache-2.0`)
- `openai/clip-vit-large-patch14`: `https://huggingface.co/openai/clip-vit-large-patch14` (`MIT`)
- `stabilityai/stable-diffusion-xl-base-1.0`: `https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0` (`LICENSE.md`: `CreativeML Open RAIL++-M`)
- `madebyollin/sdxl-vae-fp16-fix`: `https://huggingface.co/madebyollin/sdxl-vae-fp16-fix` (`MIT`)
- `ByteDance/SDXL-Lightning`: `https://huggingface.co/ByteDance/SDXL-Lightning` (`CreativeML Open RAIL++-M`)
- `stabilityai/sdxl-turbo`: `https://huggingface.co/stabilityai/sdxl-turbo` (`sai-nc-community`)
- `black-forest-labs/FLUX.1-dev`: `https://huggingface.co/black-forest-labs/FLUX.1-dev` (`FLUX.1-dev Non-Commercial License`)
- `stabilityai/stable-diffusion-3.5-medium`: `https://huggingface.co/stabilityai/stable-diffusion-3.5-medium` (`Stability AI Community License`)
- `fal/AuraFlow`: `https://huggingface.co/fal/AuraFlow` (`Apache-2.0`)
- `h94/IP-Adapter`: `https://huggingface.co/h94/IP-Adapter` (`Apache-2.0`)
- `laion/CLIP-ViT-H-14-laion2B-s32B-b79K`: `https://huggingface.co/laion/CLIP-ViT-H-14-laion2B-s32B-b79K` (`MIT`)
- `h94/IP-Adapter-FaceID`: `https://huggingface.co/h94/IP-Adapter-FaceID` (Non-commercial, InsightFace dependency)
- `InstantX/InstantID`: `https://huggingface.co/InstantX/InstantID` (`Apache-2.0` weights/code, requires InsightFace `antelopev2`)
- `ToTheBeginning/PuLID`: `https://github.com/ToTheBeginning/PuLID` (`Apache-2.0` code, requires InsightFace `antelopev2`)
- `TencentARC/PhotoMaker-V2`: `https://huggingface.co/TencentARC/PhotoMaker-V2` (`Apache-2.0` weights, requires InsightFace)
- `Comfy-Org/ComfyUI`: `https://github.com/Comfy-Org/ComfyUI` (`GPL-3.0`)

---

## 5. Identity-Consistency Assessment

| Mechanism | Adapter Weights Licence | Mandatory Face Detector / Embedder | Commercial Status |
| :--- | :--- | :--- | :--- |
| **`IP-Adapter-FaceID`** (`h94/IP-Adapter-FaceID`) | Non-commercial | InsightFace (`buffalo_l`) — **Non-commercial** | **EXCLUDED** |
| **`InstantID`** (`InstantX/InstantID`) | `Apache-2.0` | InsightFace (`antelopev2`) — **Non-commercial** | **EXCLUDED** (unless InsightFace commercial licence purchased or embedder replaced) |
| **`PuLID`** (`ToTheBeginning/PuLID`) | `Apache-2.0` | InsightFace (`antelopev2`) — **Non-commercial** | **EXCLUDED** |
| **`PhotoMaker` / `V2`** (`TencentARC/PhotoMaker*`) | `Apache-2.0` | InsightFace (`buffalo_l` / detector) — **Non-commercial** | **EXCLUDED** |
| **`IP-Adapter-Plus-Face SDXL ViT-H`** (`h94/IP-Adapter`) | `Apache-2.0` | `CLIP-ViT-H-14-laion2B-s32B-b79K` (`MIT`) + **permissive face cropper** (e.g. OpenCV/MediaPipe) | **CLEARED** (must NOT use InsightFace for cropping) |

**Unresolved Technical Question:** `ip-adapter-plus-face_sdxl_vit-h` conditions on CLIP-ViT-H-14 cropped-face embeddings rather than dedicated ArcFace/InsightFace ID embeddings. Whether its identity consistency across multiple poses/lighting meets Auravo's Character Studio quality bar without InsightFace must be empirically tested in the next stage on the 18 GB M3 Pro.

---

## 6. Hardware Feasibility & Auravo Integration Boundaries

1. **18 GB Unified Memory Budget (M3 Pro):**
   - macOS + background services consume ~2–4 GB. Leaving ~14–16 GB available for inference.
   - **`ResourceCoordinator` Mutual Exclusion:** `server/coordinator/coordinator.ts` enforces strict serialization (`activeReservation`) and FIFO queueing. Image generation **must** acquire an exclusive `ResourceCoordinator` reservation so Ollama LLM weights are unloaded before SDXL/FLUX loads; running both concurrently on 18 GB will trigger heavy SSD swap or OOM kills.
   - **SDXL FP16 + `sdxl-vae-fp16-fix`:** ~10–13 GB weights, ~12–15 GB peak at `1024x1024`. Avoids FP32 VAE fallback (which causes OOM/slowdowns on MPS) and prevents NaN black-image errors.
   - **FLUX.1-schnell `Q4_K_S` + `t5xxl_fp8`:** ~6.78 GB + ~4.9 GB + ~0.5–1 GB VAE/overhead = ~12–14 GB resident before activations. Feasible on 18 GB only with aggressive memory cleanup and zero concurrent heavy apps.
2. **ComfyUI GPL-3.0 Boundary:**
   - `Comfy-Org/ComfyUI` is licensed under **GPL-3.0**.
   - Keeping ComfyUI as a **separately installed developer-side process** under `~/.local/share/auravo/workers/comfyui/` communicating over HTTP/WebSocket reduces coupling compared to in-process linking, **but process separation alone is not a guaranteed legal exemption** if ComfyUI is bundled/distributed together with proprietary code as a single combined work. Auravo must not bundle ComfyUI source/binaries in proprietary distribution without legal review, and must not install non-commercial custom nodes.

---

## 7. Recommended Candidate & Next-Stage Prerequisites

- **Primary Recommended Stack (Best Balance of Commercial Clearance + 18 GB M3 Pro Headroom):**
  - **Base:** `stabilityai/stable-diffusion-xl-base-1.0` (`CreativeML Open RAIL++-M`) + `madebyollin/sdxl-vae-fp16-fix` (`MIT`), optionally paired with `ByteDance/SDXL-Lightning` (`CreativeML Open RAIL++-M`) for 4-step fast previews.
  - **Identity Conditioning:** `h94/IP-Adapter` `ip-adapter-plus-face_sdxl_vit-h` (`Apache-2.0`) + `laion/CLIP-ViT-H-14-laion2B-s32B-b79K` (`MIT`) + permissive face cropper (no InsightFace).
- **Secondary / Higher-Fidelity Base Candidate (Zero-InsightFace Portrait Quality Needs Verification):**
  - `city96/FLUX.1-schnell-gguf` (`Q4_K_S`, `Apache-2.0`) + `t5xxl_fp8` (`Apache-2.0`) + `CLIP-L` (`MIT`) + `ae.safetensors` (`Apache-2.0`), if 18 GB MPS memory headroom and non-InsightFace consistency meet requirements.
- **Explicit Exclusions:** `FLUX.1-dev`, `SDXL-Turbo`, `IP-Adapter-FaceID`, `InstantID`, `PuLID`, `PhotoMaker/V2`, and any InsightFace (`buffalo_l` / `antelopev2`) dependency.
- **Next-Stage Prerequisites (On Home MacBook Pro M3 Pro 18 GB):**
  1. Ensure ≥ 25–30 GB free SSD space before downloading weights.
  2. Verify PyTorch MPS (`torch.backends.mps.is_available() == True`).
  3. Benchmark `SDXL Base 1.0` + `sdxl-vae-fp16-fix` + `ip-adapter-plus-face_sdxl_vit-h` (with permissive OpenCV/MediaPipe face crop) for peak RSS, swap usage, latency, and multi-pose identity consistency.
  4. Confirm `ResourceCoordinator` unloads Ollama prior to image-worker admission.

---

## 8. Confirmations

- **Zero model/checkpoint downloads:** Confirmed (no downloads executed).
- **Zero inference / GPU benchmarks:** Confirmed (no inference executed).
- **Zero code, database, manifest, or Python env modifications:** Confirmed.
- **Monetary cost:** ₹0 / $0.00.

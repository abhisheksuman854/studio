# Auravo Studio — Product Sprint 6.2.1 Feasibility Report
## Neural Portrait Animation Feasibility on Apple Silicon

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.2.1`  
**Final Status:** `NO_VIABLE_LOCAL_CANDIDATE`  
**Decision Outcome:** **Outcome C — No viable local candidate**  
**Baseline HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878` (`main`)  
**Monetary Cost:** ₹0 / $0.00 (no code, package, model, or database changes made)

---

## 1. Executive Summary

Auravo's 2D `grid_sample` facial animation engine failed the Sprint 6.1.4 visual acceptance gate on `candidate_2_seed505.png` (SHA-256: `f868ccc0abb5cde9b89fdfcf7778abe551712a7b48e1f1e526e432895145ca8b`). This strict read-only investigation evaluated **LivePortrait** (`KwaiVGI/LivePortrait`) and **SadTalker** (`OpenTalker/SadTalker`) for genuine local neural portrait animation.

**Key Findings:**
1. **Hardware Discrepancy & Resource Ceiling (Measured):** While the sprint brief assumed an *Apple M3 Pro with 18 GB unified memory*, live hardware inspection proves the actual machine is a **MacBook Air (`MacBookAir10,1`, `MGN63HN/A`) with an Apple M1 (8 cores) and 8 GB unified memory**, currently running with **3,113.19 MB of swap used** (out of 4,096 MB) and only **2.1 GiB free disk space** (99% capacity).
2. **Existing-Resource Execution (Stage E):** Neither LivePortrait nor SadTalker can execute locally with existing resources. Neither repository, its model weights, nor required Python packages (`cv2`, `onnxruntime`, `insightface`, `scipy`, `skimage`, `facexlib`, `gfpgan`) exist on disk, and downloads/installations are prohibited.
3. **Final Feasibility Decision (`NO_VIABLE_LOCAL_CANDIDATE`):**
   - **LivePortrait** requires ~9–11 GB active unified memory (16 GB minimum, 32 GB recommended) — **hardware-incompatible** with an 8 GB Apple M1 already swapping 3.11 GB — and its default `insightface` (`buffalo_l`) detector weights are **non-commercial research only**.
   - **SadTalker** lacks a native Apple MPS execution path (`Conv3D` fails on MPS, forcing CPU fallback taking minutes to ~1 hour per clip), relies on **non-commercial Basel Face Model (`BFM_model_front.mat`)** 3DMM priors, and is audio-driven rather than supporting silent text-selected facial behaviors.

---

## 2. Stage A — Verified Hardware & Environment Baseline

All measurements below were collected directly on the target machine:

- **Mac Model & Chip:** MacBook Air (`MacBookAir10,1`, `MGN63HN/A`), **Apple M1** (`arm64`, 8 cores: 4 performance + 4 efficiency). *(Upstream brief assumption of "Apple M3 Pro, 18GB" is refuted by `system_profiler` and `sysctl`.)*
- **Unified Memory & Swap:** `8,589,934,592` bytes (**8 GB**). `vm.swapusage`: `total = 4096.00M, used = 3113.19M, free = 982.81M`. `vm_stat` (16 KB pages): 3,847 free (~60 MB), 101,274 wired (~1.58 GB), 110,898 active (~1.73 GB), 107,093 inactive (~1.67 GB).
- **Available Disk Space:** `2.1 GiB` available out of `228 GiB` (`99%` capacity on `/System/Volumes/Data`).
- **OS & Tooling:** macOS `26.0` (Build `25A354`), FFmpeg `8.1.1` (`/opt/homebrew/bin/ffmpeg`).
- **Python Environments:**
  - `/usr/bin/python3` (`3.9.6`) and `/opt/homebrew/bin/python3` (`3.14.6`): lack ML dependencies.
  - `/Users/abhisheksuman/.pyenv/versions/3.10.6/.../python3` (`3.10.6`): contains `torch 2.3.1` (`mps_built=True`, `mps_available=True` unsandboxed), `PIL 12.2.0`, `numpy 2.2.6`, `PyYAML 6.0.3`, `tqdm 4.67.3`. **Missing:** `cv2`, `onnxruntime`, `insightface`, `mediapipe`, `scipy`, `skimage`, `imageio`, `av`, `diffusers`, `transformers`, `facexlib`, `gfpgan`, `basicsr`, `gradio`.
- **Model Caches:** `~/.cache/huggingface/hub/` contains only `version.txt`; `~/.cache/torch/hub/checkpoints/`, `~/.insightface/`, and `~/.local/share/auravo/` do not exist.
- **Database Integrity:** `sqlite3 data/studio.db "PRAGMA integrity_check; PRAGMA foreign_key_check;"` returned `ok` with 0 foreign-key violations.

---

## 3. Stage B — LivePortrait Investigation (`KwaiVGI/LivePortrait`)

- **Architecture (Upstream Claim):** Separates appearance feature extraction, canonical/implicit keypoint motion extraction, warping field estimation, SPADE-based generator rendering, and stitching/retargeting modules (including eye-blink and lip retargeting). Supports driving videos or motion templates.
- **Apple Silicon Compatibility (Upstream Claim / Known Issues):** Supports PyTorch MPS (`torch.backends.mps.is_available()`) with `PYTORCH_ENABLE_MPS_FALLBACK=1` (needed for operations like `grid_sample` edge cases) and a `flag_force_cpu` fallback in `InferenceConfig`. However, real-world Apple Silicon MPS runs consume **~9–11 GB** of active unified memory (16 GB minimum, 32 GB recommended).
- **Licensing & Provenance:**
  - Repository code & LivePortrait core weights (`landmark.onnx` ~115 MB + `.pth`/`.safetensors` modules): **MIT License** (`FREE_OPEN_SOURCE_LOCAL`).
  - Default face detector/alignment pack (`insightface` `buffalo_l`): **Non-commercial research only** (`LICENCE_RESTRICTED`). Commercial deployment requires replacing InsightFace with a permissive alternative (e.g., MediaPipe or OpenCV YuNet).
- **Local Feasibility:** `HARDWARE_INCOMPATIBLE` (8 GB M1 with 3.11 GB swap and 2.1 GiB free disk cannot safely host a 9–11 GB unified memory workload) and `DEPENDENCY_BLOCKED` (no local code, weights, or `cv2`/`onnxruntime`/`insightface`).

---

## 4. Stage C — SadTalker Investigation (`OpenTalker/SadTalker`)

- **Architecture (Upstream Claim):** Audio-driven talking-head pipeline: face crop/3DMM extraction (`BFM_Fitting`), `ExpNet` (audio-to-expression), `PoseVAE` (audio-to-head-pose), `MappingNet`, and a 3D-aware `face-vid2vid`-style renderer, optionally followed by `GFPGAN` face restoration. Total checkpoints range from ~908 MB (256px) to ~2.52 GB (512px + GFPGAN).
- **Apple Silicon Compatibility:** **No native MPS path.** `Conv3D` layers in the renderer fail/lack support on PyTorch MPS, forcing CPU fallback (`--cpu`) where short clips take minutes to ~1 hour at 256px.
- **Workflow Fit:** Audio-driven; eye blinks are injected via periodic/stochastic priors rather than controllable silent text-selected facial behaviors.
- **Licensing & Provenance:**
  - Repository code & `GFPGANv1.4.pth`: **Apache-2.0** (`FREE_OPEN_SOURCE_LOCAL`).
  - Core SadTalker checkpoints: Apache-2.0 repo transition, but downstream training-data provenance (Wav2Lip / Deep3DFaceReconstruction) is `COST_OR_LICENCE_UNVERIFIED`.
  - **`BFM_Fitting/` (`BFM_model_front.mat`, Basel Face Model):** **Strictly non-commercial** (`LICENCE_RESTRICTED`); commercial use requires a paid licence from Unitectra (University of Basel).
- **Local Feasibility:** `LICENCE_BLOCKED`, `DEPENDENCY_BLOCKED`, and practically unviable on 8 GB M1 CPU / 2.1 GiB free disk.

---

## 5. Stage D — Candidate Comparison

| Criterion | LivePortrait | SadTalker |
|---|---|---|
| Code licence | MIT (`FREE_OPEN_SOURCE_LOCAL`) | Apache-2.0 (`FREE_OPEN_SOURCE_LOCAL`) |
| Model-weight licence | Core weights MIT (`FREE_OPEN_SOURCE_LOCAL`) | Core weights `COST_OR_LICENCE_UNVERIFIED` (inherited data caveats) |
| Dependency licence | `insightface` `buffalo_l`: `LICENCE_RESTRICTED` (non-commercial) | `BFM_model_front.mat`: `LICENCE_RESTRICTED` (non-commercial); GFPGAN: Apache-2.0 |
| Commercial-use status | `LICENCE_BLOCKED` (unless InsightFace replaced) | `LICENCE_BLOCKED` (BFM 3DMM restriction) |
| Local execution | `DEPENDENCY_BLOCKED` (not present locally) | `DEPENDENCY_BLOCKED` (not present locally) |
| Apple MPS support | Yes (with `PYTORCH_ENABLE_MPS_FALLBACK=1`) | No (`Conv3D` fails on MPS; CPU only) |
| CPU fallback | Yes (`flag_force_cpu=True`, very slow) | Yes (default on macOS, minutes to ~1h/clip) |
| CUDA requirement | No | No (CPU fallback works, very slow) |
| Model downloads required | Yes (core weights + detector, none cached) | Yes (~908 MB–2.52 GB, none cached) |
| Package installation required | Yes (`cv2`, `onnxruntime`, `insightface`, `scipy`, `skimage`, etc.) | Yes (`cv2`, `scipy`, `skimage`, `facexlib`, `gfpgan`, etc.) |
| Memory requirement | ~9–11 GB unified RAM (`HARDWARE_INCOMPATIBLE` with 8 GB M1) | 8 GB bare minimum at 256px (heavy swap on this M1); 16 GB+ recommended |
| Expected processing time | ~1s/frame on M-Pro/Max MPS; severe swap/OOM risk on 8 GB M1 | Minutes to ~1h per clip on M1 CPU |
| Blink quality potential | High (implicit keypoints + retargeting) | Moderate (periodic audio-coupled blink priors) |
| Expression control | Driving video / motion template | Audio-driven only |
| Head movement | Full 3D-aware pose transfer | PoseVAE audio-driven |
| Audio requirement | Optional / silent supported | Required (audio-driven) |
| Auravo integration complexity | Moderate (Python worker + permissive detector replacement) | High (audio dependency + non-commercial BFM blocker) |

---

## 6. Stage E & F — Local Execution Proof & Visual Quality

- **Stage E:** Not executed. Required code, model weights, and Python dependencies are absent on disk, and downloads/installations are prohibited by Sprint 6.2.1 rules. No output was fabricated.
- **Stage F:** Marked `QUALITY_UNPROVEN` locally due to Stage E non-execution.

---

## 7. Stage G — Auravo Integration Feasibility (Reference Only)

No code was modified. If Auravo later runs on >=16 GB Apple Silicon (or Linux CUDA) with authorized setup and a permissive detector (replacing `insightface`), the minimum architecture would reuse Auravo's existing `LivingCharacterProvider` / `server/video_studio.ts` boundary:
- An asynchronous Python inference worker with model-lifecycle caching, cancellation, and progress reporting.
- Existing `data/studio.db` character asset ownership and `character_videos` / `kinetic_portraiture` pipeline.
- Strict isolation so existing FFmpeg kinetic portraiture (`server/providers/kinetic_portraiture.ts`) remains independently functional.

---

## 8. Stage H — Final Decision & Repository Verification

**Decision:** **Outcome C — `NO_VIABLE_LOCAL_CANDIDATE`**
- Retain Auravo's existing FFmpeg-based kinetic portraiture and Video Studio composition workflow.
- Explicitly mark local neural portrait animation as **unavailable** under the current 8 GB Apple M1 hardware (2.1 GiB free disk, 3.11 GB swap), ₹0 / no-download constraint, and commercial licensing requirements.
- Do not revive or tune the failed 2D `grid_sample` eyelid deformation engine.

**Final Repository State (Verified):**
- **Final Git HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878` (`main`)
- **Database Integrity:** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations.
- **Evidence Directory:** `docs/sprint6_2_1_evidence/` (`hardware_and_env_baseline.json`, `candidate_comparison_matrix.json`).

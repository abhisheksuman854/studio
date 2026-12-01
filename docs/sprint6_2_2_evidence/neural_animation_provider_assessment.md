# Neural Animation Provider Assessment (Sprint 6.2.2)

## 1. Why 2D `grid_sample` Cannot Be Revived

Sprint 6.1.4 proved on `candidate_2_seed505.png` that 2D `grid_sample` + contour eyelid compositing produces eyebrow texture smearing, hard contour seams, and lower inner-rim artifacts because 2D warping cannot synthesize occluded upper-eyelid skin. Further parameter tuning is rejected.

## 2. Candidate Evaluation (Office M1 vs. Home M3 Pro)

| Criterion | LivePortrait (`KwaiVGI/LivePortrait`) | SadTalker (`OpenTalker/SadTalker`) |
|---|---|---|
| **Code Licence** | MIT (`FREE_OPEN_SOURCE_LOCAL`) | Apache-2.0 (`FREE_OPEN_SOURCE_LOCAL`) |
| **Checkpoint Licence** | Core weights MIT (`FREE_OPEN_SOURCE_LOCAL`) | Core weights `COST_OR_LICENCE_UNVERIFIED` (inherited Wav2Lip/Deep3DFaceRecon data) |
| **Dependency Licence** | `insightface` `buffalo_l`: **Non-commercial only** (`LICENCE_RESTRICTED`); must replace with MediaPipe/YuNet | `BFM_model_front.mat`: **Strictly non-commercial** (`LICENCE_RESTRICTED`, requires Unitectra licence); GFPGAN: Apache-2.0 |
| **Office M1 (8 GB, 2.1 GiB free disk)** | `HARDWARE_INCOMPATIBLE` (~9–11 GB unified RAM needed; M1 already at 3.11 GB swap) | `DEPENDENCY_BLOCKED` + CPU-only (`Conv3D` fails on MPS; minutes to ~1h/clip) + `LICENCE_BLOCKED` |
| **Home M3 Pro (18 GB)** | **Conditionally feasible after setup** (18 GB > 9–11 GB footprint, ~1s/frame on MPS with `PYTORCH_ENABLE_MPS_FALLBACK=1`), **if** InsightFace is replaced & disk space verified | `LICENCE_BLOCKED` (BFM) + poor MPS (`Conv3D` CPU fallback) + audio-only (no silent text-selected behaviors) |
| **Silent Blink & Expression Control** | Yes (driving video / motion templates) | No (audio-driven; periodic blink priors only) |

## 3. Product Decision

- **Neural portrait animation must be an optional `PortraitAnimationProvider`**, never a mandatory core requirement.
- **SadTalker is rejected** for Auravo's core product due to BFM non-commercial licensing, lack of MPS `Conv3D` support, and audio-only driving.
- **LivePortrait is the only technically viable future Tier 2/3 candidate**, *solely* if a separate authorized sprint: (a) targets >=16 GB Tier 2+ hardware (e.g., Home M3 Pro after verifying free disk & memory), and (b) replaces `insightface` (`buffalo_l`) with a permissively licensed face detector/aligner (e.g., Apache-2.0 MediaPipe or MIT OpenCV YuNet).

# Sprint 5.5 — Generative Animation Model Technical Comparison

**Document ID:** `AURAVO-SPRINT-5.5-MODEL-COMPARISON`  
**Date:** 2026-11-20  
**Phase:** Product Sprint 5.5  
**Evaluation Scope:** Technical architecture, motion controllability, anatomical capabilities, and failure modes.

---

## 1. Foundational Taxonomy: Crucial Architectural Distinctions

To ensure sound product engineering decisions, Auravo Studio establishes three distinct categories of generative video synthesis:

### A. Facial / Portrait Reenactment (e.g., LivePortrait, AniPortrait, Hallo)
- **Scope:** Operates strictly on facial bounding boxes ($256\times256$ to $512\times512$). Animates ocular gaze, blinking, jaw/lip articulation, and slight rigid head tilt.
- **Limitation:** Contains **zero parametric representation or motion transfer for limbs**. It cannot raise an arm, articulate an elbow, or animate a hand waving gesture. Equating facial reenactment with character motion is an anatomical category error.

### B. Unconditioned Image-to-Video Diffusion (e.g., Stable Video Diffusion / SVD-XT)
- **Scope:** Takes a single image $I_0$ and synthesizes a 14 or 25 frame video by stochastically sampling temporal latent trajectories.
- **Limitation:** SVD possesses **no spatial pose conditioning** (no skeletal joint sequence, no landmark guidance, no motion path). Motion is governed by a global scalar `motion_bucket_id`. In practice, supplying a standing portrait character results in camera drift, hair/fabric shimmer, or random jitter. It cannot be directed to perform a specific gesture (e.g., "wave right hand").

### C. Controllable Full-Body Human Animation (e.g., Moore-AnimateAnyone, Champ)
- **Scope:** Dual-branch diffusion architecture (ReferenceNet + Denoising UNet) guided by dense 2D/3D pose sequences (DWPose/OpenPose or SMPL).
- **Capability:** Capable of synthesizing large-scale, out-of-plane limb movement (such as raising an arm from the hip to chest height and oscillating the hand) while preserving character identity, garment texture, and background integrity.

---

## 2. In-Depth Candidate Technical Profiles

### 2.1 LivePortrait (KwaiVGI / KlingAIResearch)
- **Architecture:** Implicit Keypoint Framework built upon SPADE / Face-Vid2Vid principles with cross-attention expression retargeting.
- **Weights Size:** ~1.8–2.1 GB checkpoint package (appearance feature extractor, motion extractor, generator, InsightFace detector).
- **Input Requirements:** Cropped square portrait image ($512\times512$).
- **Output:** $512\times512$ video at arbitrary frame rate, driven by a driving video or pickle expression file.
- **Identity Preservation:** High facial identity retention; minimal distortion of facial features.
- **Anatomical Scope:** **Strictly head, neck, and upper collar.** Cannot articulate arms or hands.
- **Failure Modes:** Severe deformation if driving video exhibits large out-of-plane head rotations ($>45^\circ$ yaw/pitch); complete failure if used on full-body or half-body standing images.

---

### 2.2 Stable Video Diffusion (SVD / SVD-XT) (Stability AI)
- **Architecture:** Latent Video Diffusion Model extending SD 2.1 with temporal cross-frame attention and 3D convolutions.
- **Weights Size:** ~4.75 GB fp16 safetensors (`svd_xt.safetensors`).
- **Input Requirements:** $1024\times576$ or $576\times1024$ image (compatible with Auravo's $768\times1024$ native candidate aspect ratio).
- **Output:** Fixed duration: 14 frames (SVD) or 25 frames (SVD-XT) at 6–8 FPS (~3.1 to 4.0 seconds).
- **Identity Preservation:** Moderate-to-High across the first 14 frames; progressive drift and face melting toward frame 25.
- **Anatomical Scope:** Capable of synthesizing whole-image motion, but **motion is uncontrolled**.
- **Controllability:** **Zero skeletal controllability.** Cannot direct an arm to wave.

---

### 2.3 Moore-AnimateAnyone (MooreThreads / HumanVid)
- **Architecture:**
  - **ReferenceNet:** Replicates SD 1.5 UNet structure to extract fine-grained spatial identity features without text prompt ambiguity.
  - **PoseNet:** Encodes DWPose 2D skeletal landmark sequences into continuous spatial guidance maps.
  - **Temporal Denoising UNet:** Multi-frame temporal attention layers ensuring inter-frame coherence.
- **Weights Size:** ~3.5 GB total:
  - ReferenceNet + Denoising UNet + PoseNet weights: ~2.8 GB
  - DWPose ONNX detectors (`yolox_l`, `dw-ll_ucoco_384`): ~260 MB
  - SD 1.5 VAE: ~335 MB
- **Input Requirements:** Standing or full-body reference portrait (e.g. $768\times1024$) + driving pose video (or generated DWPose skeleton sequence).
- **Output:** Arbitrary duration (60+ frames, e.g., 2.0s at 30 FPS) at $768\times1024$ or $512\times768$.
- **Identity Preservation:** Excellent; ReferenceNet preserves garment patterns, facial identity, hair texture, and accessories across extreme poses.
- **Anatomical Scope:** **True Full-Body & Limb Articulation.** Supports complex arm elevation, wrist oscillation, and natural garment wrinkling during movement.
- **Failure Modes:** Rapid finger movements can exhibit minor blending/blurring; severe out-of-frame limb excursions may cause edge artifacts.

---

### 2.4 Champ (Fudan Generative Vision Lab)
- **Architecture:** Latent diffusion conditioned on 3D parametric human models (SMPL-X) rendering depth, normal maps, and semantic body segmentation.
- **Weights Size:** ~4.2 GB (UNet, ReferenceNet, Motion Module, SMPL-X models).
- **Input Requirements:** Reference character image + SMPL-X motion sequence.
- **Output:** Full-body video aligned with 3D mesh.
- **Identity Preservation:** High.
- **Anatomical Scope:** Full body.
- **Limitation:** Disqualified under licence gate (SMPL proprietary non-commercial terms); extreme pre-processing overhead (SMPL-X mesh fitting is computationally prohibitive on local CPU/MPS).

---

### 2.5 AniPortrait (Tencent Games Zhiji)
- **Architecture:** Audio-to-Face and Pose-to-Face diffusion model using 3D facial mesh projection.
- **Weights Size:** ~3.8 GB.
- **Input Requirements:** Facial portrait + driving audio or face landmark sequence.
- **Output:** Facial animation video ($512\times512$).
- **Anatomical Scope:** **Face & head only.** Does not support limb or waving animation.

---

## 3. Side-by-Side Model Feature Comparison

| Feature / Dimension | LivePortrait | Stable Video Diffusion (SVD-XT) | Moore-AnimateAnyone | Champ | AniPortrait |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Domain** | Facial Reenactment | Image-to-Video | **Full-Body Animation** | Full-Body Animation | Audio-Driven Portrait |
| **Pose Guidance Source** | Face landmarks / video | None (Unconditioned) | **DWPose 2D Skeleton** | SMPL-X 3D Mesh | 3D Face Mesh |
| **Waving Gesture Capable** | **NO (0/5)** | **NO (1/5 - Stochastic)** | **YES (5/5 - Driven)** | YES (5/5) | **NO (0/5)** |
| **Native Aspect Ratio** | 1:1 ($512\times512$) | 9:16 ($576\times1024$) | **3:4 / 9:16 ($768\times1024$)** | 9:16 ($512\times960$) | 1:1 ($512\times512$) |
| **Output Duration** | Continuous | Fixed (25 frames) | **Arbitrary (e.g. 60 frames)** | Arbitrary | Audio length |
| **Checkpoint Size** | ~2.1 GB | ~4.75 GB | **~3.5 GB** | ~4.2 GB | ~3.8 GB |
| **Commercial Status** | Restricted (InsightFace) | Conditional ($<\$1\text{M}$) | **Clean (Apache-2.0)** | Restricted (SMPL) | Clean (Apache-2.0) |

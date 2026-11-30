# Sprint 5.5 — Commercial Licence & Legal Compatibility Assessment

**Document ID:** `AURAVO-SPRINT-5.5-LICENCE-ASSESSMENT`  
**Date:** 2026-11-20  
**Phase:** Product Sprint 5.5  
**Governing Standard:** Auravo Non-Negotiable Zero-Cost & Commercial Product Readiness

---

## 1. Classification Framework

Every candidate generative model is evaluated and assigned exactly one classification:

- `FREE_OPEN_SOURCE_LOCAL`: Permissive open-source code and model weights (e.g. Apache-2.0, MIT, CreativeML OpenRAIL without revenue caps) permitting local execution and commercial products.
- `FREE_OPEN_SOURCE_HOSTED`: Permissive open-source, but architecturally or commercially dependent on hosted cloud infrastructure.
- `FREE_TIER_OPTIONAL`: Free for commercial use up to a verified threshold, but requires payment or enterprise negotiation beyond it.
- `REQUIRES_PAYMENT`: Model weights or API require payment, credits, or paid subscriptions.
- `LICENCE_RESTRICTED`: Code or weights contain non-commercial clauses (e.g. CC-BY-NC, research-only, academic-only) or depend on non-commercial upstream components.
- `COST_OR_LICENCE_UNVERIFIED`: Insufficient official documentation to verify commercial legality.

---

## 2. In-Depth Candidate Licence Forensic Audits

### 2.1 LivePortrait (KwaiVGI / KlingAIResearch)
- **Official Repository:** `https://github.com/KlingAIResearch/LivePortrait` (formerly `KwaiVGI/LivePortrait`)
- **Code Licence:** MIT License (Kuaishou Technology)
- **Model Checkpoints:** Hugging Face `KwaiVGI/liveportrait`
- **Upstream & Dependency Licences:**
  - Fundamentally depends on **InsightFace** for face detection, 2D/3D landmark extraction, and facial alignment (`buffalo_l` model).
  - InsightFace codebase is under MIT, but **InsightFace model weights are strictly restricted to non-commercial research purposes only**.
  - The official LivePortrait README explicitly issues a legal notice:
    > *"InsightFace is restricted to non-commercial research purposes only. Users must strictly adhere to these conditions. If you intend to use LivePortrait for commercial purposes, you should remove and replace InsightFace’s detection models with a commercially compliant alternative to fully adhere to the MIT terms."*
- **Classification:** **`LICENCE_RESTRICTED`**
- **Commercial Verdict:** **REJECTED.** Using LivePortrait in its distributed form exposes Auravo Studio to direct copyright infringement of InsightFace's non-commercial research licence.

---

### 2.2 Stable Video Diffusion (SVD & SVD-XT) (Stability AI)
- **Official Repository:** `https://github.com/Stability-AI/generative-models` / Hugging Face `stabilityai/stable-video-diffusion-img2vid-xt`
- **Code Licence:** MIT License (generative-models repo) / Apache-2.0 (Diffusers integration)
- **Model Weights Licence:** **Stability AI Community License Agreement** (Model card tag: `stable-video-diffusion-community`)
- **Commercial Terms:**
  - Free for research, non-commercial, and **commercial use** provided that the entity's annual gross revenue does not exceed **$1,000,000 USD**.
  - If annual revenue exceeds $1M USD, an Enterprise License must be negotiated with Stability AI.
  - Requires compliance with Stability AI's Acceptable Use Policy (prohibiting deepfakes without consent, CSAM, illegal acts).
- **Classification:** **`FREE_TIER_OPTIONAL`**
- **Commercial Verdict:** **CONDITIONALLY COMPATIBLE.** Permitted for Auravo's current zero-monetary-cost commercial deployment stage ($0 revenue $< \$1\text{M}$ threshold). However, as evaluated in the product section, SVD fails character controllability.

---

### 2.3 Moore-AnimateAnyone (MooreThreads / HumanVid)
- **Official Repository:** `https://github.com/MooreThreads/Moore-AnimateAnyone`
- **Model Checkpoints:** Hugging Face `MooreThreads/Moore-AnimateAnyone`
- **Code Licence:** **Apache License 2.0**
- **Weights Licence:** **Apache License 2.0**
- **Upstream & Dependency Licences:**
  - Base Diffusion Model: **Stable Diffusion v1.5** (CreativeML OpenRAIL-M licence, allows commercial use with standard behavioral use restrictions).
  - Pose Estimation: **DWPose** (`yolox_l.onnx`, `dw-ll_ucoco_384.onnx`). DWPose code and weights are released under **Apache-2.0** (unlike OpenPose which is non-commercial/academic only).
  - Motion Modules: Derived from AnimateDiff (Apache-2.0).
  - Third-party NOTICE file explicitly documents Apache-2.0 and BSD 3-Clause components.
- **Commercial Terms:**
  - Allows unrestricted commercial usage, modification, and redistribution.
  - No revenue caps or royalty thresholds.
  - Requires standard Apache-2.0 attribution and notice preservation.
- **Classification:** **`FREE_OPEN_SOURCE_LOCAL`**
- **Commercial Verdict:** **PASS.** Completely unencumbered commercial open-source pipeline.

---

### 2.4 Champ (Fudan Generative Vision Lab)
- **Official Repository:** `https://github.com/fudan-generative-ai/champ`
- **Code Licence:** MIT License
- **Weights Licence:** Apache-2.0
- **Upstream & Dependency Licences:**
  - Champ relies on **SMPL / SMPL-X** (Skinned Multi-Person Linear model) parametric 3D body representations.
  - SMPL/SMPL-X is developed and copyrighted by the **Max Planck Society** (Max Planck Institute for Intelligent Systems).
  - Max Planck's SMPL license explicitly states:
    > *"Software Copyright License for non-commercial scientific research purposes. Commercial use requires a commercial license negotiated with Max Planck Innovation or Meshcapade."*
- **Classification:** **`LICENCE_RESTRICTED`**
- **Commercial Verdict:** **REJECTED.** Disqualified due to non-commercial upstream SMPL dependency.

---

### 2.5 AniPortrait (Tencent Games Zhiji)
- **Official Repository:** `https://github.com/Zejun-Yang/AniPortrait`
- **Code Licence:** Apache License 2.0
- **Weights Licence:** Apache License 2.0
- **Upstream & Dependency Licences:**
  - Stable Diffusion 1.5 (CreativeML OpenRAIL-M).
  - MediaPipe / 3D face mesh (Apache-2.0).
  - Wav2Vec 2.0 (Apache-2.0).
- **Classification:** **`FREE_OPEN_SOURCE_LOCAL`**
- **Commercial Verdict:** **PASS (Licence Only).** Note: While commercially clean, AniPortrait is purely an audio-driven portrait model, evaluated below for product fit.

---

### 2.6 Hallo / Hallo2 (Baidu) & EchoMimic (Ant Group)
- **Hallo (Baidu):** Apache-2.0 code and weights. Purely audio-driven portrait talking head.
- **EchoMimic (Ant Group):** Apache-2.0 code and weights. Audio/pose-driven portrait/upper-body.
- **Classification:** `FREE_OPEN_SOURCE_LOCAL`.

---

## 3. Summary Licence Matrix

| Candidate Model | Code Licence | Weights Licence | Key Upstream Dependencies & Restrictions | Classification | Commercial Gate Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **LivePortrait** | MIT | Research/Mixed | **InsightFace (`buffalo_l`) Non-Commercial** | `LICENCE_RESTRICTED` | **FAIL (Non-Commercial)** |
| **Stable Video Diffusion** | MIT / Apache-2.0 | Stability Community | Stability AI Community License ($<\$1\text{M}$ revenue) | `FREE_TIER_OPTIONAL` | **PASS (Under $1M)** |
| **Moore-AnimateAnyone** | Apache-2.0 | Apache-2.0 | SD 1.5 (OpenRAIL-M), DWPose (Apache-2.0) | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Clean Commercial)** |
| **Champ** | MIT | Apache-2.0 | **Max Planck SMPL/SMPL-X Non-Commercial** | `LICENCE_RESTRICTED` | **FAIL (Non-Commercial)** |
| **AniPortrait** | Apache-2.0 | Apache-2.0 | SD 1.5 (OpenRAIL-M), MediaPipe (Apache-2.0) | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Clean Commercial)** |
| **Hallo** | Apache-2.0 | Apache-2.0 | SD 1.5 (OpenRAIL-M), Wav2Vec (Apache-2.0) | `FREE_OPEN_SOURCE_LOCAL` | **PASS (Clean Commercial)** |

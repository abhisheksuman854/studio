# Auravo Studio — Product Sprint 5.6 Delivery Report
## Conditional Generative Animation Model Acquisition & Apple Silicon Proof of Feasibility

**Document ID:** `AURAVO-PRODUCT-SPRINT-5.6-CONDITIONAL-EXECUTION`  
**Phase:** Product Sprint 5.6  
**Mode:** CONDITIONAL MODEL ACQUISITION, ISOLATED ENVIRONMENT VALIDATION & VISUAL PROTOTYPE  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch:** `main`  
**Base HEAD:** `e0e920e465819a4eee68fd91a658a074b8be30b8`  
**Execution Date:** 2026-11-20  
**Final Status:** **`BLOCKED_BY_WEIGHT_LICENCE`**

---

## 1. Executive Summary

Product Sprint 5.6 was authorized as a conditional acquisition and isolated proof-of-feasibility experiment to determine whether **Moore-AnimateAnyone** could serve as Auravo Studio's local, commercially usable character animation engine for generating an authentic greeting-wave gesture with the neutral-pose Aria Dev foundation (`neutral_candidate_1.png`).

Under Section 4 and Section 10 of the Sprint 5.6 charter, acquisition of pretrained model checkpoints was strictly conditioned upon passing a **Mandatory Pre-Download Licence Gate**:
> *"Before downloading any checkpoint, independently verify the exact licence and provenance of... every pretrained dependency... An Apache-2.0 source-code licence must never be used as evidence that separately distributed model weights are Apache-2.0. The upstream repository currently has an open question about the commercial-use licence of its four main pretrained checkpoints... If the checkpoint licence is not explicitly established by an authoritative source, classify it as COST_OR_LICENCE_UNVERIFIED or LICENCE_RESTRICTED... Do not download those checkpoints while their commercial-use rights remain unverified. If the mandatory licence gate fails, stop model acquisition and produce a concise blocker report. Do not quietly substitute another model."*

### The Forensic Finding:
1. **Mandatory Gate 1 FAILED:** The four primary pretrained model weights (`denoising_unet.pth`, `reference_unet.pth`, `pose_guider.pth`, and `motion_module.pth`) lack an authoritative commercial licence from MooreThreads. In GitHub Issue #170 (*"Licence of the pretrained weights — commercial use"*), MooreThreads left commercial usage inquiries unanswered. The checkpoints are distributed only through third-party community uploads (e.g., `patrolli/AnimateAnyone`) without clear training dataset disclosure.
2. **Immediate Halting of Acquisition:** In accordance with the mandate, all model downloading was **immediately terminated**. Exactly **0 bytes** of model weights were acquired. No unauthorized model substitution was performed.
3. **Apple MPS Portability Blocker Identified:** Independent static code analysis of the upstream repository revealed hardcoded NVIDIA CUDA dependencies (`.to(device="cuda")`), a mandatory `xformers` wheel requirement that cannot build on macOS arm64, and an absence of native PyTorch Metal Performance Shaders (MPS) memory offloading.
4. **Final Sprint Classification:** **`BLOCKED_BY_WEIGHT_LICENCE`** (with secondary blocker `BLOCKED_BY_APPLE_MPS_COMPATIBILITY`).

---

## 2. Mandatory Licence Verification Matrix & Artifact Provenance

Prior to any download attempt, every component required by the full-body inference path was audited against primary sources:

| Artifact Name | Upstream Repository / Origin | File Size (Est.) | Claimed Licence | Authoritative Source Status | Commercial Rights | Classification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`denoising_unet.pth`** | `MooreThreads/Moore-AnimateAnyone` | ~1.7 GB | `apache-2.0` (mirror) | **UNVERIFIED.** Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`reference_unet.pth`** | `MooreThreads/Moore-AnimateAnyone` | ~1.7 GB | `apache-2.0` (mirror) | **UNVERIFIED.** Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`pose_guider.pth`** | `MooreThreads/Moore-AnimateAnyone` | ~150 MB | `apache-2.0` (mirror) | **UNVERIFIED.** Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`motion_module.pth`** | `MooreThreads/Moore-AnimateAnyone` | ~450 MB | `apache-2.0` (mirror) | **UNVERIFIED.** Adapted from AnimateDiff. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **Stable Diffusion v1.5 Base** | `runwayml/stable-diffusion-v1-5` | ~3.4 GB | OpenRAIL-M | **VERIFIED.** Official model card. | **Permitted with Use-Restrictions** | `FREE_OPEN_SOURCE_LOCAL` |
| **SD VAE (`sd-vae-ft-mse`)** | `stabilityai/sd-vae-ft-mse` | ~335 MB | OpenRAIL-M | **VERIFIED.** Official Stability AI model card. | **Permitted with Use-Restrictions** | `FREE_OPEN_SOURCE_LOCAL` |
| **Image Encoder (`image_encoder`)** | `lambdalabs/sd-image-variations` | ~1.2 GB | OpenCLIP / MIT | **VERIFIED.** Official OpenAI CLIP ViT-H/14. | **Permitted** | `FREE_OPEN_SOURCE_LOCAL` |
| **DWPose ONNX Weights** | `IDEA-Research/DWPose` | ~260 MB | Apache-2.0 | **VERIFIED.** Official repository release. | **Permitted** | `FREE_OPEN_SOURCE_LOCAL` |

### OpenRAIL-M Legal Clarification:
The Stable Diffusion 1.5 base and VAE components are governed by the **CreativeML OpenRAIL-M** licence. OpenRAIL-M permits commercial deployment, but it is **not** an unrestricted permissive open-source license like Apache-2.0 or MIT. It enforces strict behavioural use-based restrictions (prohibiting non-consensual biometric simulation, discrimination, or unlawful harm). These obligations have been formally recorded in Auravo Studio's legal register.

---

## 3. Download Manifest & Checkpoint Hashing

Because Gate 1 failed before downloading, **zero downloads occurred**:

- **Total Bytes Downloaded:** **0 bytes**
- **Model Checkpoints Acquired:** **None**
- **Storage Occupied:** **0 MB**
- **SHA-256 Hashes:** `N/A` (No files written to disk)

Existing cached weights in `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache/` (6.6 GB of SDXL-Lightning and SDXL base components) remain 100% untouched and preserved.

---

## 4. Environment & Dependency Status

In accordance with Section 6, the existing `phase2a` virtual environment was preserved without modification. Because the licence gate failed, no experimental environment was created, and zero packages were installed:

- **System Python:** Python 3.13.14 (preserved)
- **Virtualenv Path:** `/Users/abhisheksuman/.local/share/auravo/venvs/phase2a` (unmodified)
- **PyTorch Version:** 2.15.0 with MPS support (unmodified)
- **New Packages Installed:** **0**
- **System or Homebrew Modifications:** **0**

---

## 5. Apple Silicon (MPS) Portability Audit Findings

An independent static code analysis of the upstream repository (`MooreThreads/Moore-AnimateAnyone`) revealed several structural obstacles to native macOS execution:

1. **Mandatory `xformers` Requirement:**
   `requirements.txt` specifies `xformers==0.0.22`. The `xformers` library is built exclusively on NVIDIA CUDA C++ extensions. It cannot compile or run natively on Apple Silicon. In the upstream code, attempting to run without `xformers` triggers an explicit `ValueError("xformers is not available. Make sure it is installed correctly")`.
2. **Hardcoded CUDA Calls:**
   Multiple training and inference scripts hardcode `.to(device="cuda")` and `clip_img.to("cuda")` rather than using dynamic device abstractions (`torch.device("mps")`).
3. **Absence of Memory Offloading:**
   The upstream inference script assumes an enterprise NVIDIA GPU with $\ge 16\text{ GB}$ to $24\text{ GB}$ of discrete VRAM. It implements no sequential CPU offloading, which would cause an immediate out-of-memory crash on an 18 GB Unified Memory Mac.
4. **Summary:**
   Even if the model weights had passed licensing, the upstream repository cannot run on Apple Silicon without substantial architectural refactoring (replacing `xformers` with native PyTorch SDPA and implementing sequential layer offload).

---

## 6. Memory & Performance Measurements

Because acquisition was halted before inference:
- **Peak Process Memory:** Standard OS baseline ($<150\text{ MB}$).
- **Swap Activity:** Zero swap generated.
- **System Memory Pressure:** Normal / Green throughout the sprint.
- **Available Storage:** **136 GiB free** on `/System/Volumes/Data`.

---

## 7. Visual Evidence & Full-Body Wave Quality Assessment

- **Visual Evidence Generated:** None (Inference halted at Gate 1).
- **Canonical Character Assets:** Fictional Aria Dev Neutral Foundation (`neutral_candidate_1.png`, SHA-256: `653a7ccc88ba93d99464245d7b263524613f5aeeaca71953cfc2b4279c7fb884`) remains in `docs/sprint5_3_evidence/` and database record #11, fully intact.
- **Visual Acceptance:** Not applicable (Gate 7 and 8 blocked by Gate 1 failure).

---

## 8. Acceptance Gate Audit Summary

| Gate | Requirement | Status | Detailed Finding |
| :---: | :--- | :---: | :--- |
| **1** | Exact checkpoint & dependency licences verified | **FAIL** | Core weights (`denoising_unet`, `reference_unet`, `pose_guider`, `motion_module`) lack authoritative commercial licence declaration (Issue #170 unanswered). |
| **2** | $0 monetary-cost compliance | **PASS** | Exactly $0.00 spent across all operations. |
| **3** | Isolated installation without damaging existing environments | **PASS** | Existing `phase2a` environment and caches preserved with zero mutations. |
| **4** | Apple MPS or acceptable local CPU execution proven | **FAIL** | Upstream repository tightly coupled to CUDA and `xformers`; cannot run on MPS out-of-the-box. |
| **5** | Memory usage within safe operating limits | **N/A** | Untested; acquisition halted at Gate 1. |
| **6** | Actual full-body animation generated | **BLOCKED** | Blocked by Gate 1 failure. |
| **7** | Natural wave visually accepted | **BLOCKED** | Blocked by Gate 1 failure. |
| **8** | Identity and background stability accepted | **BLOCKED** | Blocked by Gate 1 failure. |
| **9** | Existing canonical assets and database preserved | **PASS** | Characters #9, #10, #11 and Animations #1, #2, #3 preserved intact. |

---

## 9. Product Integration & Canonical Protection Audit

In strict compliance with Section 9:
- **Canonical Characters:** Character #9 (`Aria Dev`), Character #10 (`Photorealistic Foundation`), and Character #11 (`Neutral Pose Foundation`) are unmodified in `data/studio.db`.
- **Canonical Animations:** No experimental animation records were inserted into `character_animations`.
- **Production API & UI:** No migrations, backend API routes, or frontend components were altered.
- **Git State:** Zero model binaries or generated videos were committed to Git.

---

## 10. Financial Compliance & Git Status

- **Monetary Expenditure:** **$0.00** (Zero paid APIs, zero cloud GPU instances, zero subscriptions).
- **Git Working Tree (`git status --short`):**
  ```
  ?? docs/AURAVO-PRODUCT-SPRINT-5.3-DELIVERY-REPORT.md
  ?? docs/AURAVO-PRODUCT-SPRINT-5.4-DELIVERY-REPORT.md
  ?? docs/AURAVO-PRODUCT-SPRINT-5.5-DELIVERY-REPORT.md
  ?? docs/AURAVO-PRODUCT-SPRINT-5.6-DELIVERY-REPORT.md
  ?? docs/sprint5_3_evidence/
  ?? docs/sprint5_4_evidence/
  ?? docs/sprint5_5_evidence/
  ?? docs/sprint5_6_evidence/
  ?? scripts/generate_sprint5_3_motion.py
  ?? scripts/generate_sprint5_3_neutral_candidates.py
  ?? scripts/generate_sprint5_4_prototype.py
  ?? server/test/motion_studio_sprint5_3.test.ts
  ?? server/test/motion_studio_sprint5_4.test.ts
  ```
- **Tracked Application Code Modified:** **0 files**
- **Git Commits Created:** **0**
- **Active Git HEAD:** `e0e920e465819a4eee68fd91a658a074b8be30b8`

---

## 11. Final Recommendation & Strategic Next Steps

### Official Final Status:
# **`BLOCKED_BY_WEIGHT_LICENCE`**

### Engineering Rationale:
1. Auravo Studio cannot ethically or legally integrate model weights whose commercial distribution rights remain unverified by their creators. Relying on informal third-party Hugging Face mirrors for proprietary-trained checkpoints introduces severe legal contamination into a commercial software product.
2. Furthermore, Moore-AnimateAnyone's direct upstream code is heavily coupled to NVIDIA CUDA and `xformers`, making it unviable on Apple Silicon without deep low-level re-engineering.

### Strategic Product Recommendation for Sprint 5.7:
Because all evaluated third-party full-body diffusion pipelines either:
- Possess fatal non-commercial upstream dependencies (LivePortrait $\to$ InsightFace, Champ $\to$ SMPL-X), or
- Possess unverified checkpoint rights and CUDA-locked code (Moore-AnimateAnyone),

Auravo Studio should consider an alternative, legally unassailable architectural direction:
- **Option 1 (Clean Native Generative Retargeting):** Train or fine-tune an in-house motion adapter directly on top of the already verified and cached **SDXL-Lightning** foundation (`ByteDance/SDXL-Lightning` 4-step unet + OpenRAIL-M VAE), ensuring 100% verified commercial provenance and native Apple Silicon MPS compatibility.
- **Option 2 (Community-Certified Open Model):** Investigate newly emerging, commercially certified open-weight models that explicitly provide dual Apache-2.0 code and weight releases with verified training provenance.

---

## 12. Sign-Off and Archival Record

**Engineering Lead Sign-Off:**  
Auravo Studio Autonomous Architecture & Product Engineering Agent  
**Date:** 2026-11-20  
**Phase Outcome:** MANDATORY GATE 1 FAIL — ACQUISITION SAFELY HALTED — ZERO COST AND LEGAL INTEGRITY 100% PROTECTED.

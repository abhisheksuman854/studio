# Sprint 5.6 — Mandatory Licence Gate Audit & Weight Provenance Blocker

**Document ID:** `AURAVO-SPRINT-5.6-LICENCE-GATE-AUDIT`  
**Date:** 2026-11-20  
**Status:** **MANDATORY GATE 1 FAIL — ACQUISITION HALTED**  
**Audit Target:** Moore-AnimateAnyone Pretrained Checkpoints & Full Pipeline Dependencies

---

## 1. Executive Summary & Mandatory Gate 1 Finding

Prior to initiating any model weight downloads, Product Sprint 5.6 conducted an exhaustive, independent legal audit of every pretrained component required to execute the Moore-AnimateAnyone full-body character animation pipeline.

### The Critical Legal Finding:
While the source code repository (`https://github.com/MooreThreads/Moore-AnimateAnyone`) is distributed under the **Apache License 2.0**, **the four core pretrained model checkpoints do not possess an authoritative, legally verifiable commercial-use licence**:
1. `denoising_unet.pth`
2. `reference_unet.pth`
3. `pose_guider.pth`
4. `motion_module.pth`

### Authoritative Blocker Evidence:
- **Unanswered Formal Inquiry (GitHub Issue #170):** In GitHub Issue #170 (*"Licence of the pretrained weights — commercial use"*), community users formally requested clarification regarding whether the four main pretrained checkpoints are authorized for commercial deployment. Upstream maintainers at MooreThreads have left this critical licensing question **unanswered**.
- **Absence of Official Checkpoint Repository:** MooreThreads does not host an official Hugging Face model card or release tag that explicitly attaches the Apache-2.0 license to these `.pth` binaries. Instead, community members retrieve these weights from unofficial third-party mirrors (such as `patrolli/AnimateAnyone` or personal cloud drives).
- **Undisclosed Training Data Provenance:** The video and image datasets used to train these four checkpoints are undisclosed, creating severe copyright and right-of-publicity exposure for commercial software.
- **Rule of Law:** Under Auravo Studio's strict Sprint 5.6 mandate:
  > *"An Apache-2.0 source-code licence must never be used as evidence that separately distributed model weights are Apache-2.0... Do not interpret the absence of a licence response as permission. If the checkpoint licence is not explicitly established by an authoritative source, classify it as COST_OR_LICENCE_UNVERIFIED or LICENCE_RESTRICTED, as appropriate. Do not download those checkpoints while their commercial-use rights remain unverified."*

### Result:
**Mandatory Gate 1 FAILS.** In strict compliance with Section 4 and Section 10 of the Sprint 5.6 specifications, **all model weight acquisition has been immediately halted**. Exactly **0 bytes** of model weights were downloaded.

---

## 2. Artifact-by-Artifact Legal Provenance Matrix

| Artifact Name | Exact Upstream Source / Host | File Size | Claimed / Tagged Licence | Authoritative Verification Status | Commercial Status | Classification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`denoising_unet.pth`** | `MooreThreads/Moore-AnimateAnyone` (mirrored via `patrolli/AnimateAnyone`) | ~1.7 GB | Unofficial `apache-2.0` tag on mirror | **UNVERIFIED.** No official MooreThreads release document. Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`reference_unet.pth`** | `MooreThreads/Moore-AnimateAnyone` (mirrored via `patrolli/AnimateAnyone`) | ~1.7 GB | Unofficial `apache-2.0` tag on mirror | **UNVERIFIED.** No official MooreThreads release document. Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`pose_guider.pth`** | `MooreThreads/Moore-AnimateAnyone` (mirrored via `patrolli/AnimateAnyone`) | ~150 MB | Unofficial `apache-2.0` tag on mirror | **UNVERIFIED.** No official MooreThreads release document. Unanswered Issue #170. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **`motion_module.pth`** | `MooreThreads/Moore-AnimateAnyone` (mirrored via `patrolli/AnimateAnyone`) | ~450 MB | Unofficial `apache-2.0` tag on mirror | **UNVERIFIED.** Adapted from AnimateDiff; no explicit commercial grant from MooreThreads. | **BLOCKED** | `COST_OR_LICENCE_UNVERIFIED` |
| **Stable Diffusion v1.5 Base** | `runwayml/stable-diffusion-v1-5` | ~3.4 GB | CreativeML OpenRAIL-M | **VERIFIED.** Official model card. Commercial use permitted subject to use-based restrictions (Section 5/Attachment A). | **Permitted with Conditions** | `FREE_OPEN_SOURCE_LOCAL` |
| **SD VAE (`sd-vae-ft-mse`)** | `stabilityai/sd-vae-ft-mse` | ~335 MB | CreativeML OpenRAIL-M | **VERIFIED.** Official Stability AI model card. Permitted under OpenRAIL-M terms. | **Permitted with Conditions** | `FREE_OPEN_SOURCE_LOCAL` |
| **Image Encoder (`image_encoder`)** | `lambdalabs/sd-image-variations-diffusers` | ~1.2 GB | OpenCLIP / MIT | **VERIFIED.** Official LambdaLabs / OpenAI CLIP ViT-H/14 weights. Commercial use permitted. | **Permitted** | `FREE_OPEN_SOURCE_LOCAL` |
| **DWPose ONNX Weights** | `yzd-v/DWPose` (`dw-ll_ucoco_384.onnx`, `yolox_l.onnx`) | ~260 MB | Apache-2.0 | **VERIFIED.** Official IDEA-Research / DWPose repository. Commercial use permitted. | **Permitted** | `FREE_OPEN_SOURCE_LOCAL` |

---

## 3. Legal Analysis of CreativeML OpenRAIL-M vs. Apache-2.0

Sprint 5.6 clarifies a critical legal distinction:
- **Stable Diffusion 1.5 is NOT Apache-2.0:** SD 1.5 is governed by the **CreativeML OpenRAIL-M** licence.
- While OpenRAIL-M permits commercial deployment without royalty payments, it is **not an unrestricted permissive open-source license**.
- It enforces strict **Use-Based Restrictions** (Attachment A), explicitly prohibiting:
  - Generating defamatory, harmful, or non-consensual biometric representations.
  - Exploiting vulnerabilities or discriminating against individuals.
  - Generating medical diagnosis or law enforcement automated actions.
- Auravo Studio respects and documents these OpenRAIL-M obligations in its legal register.

---

## 4. Final Acquisition Gate Verdict

Because the primary generative checkpoints (`denoising_unet.pth`, `reference_unet.pth`, `pose_guider.pth`, `motion_module.pth`) lack an authoritative commercial grant from MooreThreads:

$$\text{Mandatory Gate 1: FAIL} \implies \text{HALT ACQUISITION IMMEDIATELY}$$

No model checkpoints were fetched, preserving the integrity of the project's legal posture and avoiding any commercial copyright contamination.

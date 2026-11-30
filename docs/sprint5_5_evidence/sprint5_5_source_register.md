# Sprint 5.5 — Primary Source Register & Legal Evidence Registry

**Document ID:** `AURAVO-SPRINT-5.5-SOURCE-REGISTER`  
**Date:** 2026-11-20  
**Audit Standard:** Verifiable official primary sources only.

---

## 1. Primary Source Register

| Candidate / Component | Entity / Maintainer | Source Type | Canonical URL / Identifier | Verification Date | Key Documented Clause / Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **LivePortrait Code** | KwaiVGI / KlingAIResearch (Kuaishou) | GitHub Repo | `https://github.com/KlingAIResearch/LivePortrait` | 2026-11-20 | `LICENSE`: MIT License (c) Kuaishou Technology. |
| **LivePortrait Weights & Dependencies** | KwaiVGI & DeepInsight | GitHub & Model Card | `https://github.com/KlingAIResearch/LivePortrait#acknowledgements` | 2026-11-20 | *"InsightFace is restricted to non-commercial research purposes only. Users must strictly adhere to these conditions. If you intend to use LivePortrait for commercial purposes, you should remove and replace InsightFace’s detection models..."* |
| **InsightFace Models** | DeepInsight | Official Repo | `https://github.com/deepinsight/insightface` | 2026-11-20 | InsightFace model weights (`buffalo_l` etc.) distributed strictly for non-commercial research use. |
| **Stable Video Diffusion** | Stability AI | Hugging Face Model Card | `https://huggingface.co/stabilityai/stable-video-diffusion-img2vid-xt` | 2026-11-20 | `license: stable-video-diffusion-community` — Stability AI Community License Agreement permits commercial use under $1,000,000 USD gross annual revenue. |
| **Moore-AnimateAnyone Code & Weights** | MooreThreads | GitHub & Hugging Face | `https://github.com/MooreThreads/Moore-AnimateAnyone` & `https://huggingface.co/MooreThreads/Moore-AnimateAnyone` | 2026-11-20 | `LICENSE`: Apache License 2.0. `NOTICE` documents Apache-2.0 and BSD-3 dependencies. |
| **DWPose Detector** | IDEA-Research / DWPose | Official Repo & HF | `https://github.com/IDEA-Research/DWPose` | 2026-11-20 | `LICENSE`: Apache License 2.0. Eliminates the non-commercial academic restriction present in CMU OpenPose. |
| **Champ** | Fudan Generative Vision | GitHub Repo | `https://github.com/fudan-generative-ai/champ` | 2026-11-20 | Relies on SMPL-X parametric human mesh models. |
| **SMPL / SMPL-X** | Max Planck Institute for Intelligent Systems | Official License Portal | `https://smpl.is.tue.mpg.de/` | 2026-11-20 | *"Software Copyright License for non-commercial scientific research purposes. Commercial use requires a commercial license negotiated with Max Planck Innovation or Meshcapade."* |
| **AniPortrait** | Tencent Games Zhiji | GitHub Repo | `https://github.com/Zejun-Yang/AniPortrait` | 2026-11-20 | `LICENSE`: Apache License 2.0. Audio-driven portrait animation. |
| **Apple Silicon Host Hardware** | Apple Inc. | Local OS Subsystem | `sysctl -n hw.memsize` & `system_profiler SPHardwareDataType` | 2026-11-20 | Mac15,6, Apple M3 Pro, 18 GB physical Unified Memory (19,327,352,832 bytes), 135 GiB free storage. |

---

## 2. Explicit Assumptions & Unresolved Questions

1. **Assumption regarding Stability AI Community License:**
   - *Status:* Auravo Studio is an open, local project generating $0 revenue, well below the $1,000,000 threshold. However, because SVD lacks skeletal pose control, this licensing allowance does not solve the product waving requirement.
2. **Assumption regarding Apple Silicon MPS SDPA Execution:**
   - *Status:* Moore-AnimateAnyone utilizes standard UNet cross-attention and temporal 1D convolutions. While official training scripts specify CUDA `xformers`, community validation confirms that replacing `xformers` with PyTorch 2 native `F.scaled_dot_product_attention` executes cleanly on Metal MPS.
3. **Unresolved Question for Downstream Sprints:**
   - *Question:* During sequential CPU offload of the Denoising UNet on an 18 GB Mac, does memory fragmentation over 25 diffusion steps lead to cumulative memory creep?
   - *Remediation Plan:* Implement explicit garbage collection (`gc.collect()`) and Metal cache purging (`torch.mps.empty_cache()`) after each diffusion timestep.
